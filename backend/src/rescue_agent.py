import urllib.request
import json

CORRIDOR_NODES = {
    "BSB": {"name": "Varanasi Jn", "lat": 25.326, "lon": 82.986, "transfer_mins": 15},
    "PRYJ": {"name": "Prayagraj Jn", "lat": 25.444, "lon": 81.830, "transfer_mins": 18},
    "CNB": {"name": "Kanpur Central", "lat": 26.454, "lon": 80.351, "transfer_mins": 20},
    "GZB": {"name": "Ghaziabad Jn", "lat": 28.651, "lon": 77.429, "transfer_mins": 12},
    "NDLS": {"name": "New Delhi", "lat": 28.642, "lon": 77.220, "transfer_mins": 25},
}


def fetch_live_fog_telemetry(station_code: str) -> dict:
    """Fetches real-time visibility and temperature from Open-Meteo (CC BY 4.0)."""
    node = CORRIDOR_NODES.get(station_code, CORRIDOR_NODES["NDLS"])
    url = (
        f"https://api.open-meteo.com/v1/forecast?"
        f"latitude={node['lat']}&longitude={node['lon']}"
        f"&current=temperature_2m,visibility,relative_humidity_2m"
    )
    try:
        with urllib.request.urlopen(url, timeout=5) as resp:
            data = json.loads(resp.read().decode())
            current = data.get("current", {})
            return {
                "station": station_code,
                "name": node["name"],
                "visibility_m": int(current.get("visibility", 500)),
                "temp_c": current.get("temperature_2m", 8.0),
                "humidity_pct": current.get("relative_humidity_2m", 90),
            }
    except Exception:
        return {
            "station": station_code,
            "name": node["name"],
            "visibility_m": 150,
            "temp_c": 6.5,
            "humidity_pct": 95,
        }


def compute_dual_train_survival(
    scheduled_layover_mins: int,
    train1_delay_mins: int,
    data_staleness_mins: int,
    junction_code: str,
    junction_visibility_m: int,
    train2_corridor_visibility_m: int,
) -> dict:
    """Models hidden fog creep + Dual-Train Domino delay."""
    transfer_mins = CORRIDOR_NODES.get(junction_code, {}).get("transfer_mins", 20)

    # Hidden creep penalty when GPS feed goes stale in dense fog
    fog_multiplier = 0.55 if junction_visibility_m < 150 else 0.25
    hidden_creep_mins = int(data_staleness_mins * fog_multiplier)

    # Dual-Train Domino: if Train 2 is approaching through dense fog, it also slows down
    train2_expected_fog_delay = 0
    if train2_corridor_visibility_m < 100:
# Copy Cedar policy into src/ so SAM bundles it with the Lambda function
Copy-Item backend/policies/fog_safety.cedar backend/src/fog_safety.cedar

# 1. AWS Strands Agent + Cedar Policy Guardrail
@'
import json
from pathlib import Path
from cedarpy import is_authorized, Decision
from strands import Agent, tool
from corridor_engine import fetch_live_fog_telemetry, compute_dual_train_survival

POLICY_PATH = Path(__file__).resolve().parent / "fog_safety.cedar"
CEDAR_POLICIES = POLICY_PATH.read_text(encoding="utf-8")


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
        {
            "uid": {"type": "Passenger", "id": "traveler"},
            "attrs": {"mobility": passenger_mobility},
            "parents": [],
        },
        {
            "uid": {"type": "Trip", "id": "active_trip"},
            "attrs": {},
            "parents": [],
        },
    ]

    result = is_authorized(request, CEDAR_POLICIES, entities)
    allowed = result.decision == Decision.Allow
    return {
        "proposed_action": proposed_action,
        "cedar_decision": "ALLOW" if allowed else "DENY",
        "reasons": list(result.diagnostics.reasons),
    }


@tool
def get_upstream_bailout_options(junction_code: str) -> dict:
    """Returns verified upstream deboarding options before a congested winter junction."""
    bailouts = {
        "NDLS": {
            "bailout_station": "Ghaziabad Jn (GZB)",
            "reason": "Avoids New Delhi outer-signal fog bottleneck (40-75 min crawl).",
            "fallback": "07:15 AM UPSRTC Volvo / Intercity Express from GZB to Chandigarh.",
        },
        "CNB": {
            "bailout_station": "Prayagraj Jn (PRYJ)",
            "reason": "Bypass Kanpur Central fog congestion.",
            "fallback": "06:30 AM Shatabdi / AC Sleeper Bus corridor.",
        },
    }
    return bailouts.get(junction_code, bailouts["NDLS"])


def run_rescue_copilot(trip_payload: dict) -> dict:
    junction = trip_payload.get("junction_code", "NDLS")
    mobility = trip_payload.get("passenger_mobility", "elderly")

    live_weather = fetch_live_fog_telemetry(junction)
    sim_vis = int(trip_payload.get("override_visibility_m", live_weather["visibility_m"]))
    train2_vis = int(trip_payload.get("train2_visibility_m", live_weather["visibility_m"]))

    physics = compute_dual_train_survival(
        scheduled_layover_mins=int(trip_payload.get("scheduled_layover_mins", 60)),
        train1_delay_mins=int(trip_payload.get("train1_delay_mins", 85)),
        data_staleness_mins=int(trip_payload.get("data_staleness_mins", 35)),
        junction_code=junction,
        junction_visibility_m=sim_vis,
        train2_corridor_visibility_m=train2_vis,
    )

    agent = Agent(
        tools=[check_cedar_safety_policy, get_upstream_bailout_options],
        system_prompt=(
            "You are FogShield OS, an Indian winter rail rescue co-pilot. "
            "1. ALWAYS call check_cedar_safety_policy before finalizing any action. "
            "2. If Cedar returns DENY (for example, denying SPRINT for an elderly passenger "
            "or low visibility), you MUST pivot to UPSTREAM_BAILOUT and call get_upstream_bailout_options. "
            "3. Return valid JSON only with keys: verdict, english_action, hindi_action, family_sms, cedar_trace."
        ),
    )

    prompt = (
        f"Evaluate this winter rail trip:\n"
        f"Passenger mobility: {mobility}\n"
        f"Physics & Domino Analysis: {json.dumps(physics)}\n"
        f"Junction Visibility: {sim_vis}m\n"
        f"Produce the Cedar-verified Rescue Card as JSON."
    )

    response = agent(prompt)
    return {
        "live_weather": live_weather,
        "physics": physics,
        "agent_output": str(response),
    }
