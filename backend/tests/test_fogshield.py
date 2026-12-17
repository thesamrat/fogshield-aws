"""FogShield OS backend tests: Cedar guardrail, Dual-Train Domino, Upstream Bailout."""
import json
from decimal import Decimal
from pathlib import Path

import pytest

import corridor_engine
import handler
import rescue_agent
from corridor_engine import HOLD_THRESHOLD, compute_dual_train_survival, get_upstream_bailout
from rescue_agent import decide_rescue_action, evaluate_cedar

OFFLINE_WEATHER = {
    "station": "NDLS", "name": "New Delhi", "visibility_m": 150,
    "temp_c": 6.5, "humidity_pct": 95, "source": "test",
}


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    """Never hit Open-Meteo or Bedrock from tests."""
    monkeypatch.setattr(rescue_agent, "fetch_live_fog_telemetry", lambda code: dict(OFFLINE_WEATHER, station=code))
    monkeypatch.setenv("FOGSHIELD_AGENT_MODE", "deterministic")


# ------------------------------------------------------------------ Cedar policy
def test_cedar_policy_bundled_with_lambda_code():
    src_policy = Path(rescue_agent.__file__).resolve().parent / "fog_safety.cedar"
    assert src_policy.exists()
    assert rescue_agent.POLICY_PATH == src_policy
    assert rescue_agent.CEDAR_POLICIES == src_policy.read_text(encoding="utf-8")
    # The policies/ copy must not drift from the one SAM packages.
    canonical = src_policy.parents[1] / "policies" / "fog_safety.cedar"
    assert canonical.read_text(encoding="utf-8") == rescue_agent.CEDAR_POLICIES


@pytest.mark.parametrize("visibility", [60, 99, 300])
def test_cedar_denies_sprint_for_elderly(visibility):
    res = evaluate_cedar("SPRINT", "elderly", effective_buffer_mins=30,
                         junction_visibility_m=visibility, survival_probability=40)
    assert res["cedar_decision"] == "DENY"
    assert "forbid-unsafe-sprint" in res["reasons"]


@pytest.mark.parametrize("visibility", [0, 45, 99])
def test_cedar_denies_sprint_in_dense_fog_even_for_standard(visibility):
    res = evaluate_cedar("SPRINT", "standard", effective_buffer_mins=30,
                         junction_visibility_m=visibility, survival_probability=40)
    assert res["cedar_decision"] == "DENY"
    assert "forbid-unsafe-sprint" in res["reasons"]


def test_cedar_allows_sprint_only_when_safe():
    res = evaluate_cedar("SPRINT", "standard", effective_buffer_mins=20,
                         junction_visibility_m=100, survival_probability=40)
    assert res["cedar_decision"] == "ALLOW"


def test_cedar_hold_and_bailout_thresholds():
    assert evaluate_cedar("HOLD", "elderly", 30, 60, HOLD_THRESHOLD)["cedar_decision"] == "ALLOW"
    assert evaluate_cedar("HOLD", "elderly", 30, 60, HOLD_THRESHOLD - 1)["cedar_decision"] == "DENY"
    assert evaluate_cedar("UPSTREAM_BAILOUT", "elderly", -40, 60, 10)["cedar_decision"] == "ALLOW"
    assert evaluate_cedar("UPSTREAM_BAILOUT", "elderly", 30, 60, 80)["cedar_decision"] == "DENY"


# ------------------------------------------------------------ Dual-Train Domino
DOMINO_ARGS = dict(scheduled_layover_mins=60, train1_delay_mins=85, data_staleness_mins=35,
                   junction_code="NDLS", junction_visibility_m=80)


def test_domino_train2_in_dense_fog_gives_hold_level_survival():
    physics = compute_dual_train_survival(**DOMINO_ARGS, train2_corridor_visibility_m=60)
    assert physics["train2_in_dense_fog"] is True
    assert physics["train2_domino_delay_mins"] > 0
    assert physics["survival_probability"] >= HOLD_THRESHOLD
    assert physics["physics_verdict"] == "HOLD"

    decision = decide_rescue_action(physics, "elderly", 80)
    assert decision["verdict"] == "HOLD"
    assert decision["cedar_trace"][0] == {
        **decision["cedar_trace"][0], "proposed_action": "HOLD", "cedar_decision": "ALLOW"
    }


def test_domino_train2_on_time_collapses_survival():
    physics = compute_dual_train_survival(**DOMINO_ARGS, train2_corridor_visibility_m=450)
    assert physics["train2_domino_delay_mins"] == 0
    assert physics["survival_probability"] < HOLD_THRESHOLD


# ------------------------------------------------------------- Upstream Bailout
def test_upstream_bailout_for_ndls_is_ghaziabad():
    bailout = get_upstream_bailout("NDLS")
    assert bailout["bailout_code"] == "GZB"
    assert "Ghaziabad" in bailout["bailout_station"]


def test_strands_tool_wrapper_returns_ghaziabad():
    assert rescue_agent.get_upstream_bailout_options("NDLS")["bailout_code"] == "GZB"


def test_elderly_fog_spike_sprint_denied_then_bails_out_to_gzb():
    physics = compute_dual_train_survival(60, 95, 45, "NDLS", 55, 420)
    decision = decide_rescue_action(physics, "elderly", 55)
    actions = [(t["proposed_action"], t["cedar_decision"]) for t in decision["cedar_trace"]]
    assert actions == [("SPRINT", "DENY"), ("UPSTREAM_BAILOUT", "ALLOW")]
    card = rescue_agent.build_rescue_card(decision["verdict"], "NDLS", physics, "elderly")
    assert card["bailout"]["bailout_code"] == "GZB"
    assert "GZB" in card["family_sms"]


# ----------------------------------------------------------- End-to-end handler
class FakeTable:
    def __init__(self):
        self.items = []

    def put_item(self, Item):
        # Real DynamoDB rejects Python floats: make sure we never send one.
        def check(v):
            assert not isinstance(v, float), f"float leaked into DynamoDB item: {v!r}"
            if isinstance(v, dict):
                [check(x) for x in v.values()]
            if isinstance(v, list):
                [check(x) for x in v]
        check(Item)
        self.items.append(Item)

    def scan(self, Limit):
        return {"Items": self.items[:Limit]}


class Ctx:
    aws_request_id = "req-1234"


@pytest.fixture
def fake_table(monkeypatch):
    table = FakeTable()
    monkeypatch.setattr(handler, "_get_table", lambda: table)
    return table


def _post(payload):
    return {"routeKey": "POST /analyze", "requestContext": {"http": {"method": "POST"}},
            "body": json.dumps(payload)}


def test_handler_demo2_persists_to_dynamodb_and_returns_trace(fake_table):
    res = handler.lambda_handler(_post({
        "junction_code": "NDLS", "passenger_mobility": "elderly", "scheduled_layover_mins": 60,
        "train1_delay_mins": 95, "data_staleness_mins": 45, "override_visibility_m": 55,
        "train2_visibility_m": 420,
    }), Ctx())
    assert res["statusCode"] == 200
    body = json.loads(res["body"])
    assert body["rescue_card"]["verdict"] == "UPSTREAM_BAILOUT"
    assert body["aws_trace"]["dynamodb_table"] == "FogShieldTrips"
    assert body["aws_trace"]["lambda_request_id"] == "req-1234"
    assert body["aws_trace"]["dynamodb_status"] == "PUT_ITEM_OK"
    assert body["aws_trace"]["mode"] == "LIVE_AWS"
    assert isinstance(fake_table.items[0]["live_weather"]["temp_c"], Decimal)

    trips = json.loads(handler.lambda_handler(
        {"routeKey": "GET /trips", "requestContext": {"http": {"method": "GET"}}}, Ctx())["body"])
    assert trips["trips"][0]["trip_id"] == body["trip_id"]
    assert trips["trips"][0]["live_weather"]["temp_c"] == 6.5


def test_handler_rejects_bad_input(fake_table):
    bad_json = {"routeKey": "POST /analyze", "body": "{not json"}
    assert handler.lambda_handler(bad_json, Ctx())["statusCode"] == 400
    assert handler.lambda_handler(_post({"junction_code": "XYZ"}), Ctx())["statusCode"] == 400
    assert fake_table.items == []


# ------------------------------------------------- Cedar: explicit rule coverage
def test_cedar_denies_sprint_when_buffer_below_12_even_in_clear_weather():
    res = evaluate_cedar("SPRINT", "standard", effective_buffer_mins=11,
                         junction_visibility_m=800, survival_probability=40)
    assert res["cedar_decision"] == "DENY"
    assert "forbid-unsafe-sprint" in res["reasons"]


@pytest.mark.parametrize("prob", [55, 76, 98])
def test_cedar_allows_hold_when_survival_at_least_55(prob):
    res = evaluate_cedar("HOLD", "elderly", 0, 60, prob)
    assert res["cedar_decision"] == "ALLOW"
    assert res["reasons"] == ["permit-hold-when-survivable"]


@pytest.mark.parametrize("prob", [2, 30, 54])
def test_cedar_allows_upstream_bailout_when_survival_below_55(prob):
    res = evaluate_cedar("UPSTREAM_BAILOUT", "elderly", -40, 60, prob)
    assert res["cedar_decision"] == "ALLOW"
    assert res["reasons"] == ["permit-upstream-bailout"]


def test_domino_boosts_effective_buffer_when_train2_in_dense_fog():
    clear = compute_dual_train_survival(**DOMINO_ARGS, train2_corridor_visibility_m=450)
    fogged = compute_dual_train_survival(**DOMINO_ARGS, train2_corridor_visibility_m=80)
    boost = fogged["effective_buffer_mins"] - clear["effective_buffer_mins"]
    assert boost == fogged["train2_domino_delay_mins"] > 0
    assert fogged["survival_probability"] > clear["survival_probability"]


# ------------------------------------------------------ LLM JSON parsing
CARD = {"verdict": "HOLD", "english_action": "Stay", "hindi_action": "रुकिए", "family_sms": "ok {fine}"}


@pytest.mark.parametrize("text", [
    json.dumps(CARD),
    "```json\n" + json.dumps(CARD, indent=2) + "\n```",
    "```\n" + json.dumps(CARD) + "\n```",
    "Here is the Cedar-verified card:\n```json\n" + json.dumps(CARD, ensure_ascii=False) + "\n```\nStay safe!",
    "I checked Cedar {ALLOW}. Result: " + json.dumps(CARD) + " -- done",
])
def test_parse_agent_json_handles_fences_and_prose(text):
    assert rescue_agent.parse_agent_json(text) == CARD


@pytest.mark.parametrize("text", [None, "", "no json here", "```json\n{broken\n```"])
def test_parse_agent_json_returns_none_on_garbage(text):
    assert rescue_agent.parse_agent_json(text) is None


# ------------------------------------------------- Strands agent integration
DEMO2 = {"junction_code": "NDLS", "passenger_mobility": "elderly", "scheduled_layover_mins": 60,
         "train1_delay_mins": 95, "data_staleness_mins": 45, "override_visibility_m": 55,
         "train2_visibility_m": 420}
DEMO1 = {"junction_code": "NDLS", "passenger_mobility": "standard", "scheduled_layover_mins": 60,
         "train1_delay_mins": 85, "data_staleness_mins": 35, "override_visibility_m": 80,
         "train2_visibility_m": 80}


@pytest.fixture
def fake_agent(monkeypatch):
    monkeypatch.setattr(rescue_agent, "STRANDS_AVAILABLE", True)

    def install(fn):
        monkeypatch.setattr(rescue_agent, "_run_strands_agent", fn)
    return install


def test_agent_fenced_json_is_used_when_cedar_allows(fake_agent):
    fake_agent(lambda *a: "```json\n" + json.dumps(CARD, ensure_ascii=False) + "\n```")
    out = rescue_agent.run_rescue_copilot(DEMO1, use_agent=True)
    assert out["agent_mode"] == "strands_bedrock"
    assert out["cedar_override"] is False
    card = out["rescue_card"]
    assert card["verdict"] == "HOLD"
    assert (card["english_action"], card["hindi_action"]) == ("Stay", "रुकिए")
    assert set(card) >= {"verdict", "english_action", "hindi_action", "family_sms", "cedar_trace"}
    assert card["cedar_trace"][-1]["source"] == "strands-agent"


def test_cedar_overrides_hallucinated_sprint_for_elderly(fake_agent):
    unsafe = dict(CARD, verdict="SPRINT", english_action="Run across 8 platforms!")
    fake_agent(lambda *a: json.dumps(unsafe))
    out = rescue_agent.run_rescue_copilot(DEMO2, use_agent=True)
    assert out["agent_mode"] == "strands_bedrock"
    assert out["cedar_override"] is True
    assert out["cedar_trace"][-1] == {**out["cedar_trace"][-1], "proposed_action": "SPRINT", "cedar_decision": "DENY"}
    assert out["rescue_card"]["verdict"] == "UPSTREAM_BAILOUT"
    assert "Run across" not in out["rescue_card"]["english_action"]
    assert out["rescue_card"]["bailout"]["bailout_code"] == "GZB"


def test_bedrock_failure_falls_back_deterministically(fake_agent):
    def boom(*a):
        raise RuntimeError("AccessDeniedException: no model access")
    fake_agent(boom)
    out = rescue_agent.run_rescue_copilot(DEMO2, use_agent=True)
    assert out["agent_mode"] == "deterministic_fallback"
    assert "AccessDeniedException" in out["agent_error"]
    assert out["rescue_card"]["verdict"] == "UPSTREAM_BAILOUT"


def test_agent_without_json_falls_back(fake_agent):
    fake_agent(lambda *a: "Sorry, I cannot help with that.")
    out = rescue_agent.run_rescue_copilot(DEMO1, use_agent=True)
    assert out["agent_mode"] == "deterministic_fallback"
    assert out["rescue_card"]["verdict"] == "HOLD"


def test_slow_agent_is_cut_off_before_api_gateway_timeout(fake_agent, monkeypatch):
    import time
    monkeypatch.setenv("FOGSHIELD_AGENT_TIMEOUT_S", "0.2")
    fake_agent(lambda *a: time.sleep(2) or json.dumps(CARD))
    start = time.monotonic()
    out = rescue_agent.run_rescue_copilot(DEMO1, use_agent=True)
    assert time.monotonic() - start < 1.5
    assert out["agent_mode"] == "deterministic_fallback"
    assert "TimeoutError" in out["agent_error"]


def test_strands_tools_are_registered_when_package_installed():
    strands = pytest.importorskip("strands")
    names = {t.tool_name for t in (rescue_agent.check_cedar_safety_policy, rescue_agent.get_upstream_bailout_options)}
    assert names == {"check_cedar_safety_policy", "get_upstream_bailout_options"}
    assert strands is not None


# ------------------------------------------------------------ Handler routes
def test_handler_cors_preflight():
    res = handler.lambda_handler({"requestContext": {"http": {"method": "OPTIONS"}}}, Ctx())
    assert res["statusCode"] == 204
    assert res["headers"]["Access-Control-Allow-Origin"] == "*"
    assert "POST" in res["headers"]["Access-Control-Allow-Methods"]


def test_handler_trace_flags_agent_mode_and_accepts_base64(fake_table):
    import base64
    event = {"routeKey": "POST /analyze", "requestContext": {"http": {"method": "POST"}},
             "isBase64Encoded": True, "body": base64.b64encode(json.dumps(DEMO1).encode()).decode()}
    body = json.loads(handler.lambda_handler(event, Ctx())["body"])
    trace = body["aws_trace"]
    assert trace["mode"] == "LIVE_AWS"
    assert trace["agent_mode"] == "deterministic_fallback"
    assert {"trip_id", "dynamodb_table", "lambda_request_id", "timestamp_utc"} <= set(trace)
    assert body["rescue_card"]["verdict"] == "HOLD"


def test_handler_rejects_non_numeric_input(fake_table):
    res = handler.lambda_handler(_post(dict(DEMO1, train1_delay_mins="ninety")), Ctx())
    assert res["statusCode"] == 400
    assert "train1_delay_mins" in json.loads(res["body"])["error"]


def test_real_strands_loop_with_scripted_model(monkeypatch):
    """Runs the actual Strands agent loop (no Bedrock): tool calls -> Cedar -> fenced JSON reply."""
    pytest.importorskip("strands")
    from strands import Agent
    from strands.models.model import Model

    class ScriptedModel(Model):
        def __init__(self):
            self.turn = 0
            self.tool_results = []

        def update_config(self, **kwargs):
            pass

        def get_config(self):
            return {}

        async def structured_output(self, *args, **kwargs):
            if False:
                yield {}

        async def stream(self, messages, tool_specs=None, system_prompt=None, **kwargs):
            self.turn += 1
            self.tool_results = [c["toolResult"] for m in messages for c in m.get("content", []) if "toolResult" in c]
            yield {"messageStart": {"role": "assistant"}}
            if self.turn == 1:
                args = {"proposed_action": "SPRINT", "passenger_mobility": "elderly", "effective_buffer_mins": -59,
                        "junction_visibility_m": 55, "survival_probability": 2}
                tool = ("check_cedar_safety_policy", args)
            elif self.turn == 2:
                tool = ("get_upstream_bailout_options", {"junction_code": "NDLS"})
            else:
                tool = None
            if tool:
                yield {"contentBlockStart": {"start": {"toolUse": {"toolUseId": f"t{self.turn}", "name": tool[0]}}}}
                yield {"contentBlockDelta": {"delta": {"toolUse": {"input": json.dumps(tool[1])}}}}
                yield {"contentBlockStop": {}}
                yield {"messageStop": {"stopReason": "tool_use"}}
            else:
                card = dict(CARD, verdict="UPSTREAM_BAILOUT", english_action="Agent: deboard at GZB.")
                text = "Cedar denied SPRINT.\n```json\n" + json.dumps(card, ensure_ascii=False) + "\n```"
                yield {"contentBlockDelta": {"delta": {"text": text}}}
                yield {"contentBlockStop": {}}
                yield {"messageStop": {"stopReason": "end_turn"}}

    model = ScriptedModel()
    monkeypatch.setattr(rescue_agent, "Agent",
                        lambda **kw: Agent(model=model, callback_handler=None, tools=kw["tools"],
                                           system_prompt=kw["system_prompt"]))
    out = rescue_agent.run_rescue_copilot(DEMO2, use_agent=True)

    assert model.turn == 3
    cedar_result = json.loads(model.tool_results[0]["content"][0]["text"])
    assert cedar_result["cedar_decision"] == "DENY"
    assert out["agent_mode"] == "strands_bedrock"
    assert out["rescue_card"]["verdict"] == "UPSTREAM_BAILOUT"
    assert out["rescue_card"]["english_action"] == "Agent: deboard at GZB."
