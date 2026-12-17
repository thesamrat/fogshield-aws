import json
from src.corridor_engine import fetch_live_fog_telemetry, compute_dual_train_survival
from cedarpy import is_authorized, Decision
from pathlib import Path

policy = Path("policies/fog_safety.cedar").read_text(encoding="utf-8")
weather = fetch_live_fog_telemetry("NDLS")
physics = compute_dual_train_survival(60, 85, 40, "NDLS", 60, 400)

req = {
    "principal": 'Passenger::"traveler"',
    "action": 'Action::"SPRINT"',
    "resource": 'Trip::"active_trip"',
    "context": {
        "effective_buffer_mins": physics["effective_buffer_mins"],
        "junction_visibility_m": 60,
        "survival_probability": physics["survival_probability"],
    },
}
entities = [
    {"uid": {"type": "Passenger", "id": "traveler"}, "attrs": {"mobility": "elderly"}, "parents": []},
    {"uid": {"type": "Trip", "id": "active_trip"}, "attrs": {}, "parents": []},
]
res = is_authorized(req, policy, entities)
print("Live Weather:", json.dumps(weather))
print("Physics:", json.dumps(physics))
print("Cedar SPRINT decision for elderly in 60m fog:", "ALLOW" if res.decision == Decision.Allow else "DENY")
