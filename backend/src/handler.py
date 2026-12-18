import base64
import json
import os
import uuid
from datetime import datetime, timezone
from decimal import Decimal

import boto3

from rescue_agent import configured_model_id, run_rescue_copilot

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


# Only the fields the dispatch list needs; names go through placeholders because
# INPUT is a DynamoDB reserved word.
_TRIP_FIELDS = ("trip_id", "timestamp_utc", "input", "physics", "rescue_card", "aws_trace", "passenger_message")
_MAX_SCAN_PAGES = 10


def _recent_trips(limit: int = 20) -> list:
    """Newest trips first. A scan has no order, so read every page (bounded) before sorting."""
    names = {f"#f{i}": field for i, field in enumerate(_TRIP_FIELDS)}
    kwargs = {"ProjectionExpression": ", ".join(names), "ExpressionAttributeNames": names}
    table = _get_table()
    items = []
    for _ in range(_MAX_SCAN_PAGES):
        page = table.scan(**kwargs)
        items.extend(page.get("Items", []))
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    items.sort(key=lambda i: i.get("timestamp_utc", ""), reverse=True)
    return items[:limit]


def lambda_handler(event, context):
    route_key = event.get("routeKey", "")
    method = _method(event)

    if method == "OPTIONS":
        return _response(204, {})

    if route_key == "GET /trips" or method == "GET":
        try:
            return _response(200, {"trips": _recent_trips()})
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

    http = event.get("requestContext", {})
    aws_trace = {
        "mode": "LIVE_AWS",
        "agent_mode": result["agent_mode"],
        "cedar_override": result["cedar_override"],
        "trip_id": trip_id,
        "lambda_request_id": getattr(context, "aws_request_id", "local-test"),
        "lambda_function": getattr(context, "function_name", "local"),
        "region": os.environ.get("AWS_REGION", "local"),
        "sam_stack": os.environ.get("FOGSHIELD_STACK_NAME", "local"),
        "api_gateway": f"HTTP API {http.get('apiId', 'local')} · stage {http.get('stage', '$default')}",
        "bedrock_model_id": (
            configured_model_id()
            if os.environ.get("FOGSHIELD_AGENT_MODE", "strands").lower() == "strands"
            else "off (AgentMode=deterministic)"
        ),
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

    # One structured line per dispatch, so CloudWatch shows the same IDs as the UI trace bar.
    print(json.dumps({
        "event": "analyze",
        "trip_id": trip_id,
        "lambda_request_id": aws_trace["lambda_request_id"],
        "agent_mode": result["agent_mode"],
        "cedar_override": result["cedar_override"],
        "verdict": result["rescue_card"]["verdict"],
        "cedar_decision": result["cedar_audit"]["decision"],
        "cedar_policy": result["cedar_audit"]["policy_id"],
        "agent_error": result["agent_error"],
        "dynamodb_status": aws_trace["dynamodb_status"],
    }, ensure_ascii=False))

    return _response(200, {
        "trip_id": trip_id,
        "mode": "LIVE_AWS",
        "agent_mode": result["agent_mode"],
        "live_weather": result["live_weather"],
        "physics": result["physics"],
        "rescue_card": result["rescue_card"],
        "cedar_trace": result["cedar_trace"],
        "cedar_audit": result["cedar_audit"],
        "agent_rejected": result["agent_rejected"],
        "passenger_message": result["passenger_message"],
        "agent_output": result["agent_output"],
        "agent_error": result["agent_error"],
        "aws_trace": aws_trace,
    })
