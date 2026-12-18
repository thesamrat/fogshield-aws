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


def fetch_live_fog_telemetry(station_code: str, timeout: float = 3.0) -> dict:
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


def _core_physics(
    scheduled_layover_mins: int,
    train1_delay_mins: int,
    data_staleness_mins: int,
    junction_code: str,
    junction_visibility_m: int,
    train2_corridor_visibility_m: int,
) -> dict:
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


def _min_hold_slack() -> int:
    for slack in range(-200, 201):
        if survival_from_slack(slack) >= HOLD_THRESHOLD:
            return slack
    raise RuntimeError("survival curve never reaches HOLD_THRESHOLD")


# Smallest whole-minute slack that still clears the HOLD line (2 min with the shipped curve).
MIN_HOLD_SLACK_MINS = _min_hold_slack()

# How far the HOLD margin search looks ahead (minutes of extra Train 1 delay).
SENSITIVITY_SEARCH_CAP_MINS = 240

# Visibility used for "Train 2 clears the fog" (no domino delay at all).
CLEAR_VISIBILITY_M = 1000


def compute_sensitivity(
    scheduled_layover_mins: int,
    train1_delay_mins: int,
    data_staleness_mins: int,
    junction_code: str,
    junction_visibility_m: int,
    train2_corridor_visibility_m: int,
    verdict: str = None,
) -> dict:
    """Counterfactual decision boundary: what has to change for the verdict to flip.

    HOLD              -> margin_to_bailout_mins: the smallest extra Train 1 delay that drops
                         survival below HOLD_THRESHOLD (searched minute by minute, because the
                         domino term partly offsets each extra minute), and whether Train 2
                         leaving the fog bank alone would break the hold.
    SPRINT / BAILOUT  -> needed_domino_delay_mins: how late Train 2 would have to run for the
                         connection to clear the HOLD line. Exact, since the buffer is linear
                         in the domino delay.
    """
    args = (
        scheduled_layover_mins,
        train1_delay_mins,
        data_staleness_mins,
        junction_code,
        junction_visibility_m,
        train2_corridor_visibility_m,
    )
    base = _core_physics(*args)
    if verdict is None:
        verdict = "HOLD" if base["physics_verdict"] == "HOLD" else "UPSTREAM_BAILOUT"

    if verdict == "HOLD":
        margin = None
        for extra in range(1, SENSITIVITY_SEARCH_CAP_MINS + 1):
            probe = _core_physics(scheduled_layover_mins, train1_delay_mins + extra, *args[2:])
            if probe["survival_probability"] < HOLD_THRESHOLD:
                margin = extra
                break
        cleared = _core_physics(*args[:5], CLEAR_VISIBILITY_M)
        t2_breaks = base["train2_domino_delay_mins"] > 0 and cleared["survival_probability"] < HOLD_THRESHOLD
        if margin is None:
            head = f"Waiting stays the right call even if your train loses another {SENSITIVITY_SEARCH_CAP_MINS} min"
            summary = head + (", unless your connecting train gets out of the fog." if t2_breaks else ".")
        else:
            summary = f"Waiting stays the right call unless your train loses {margin}+ more min" + (
                " or your connecting train gets out of the fog." if t2_breaks else "."
            )
        return {
            "verdict": "HOLD",
            "boundary": f"survival < {HOLD_THRESHOLD}%",
            "margin_to_bailout_mins": margin,
            "train2_clearing_breaks_hold": t2_breaks,
            "tipping_point_summary": summary,
        }

    current = base["train2_domino_delay_mins"]
    needed = current + (MIN_HOLD_SLACK_MINS - base["slack_mins"])
    now = "it is on time now" if current == 0 else f"it is about {current} min late now"
    if verdict == "SPRINT":
        summary = (
            f"Waiting only works if your connecting train runs {needed}+ min late ({now}); "
            "until then, a quick platform change is the safe plan."
        )
    else:
        summary = f"Getting off early stays the safer plan unless your connecting train runs {needed}+ min late ({now})."
    return {
        "verdict": verdict,
        "boundary": f"survival >= {HOLD_THRESHOLD}%",
        "needed_domino_delay_mins": needed,
        "current_domino_delay_mins": current,
        "additional_domino_delay_mins": needed - current,
        "tipping_point_summary": summary,
    }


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
    sensitivity           = counterfactual decision boundary (see compute_sensitivity).
    """
    args = (
        scheduled_layover_mins,
        train1_delay_mins,
        data_staleness_mins,
        junction_code,
        junction_visibility_m,
        train2_corridor_visibility_m,
    )
    physics = _core_physics(*args)
    physics["sensitivity"] = compute_sensitivity(*args)
    return physics


def get_upstream_bailout(junction_code: str) -> dict:
    """Returns the verified upstream deboarding option before a congested winter junction."""
    return dict(UPSTREAM_BAILOUTS.get(junction_code, UPSTREAM_BAILOUTS["NDLS"]))
