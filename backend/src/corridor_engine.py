"""
FogShield OS corridor engine.

Pure, deterministic physics for the Varanasi -> New Delhi winter fog corridor:
  * live fog telemetry (Open-Meteo, CC BY 4.0) with an offline fallback
  * hidden delay creep from stale GPS pings
  * Dual-Train Domino: the connecting train is often stuck in the same fog bank
  * upstream bail-out lookup (deboard one junction early)

No AWS or LLM dependencies, so it is safe to import in Lambda, tests and local scripts.
"""
import json
import math
import urllib.request

# Ordered west-bound along the corridor: BSB -> PRYJ -> CNB -> GZB -> NDLS
CORRIDOR_ORDER = ["BSB", "PRYJ", "CNB", "GZB", "NDLS"]

CORRIDOR_NODES = {
    "BSB": {"name": "Varanasi Jn", "name_hi": "वाराणसी जंक्शन", "lat": 25.326, "lon": 82.986, "transfer_mins": 15},
    "PRYJ": {"name": "Prayagraj Jn", "name_hi": "प्रयागराज जंक्शन", "lat": 25.444, "lon": 81.830, "transfer_mins": 18},
    "CNB": {"name": "Kanpur Central", "name_hi": "कानपुर सेंट्रल", "lat": 26.454, "lon": 80.351, "transfer_mins": 20},
    "GZB": {"name": "Ghaziabad Jn", "name_hi": "गाज़ियाबाद जंक्शन", "lat": 28.651, "lon": 77.429, "transfer_mins": 12},
    "NDLS": {"name": "New Delhi", "name_hi": "नई दिल्ली", "lat": 28.642, "lon": 77.220, "transfer_mins": 25},
}

# Visibility thresholds (metres)
DENSE_FOG_M = 100
MODERATE_FOG_M = 200

# Survival probability at/above which the connection is considered safe to HOLD.
# Must match `context.survival_probability >= 55` in fog_safety.cedar.
HOLD_THRESHOLD = 55

UPSTREAM_BAILOUTS = {
    "NDLS": {
        "bailout_code": "GZB",
        "bailout_station": "Ghaziabad Jn (GZB)",
        "reason": "Avoids the New Delhi outer-signal fog bottleneck (40-75 min crawl).",
        "fallback": "07:15 AM UPSRTC Volvo / Intercity Express from GZB onward.",
    },
    "GZB": {
        "bailout_code": "CNB",
        "bailout_station": "Kanpur Central (CNB)",
        "reason": "Leaves the NCR fog belt before the Ghaziabad yard pile-up.",
        "fallback": "Early-morning Shatabdi / Vande Bharat from CNB toward Delhi NCR.",
    },
    "CNB": {
        "bailout_code": "PRYJ",
        "bailout_station": "Prayagraj Jn (PRYJ)",
        "reason": "Bypasses Kanpur Central fog congestion.",
        "fallback": "06:30 AM Shatabdi / AC Sleeper Bus corridor.",
    },
    "PRYJ": {
        "bailout_code": "BSB",
        "bailout_station": "Varanasi Jn (BSB)",
        "reason": "Stay at the origin hub until the Prayagraj fog front lifts.",
        "fallback": "Re-book on the first post-dawn departure from BSB.",
    },
    "BSB": {
        "bailout_code": "BSB",
        "bailout_station": "Varanasi Jn (BSB)",
        "reason": "Origin junction: wait in the retiring room until visibility improves.",
        "fallback": "Re-book on the first post-dawn departure from BSB.",
    },
}


def fetch_live_fog_telemetry(station_code: str, timeout: float = 5.0) -> dict:
    """Fetches real-time visibility and temperature from Open-Meteo (CC BY 4.0).

    Falls back to a deterministic dense-fog snapshot when offline.
    """
    code = station_code if station_code in CORRIDOR_NODES else "NDLS"
    node = CORRIDOR_NODES[code]
    url = (
        "https://api.open-meteo.com/v1/forecast?"
        f"latitude={node['lat']}&longitude={node['lon']}"
        "&current=temperature_2m,visibility,relative_humidity_2m"
    )
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            current = json.loads(resp.read().decode()).get("current", {})
            return {
                "station": code,
                "name": node["name"],
                "visibility_m": int(current.get("visibility", 500)),
                "temp_c": float(current.get("temperature_2m", 8.0)),
                "humidity_pct": int(current.get("relative_humidity_2m", 90)),
                "source": "open-meteo",
            }
    except Exception:
        return {
            "station": code,
            "name": node["name"],
            "visibility_m": 150,
            "temp_c": 6.5,
            "humidity_pct": 95,
            "source": "offline-fallback",
        }


def train2_domino_delay(train1_delay_mins: int, train2_corridor_visibility_m: int) -> int:
    """Expected delay of the connecting train if it is crawling through the same fog bank."""
    if train2_corridor_visibility_m < DENSE_FOG_M:
        return int(train1_delay_mins * 0.9)
    if train2_corridor_visibility_m < MODERATE_FOG_M:
        return int(train1_delay_mins * 0.45)
    return 0


def survival_from_slack(slack_mins: float) -> int:
    """Logistic connection-survival curve; 0 min slack -> 50%. Clamped to 2..98."""
    prob = 100.0 / (1.0 + math.exp(-slack_mins / 6.0))
    return int(max(2, min(98, round(prob))))


def compute_dual_train_survival(
    scheduled_layover_mins: int,
    train1_delay_mins: int,
    data_staleness_mins: int,
    junction_code: str,
    junction_visibility_m: int,
    train2_corridor_visibility_m: int,
) -> dict:
    """Models hidden fog creep + the Dual-Train Domino delay.

    effective_buffer_mins = minutes between Train 1 arriving and Train 2 departing.
    slack_mins            = effective buffer minus the platform transfer time.
    """
    transfer_mins = CORRIDOR_NODES.get(junction_code, {}).get("transfer_mins", 20)

    # Hidden creep: stale GPS in dense fog hides extra crawl time
    fog_multiplier = 0.55 if junction_visibility_m < 150 else 0.25
    hidden_creep_mins = int(data_staleness_mins * fog_multiplier)

    domino_mins = train2_domino_delay(train1_delay_mins, train2_corridor_visibility_m)

    effective_buffer_mins = int(
        scheduled_layover_mins - train1_delay_mins - hidden_creep_mins + domino_mins
    )
    slack_mins = effective_buffer_mins - transfer_mins
    survival_probability = survival_from_slack(slack_mins)

    return {
        "junction": junction_code,
        "transfer_mins": transfer_mins,
        "hidden_creep_mins": hidden_creep_mins,
        "train2_domino_delay_mins": domino_mins,
        "train2_in_dense_fog": train2_corridor_visibility_m < DENSE_FOG_M,
        "effective_buffer_mins": effective_buffer_mins,
        "slack_mins": slack_mins,
        "survival_probability": survival_probability,
        "physics_verdict": "HOLD" if survival_probability >= HOLD_THRESHOLD else "AT_RISK",
    }


def get_upstream_bailout(junction_code: str) -> dict:
    """Returns the verified upstream deboarding option before a congested winter junction."""
    return dict(UPSTREAM_BAILOUTS.get(junction_code, UPSTREAM_BAILOUTS["NDLS"]))
