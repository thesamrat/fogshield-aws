import json
import os
import uuid
from datetime import datetime, timezone
from decimal import Decimal
import boto3
from rescue_agent import run_rescue_copilot

dynamodb = boto3.resource("dynamodb")
TABLE_NAME = os.environ.get("TRIPS_TABLE", "FogShieldTrips")


def _to_dynamo(obj):
    """Converts floats to Decimal for DynamoDB compatibility."""
    return json.loads(json.dumps(obj), parse_float=Decimal)


def _response(status_code: int, body: dict):
    return {
        "statusCode": status_code,
        "headers": {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
        },
        "body": json.dumps(body, default=str),
    }


def lambda_handler(event, context):
    route_key = event.get("routeKey", "")
    table = dynamodb.Table(TABLE_NAME)

    if route_key == "GET /trips" or event.get("requestContext", {}).get("http", {}).get("method") == "GET":
        res = table.scan(Limit=20)
        return _response(200, {"trips": res.get("Items", [])})

    try:
        body = json.loads(event.get("body") or "{}")
        trip_id = body.get("trip_id") or f"FS-{uuid.uuid4().hex[:8].upper()}"
        timestamp = datetime.now(timezone.utc).isoformat()

        result = run_rescue_copilot(body)

        aws_trace = {
            "trip_id": trip_id,
            "lambda_request_id": getattr(context, "aws_request_id", "local-test"),
            "dynamodb_table": TABLE_NAME,
            "timestamp_utc": timestamp,
        }

        item = {
            "trip_id": trip_id,
            "timestamp_utc": timestamp,
            "input": body,
            "live_weather": result["live_weather"],
            "physics": result["physics"],
            "agent_output": result["agent_output"],
            "aws_trace": aws_trace,
        }
        table.put_item(Item=_to_dynamo(item))

        return _response(200, {
            "trip_id": trip_id,
            "live_weather": result["live_weather"],
            "physics": result["physics"],
            "agent_output": result["agent_output"],
            "aws_trace": aws_trace,
        })
    except Exception as exc:
        return _response(500, {"error": str(exc)})
