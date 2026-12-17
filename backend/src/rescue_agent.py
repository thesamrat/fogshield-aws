"""
FogShield OS rescue co-pilot: AWS Strands Agent + AWS Cedar guardrail.

The safety decision is always made deterministically by Cedar (`fog_safety.cedar`).
The Strands Agent, when available, writes the rescue-card narrative, but its verdict
is only accepted if Cedar returns ALLOW for it. If Strands / Bedrock is unavailable,
the co-pilot runs in deterministic mode and still returns a full Cedar-verified card.
"""
import json
import os
import re
from pathlib import Path

from cedarpy import Decision, is_authorized

from corridor_engine import (
    CORRIDOR_NODES,
    HOLD_THRESHOLD,
    compute_dual_train_survival,
    fetch_live_fog_telemetry,
    get_upstream_bailout,
)

try:  # Strands is optional at import time so tests / local runs work without Bedrock.
    from strands import Agent, tool

    STRANDS_AVAILABLE = True
except Exception:  # pragma: no cover - depends on the deployment environment
    Agent = None
    STRANDS_AVAILABLE = False

    def tool(fn):
        return fn


POLICY_PATH = Path(__file__).resolve().parent / "fog_safety.cedar"
CEDAR_POLICIES = POLICY_PATH.read_text(encoding="utf-8")

# cedarpy names policies policy0..N in file order; map them to readable labels.
POLICY_LABELS = {
    "policy0": "permit-hold-when-survivable",
    "policy1": "permit-sprint-standard-mobility",
    "policy2": "forbid-unsafe-sprint",
    "policy3": "permit-upstream-bailout",
}

VALID_ACTIONS = ("HOLD", "SPRINT", "UPSTREAM_BAILOUT")


# --------------------------------------------------------------------------- Cedar
def evaluate_cedar(
    proposed_action: str,
    passenger_mobility: str,
    effective_buffer_mins: int,
    junction_visibility_m: int,
    survival_probability: int,
) -> dict:
    """Evaluates a proposed rescue action against the AWS Cedar safety policies."""
    request = {
        "principal": 'Passenger::"traveler"',
        "action": f'Action::"{proposed_action}"',
        "resource": 'Trip::"active_trip"',
        "context": {
            "effective_buffer_mins": int(effective_buffer_mins),
            "junction_visibility_m": int(junction_visibility_m),
            "survival_probability": int(survival_probability),
        },
    }
    entities = [
        {"uid": {"type": "Passenger", "id": "traveler"}, "attrs": {"mobility": str(passenger_mobility)}, "parents": []},
        {"uid": {"type": "Trip", "id": "active_trip"}, "attrs": {}, "parents": []},
    ]
    result = is_authorized(request, CEDAR_POLICIES, entities)
    allowed = result.decision == Decision.Allow
    reasons = [POLICY_LABELS.get(r, r) for r in result.diagnostics.reasons]
    return {
        "proposed_action": proposed_action,
        "cedar_decision": "ALLOW" if allowed else "DENY",
        "reasons": reasons or ["no-matching-permit (default deny)"],
        "errors": [str(e) for e in result.diagnostics.errors],
    }


def decide_rescue_action(physics: dict, passenger_mobility: str, junction_visibility_m: int) -> dict:
    """Deterministic, Cedar-enforced action selection.

    1. Survivable connection -> propose HOLD.
    2. Otherwise propose SPRINT (fast platform transfer).
    3. If Cedar denies, pivot to UPSTREAM_BAILOUT.
    """
    ctx = dict(
        passenger_mobility=passenger_mobility,
        effective_buffer_mins=physics["effective_buffer_mins"],
        junction_visibility_m=junction_visibility_m,
        survival_probability=physics["survival_probability"],
    )
    candidates = ["HOLD"] if physics["survival_probability"] >= HOLD_THRESHOLD else ["SPRINT"]
    candidates.append("UPSTREAM_BAILOUT")

    trace = []
    for action in candidates:
        decision = evaluate_cedar(action, **ctx)
        trace.append(decision)
        if decision["cedar_decision"] == "ALLOW":
            return {"verdict": action, "cedar_trace": trace}
    # Nothing allowed (should not happen with the shipped policy): safest action is to stay put.
    return {"verdict": "HOLD", "cedar_trace": trace}


# --------------------------------------------------------------------- Rescue card
def build_rescue_card(verdict: str, junction_code: str, physics: dict, mobility: str) -> dict:
    node = CORRIDOR_NODES.get(junction_code, CORRIDOR_NODES["NDLS"])
    bailout = get_upstream_bailout(junction_code)
    bail_node = CORRIDOR_NODES[bailout["bailout_code"]]
    prob = physics["survival_probability"]

    if verdict == "HOLD":
        english = (
            f"HOLD. Do not cancel or rush. Your connecting train is crawling through the same fog "
            f"bank, so your connection at {node['name']} ({junction_code}) is still {prob}% likely to survive. "
            f"Stay seated and keep your ticket."
        )
        hindi = (
            f"रुकिए। टिकट रद्द न करें और जल्दबाज़ी न करें। आपकी अगली ट्रेन भी उसी कोहरे में देर से चल रही है, "
            f"इसलिए {node['name_hi']} ({junction_code}) पर कनेक्शन मिलने की संभावना {prob}% है। अपनी सीट पर बने रहें।"
        )
        sms = (
            f"FogShield update: Train delayed by fog, but my connecting train is delayed too. "
            f"Connection at {junction_code} still {prob}% safe. Staying on board, no need to rush."
        )
    elif verdict == "SPRINT":
        english = (
            f"SPRINT (cleared by Cedar). You have {physics['effective_buffer_mins']} min at "
            f"{node['name']} ({junction_code}). Move to the exit door before arrival and go straight to the connecting platform."
        )
        hindi = (
            f"तेज़ी से प्लेटफ़ॉर्म बदलें (Cedar द्वारा अनुमत)। {node['name_hi']} ({junction_code}) पर आपके पास "
            f"{physics['effective_buffer_mins']} मिनट हैं। पहुँचने से पहले दरवाज़े के पास आ जाएँ और सीधे अगली ट्रेन के प्लेटफ़ॉर्म पर जाएँ।"
        )
        sms = (
            f"FogShield update: Tight connection at {junction_code} ({physics['effective_buffer_mins']} min). "
            f"Changing platforms quickly. Will message once on the next train."
        )
    else:  # UPSTREAM_BAILOUT
        who = "an elderly / assisted traveller" if mobility != "standard" else "you"
        english = (
            f"BAIL OUT at {bailout['bailout_station']}. A platform sprint at {node['name']} is unsafe for {who} "
            f"in this fog (Cedar DENY). Deboard one junction early. {bailout['reason']} Next: {bailout['fallback']}"
        )
        hindi = (
            f"{bail_node['name_hi']} ({bailout['bailout_code']}) पर ही उतर जाइए। घने कोहरे में {node['name_hi']} पर "
            f"दौड़कर ट्रेन बदलना सुरक्षित नहीं है (Cedar ने मना किया)। एक स्टेशन पहले उतरें और वहाँ से आगे की यात्रा करें।"
        )
        sms = (
            f"FogShield update: Dense fog near {node['name']}. Getting off early at {bailout['bailout_station']} "
            f"for a safer onward connection. Will call once I'm on the next bus/train."
        )

    return {
        "verdict": verdict,
        "english_action": english,
        "hindi_action": hindi,
        "family_sms": sms,
        "bailout": bailout if verdict == "UPSTREAM_BAILOUT" else None,
    }


# --------------------------------------------------------------- Strands tools
@tool
def check_cedar_safety_policy(
    proposed_action: str,
    passenger_mobility: str,
    effective_buffer_mins: int,
    junction_visibility_m: int,
    survival_probability: int,
) -> dict:
    """
    Validates a proposed rescue action (HOLD, SPRINT, or UPSTREAM_BAILOUT)
    against AWS Cedar safety policies.
    """
    return evaluate_cedar(
        proposed_action, passenger_mobility, effective_buffer_mins, junction_visibility_m, survival_probability
    )


@tool
def get_upstream_bailout_options(junction_code: str) -> dict:
    """Returns verified upstream deboarding options before a congested winter junction."""
    return get_upstream_bailout(junction_code)


AGENT_SYSTEM_PROMPT = (
    "You are FogShield OS, an Indian winter rail rescue co-pilot. "
    "1. ALWAYS call check_cedar_safety_policy before finalizing any action. "
    "2. If Cedar returns DENY (for example, denying SPRINT for an elderly passenger "
    "or low visibility), you MUST pivot to UPSTREAM_BAILOUT and call get_upstream_bailout_options. "
    "3. Return valid JSON only with keys: verdict, english_action, hindi_action, family_sms."
)


def _extract_json(text: str):
    match = re.search(r"\{[\s\S]*\}", text or "")
    if not match:
        return None
    try:
        return json.loads(match.group(0))
    except json.JSONDecodeError:
        return None


def _run_strands_agent(mobility: str, physics: dict, junction_visibility_m: int) -> str:
    kwargs = {"tools": [check_cedar_safety_policy, get_upstream_bailout_options], "system_prompt": AGENT_SYSTEM_PROMPT}
    model_id = os.environ.get("FOGSHIELD_MODEL_ID")
    if model_id:
        kwargs["model"] = model_id
    agent = Agent(**kwargs)
    prompt = (
        "Evaluate this winter rail trip:\n"
        f"Passenger mobility: {mobility}\n"
        f"Physics & Domino Analysis: {json.dumps(physics)}\n"
        f"Junction Visibility: {junction_visibility_m}m\n"
        "Produce the Cedar-verified Rescue Card as JSON."
    )
    return str(agent(prompt))


# --------------------------------------------------------------------- Entry point
def _int(payload: dict, key: str, default: int) -> int:
    value = payload.get(key)
    if value is None or value == "":
        return int(default)
    return int(float(value))


def run_rescue_copilot(trip_payload: dict, use_agent: bool = None) -> dict:
    junction = trip_payload.get("junction_code") or "NDLS"
    if junction not in CORRIDOR_NODES:
        raise ValueError(f"Unknown junction_code '{junction}'. Expected one of {sorted(CORRIDOR_NODES)}.")
    mobility = trip_payload.get("passenger_mobility") or "elderly"

    live_weather = fetch_live_fog_telemetry(junction)
    sim_vis = _int(trip_payload, "override_visibility_m", live_weather["visibility_m"])
    train2_vis = _int(trip_payload, "train2_visibility_m", live_weather["visibility_m"])

    physics = compute_dual_train_survival(
        scheduled_layover_mins=_int(trip_payload, "scheduled_layover_mins", 60),
        train1_delay_mins=_int(trip_payload, "train1_delay_mins", 85),
        data_staleness_mins=_int(trip_payload, "data_staleness_mins", 35),
        junction_code=junction,
        junction_visibility_m=sim_vis,
        train2_corridor_visibility_m=train2_vis,
    )
    physics["junction_visibility_m"] = sim_vis
    physics["train2_visibility_m"] = train2_vis

    decision = decide_rescue_action(physics, mobility, sim_vis)
    rescue_card = build_rescue_card(decision["verdict"], junction, physics, mobility)
    cedar_trace = decision["cedar_trace"]

    if use_agent is None:
        use_agent = os.environ.get("FOGSHIELD_AGENT_MODE", "strands").lower() == "strands"

    mode = "DETERMINISTIC_CEDAR"
    agent_output = None
    agent_error = None
    if use_agent and STRANDS_AVAILABLE:
        try:
            agent_output = _run_strands_agent(mobility, physics, sim_vis)
            parsed = _extract_json(agent_output) or {}
            agent_verdict = str(parsed.get("verdict", "")).upper()
            mode = "STRANDS_AGENT+CEDAR"
            if agent_verdict in VALID_ACTIONS:
                check = evaluate_cedar(
                    agent_verdict, mobility, physics["effective_buffer_mins"], sim_vis, physics["survival_probability"]
                )
                cedar_trace = cedar_trace + [dict(check, source="strands-agent")]
                if check["cedar_decision"] == "ALLOW" and agent_verdict == decision["verdict"]:
                    for key in ("english_action", "hindi_action", "family_sms"):
                        if isinstance(parsed.get(key), str) and parsed[key].strip():
                            rescue_card[key] = parsed[key].strip()
                elif check["cedar_decision"] == "DENY":
                    mode = "STRANDS_AGENT+CEDAR_OVERRIDE"
        except Exception as exc:  # Bedrock access, throttling, timeouts...
            agent_error = f"{type(exc).__name__}: {exc}"
            mode = "DETERMINISTIC_CEDAR (agent unavailable)"

    return {
        "mode": mode,
        "live_weather": live_weather,
        "physics": physics,
        "rescue_card": rescue_card,
        "cedar_trace": cedar_trace,
        "agent_output": agent_output,
        "agent_error": agent_error,
    }
