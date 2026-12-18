import base64
import json
import os
import uuid
from datetime import datetime, timezone
from decimal import Decimal

import boto3

from rescue_agent import run_rescue_copilot

TABLE_NAME = os.environ.get("TRIPS_TABLE", "FogShieldTrips")

_table = None


def _get_table():
    """Lazily creates the DynamoDB table resource (keeps imports region-independent)."""
    global _table
    if _table is None:
        _table = boto3.resource("dynamodb").Table(TABLE_NAME)
    return _table


def _to_dynamo(obj):
    """Converts floats to Decimal and drops None values for DynamoDB compatibility."""
    def strip_none(value):
        if isinstance(value, dict):
            return {k: strip_none(v) for k, v in value.items() if v is not None}
        if isinstance(value, list):
            return [strip_none(v) for v in value if v is not None]
        return value

    return json.loads(json.dumps(strip_none(obj), default=str), parse_float=Decimal)


def _json_default(value):
    """Serialises DynamoDB Decimals back to int/float for API responses."""
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    return str(value)


def _response(status_code: int, body: dict):
    return {
        "statusCode": status_code,
        "headers": {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
        },
        "body": json.dumps(body, default=_json_default, ensure_ascii=False),
    }


def _method(event) -> str:
    return (event.get("requestContext", {}).get("http", {}).get("method") or "").upper()


def lambda_handler(event, context):
    route_key = event.get("routeKey", "")
    method = _method(event)

    if method == "OPTIONS":
        return _response(204, {})

    if route_key == "GET /trips" or method == "GET":
        try:
            items = _get_table().scan(Limit=50).get("Items", [])
            items.sort(key=lambda i: i.get("timestamp_utc", ""), reverse=True)
            return _response(200, {"trips": items[:20]})
        except Exception as exc:
            return _response(500, {"error": f"DynamoDB scan failed: {exc}"})

    try:
        raw = event.get("body") or "{}"
        if event.get("isBase64Encoded"):
            raw = base64.b64decode(raw).decode("utf-8")
        body = json.loads(raw)
        if not isinstance(body, dict):
            raise ValueError("Request body must be a JSON object.")
    except (json.JSONDecodeError, ValueError, UnicodeDecodeError) as exc:
        return _response(400, {"error": f"Invalid JSON body: {exc}"})

    trip_id = body.get("trip_id") or f"FS-{uuid.uuid4().hex[:8].upper()}"
    timestamp = datetime.now(timezone.utc).isoformat()

    try:
        result = run_rescue_copilot(body)
    except ValueError as exc:
        return _response(400, {"error": str(exc)})
    except Exception as exc:
        return _response(500, {"error": f"{type(exc).__name__}: {exc}"})

    aws_trace = {
        "mode": "LIVE_AWS",
        "agent_mode": result["agent_mode"],
        "cedar_override": result["cedar_override"],
        "trip_id": trip_id,
        "lambda_request_id": getattr(context, "aws_request_id", "local-test"),
        "dynamodb_table": TABLE_NAME,
        "timestamp_utc": timestamp,
        "dynamodb_status": "PENDING",
    }

    item = {
        "trip_id": trip_id,
        "timestamp_utc": timestamp,
        "input": body,
        "live_weather": result["live_weather"],
        "physics": result["physics"],
        "rescue_card": result["rescue_card"],
        "cedar_trace": result["cedar_trace"],
        "cedar_audit": result["cedar_audit"],
        "passenger_message": result["passenger_message"],
        "agent_output": result["agent_output"],
        "aws_trace": aws_trace,
    }
    try:
        _get_table().put_item(Item=_to_dynamo(item))
        aws_trace["dynamodb_status"] = "PUT_ITEM_OK"
    except Exception as exc:
        # Persisting is best-effort: the traveller still gets their rescue card.
        aws_trace["dynamodb_status"] = f"PUT_ITEM_FAILED: {type(exc).__name__}"

    return _response(200, {
        "trip_id": trip_id,
        "mode": "LIVE_AWS",
        "agent_mode": result["agent_mode"],
        "live_weather": result["live_weather"],
        "physics": result["physics"],
        "rescue_card": result["rescue_card"],
        "cedar_trace": result["cedar_trace"],
        "cedar_audit": result["cedar_audit"],
        "passenger_message": result["passenger_message"],
        "agent_output": result["agent_output"],
        "agent_error": result["agent_error"],
        "aws_trace": aws_trace,
    })
