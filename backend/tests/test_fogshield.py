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
    assert body["aws_trace"]["mode"].startswith("LIVE_AWS")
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
