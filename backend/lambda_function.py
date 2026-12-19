"""Fog Mode backend: AWS Lambda behind API Gateway (POST /check).
Environment variables (all optional for local testing):
  TABLE_NAME  - DynamoDB table (partition key: journeyId, string)
  TOPIC_ARN   - SNS topic for high-risk alerts
EventBridge can invoke this same function on a schedule with
{"source": "aws.events"} to re-check saved journeys (see monitor_saved_journeys).
"""
import json, os, uuid, time
from datetime import datetime, timezone

try:
    import boto3
    _db = boto3.resource("dynamodb")
    _sns = boto3.client("sns")
except ImportError:  # lets you run tests without boto3 installed
    boto3 = None

HEADERS = {"Content-Type": "application/json", "Access-Control-Allow-Origin": "*"}


def to_minutes(hhmm: str) -> int:
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def calculate_risk(scheduled_arrival, delay, departure, min_transfer):
    sched = to_minutes(scheduled_arrival)
    expected = sched + int(delay)                 # Expected Arrival
    dep = to_minutes(departure)
    if dep < sched:
        dep += 1440                               # departs after midnight
    available = dep - expected                    # Available Transfer Time
    buffer = available - int(min_transfer)        # Safety Buffer
    risk = "HIGH" if buffer < 0 else "MEDIUM" if buffer < 15 else "LOW"
    return {"sched": sched, "expected": expected, "dep": dep,
            "available": available, "required": int(min_transfer),
            "buffer": buffer, "risk": risk}


def validate(body):
    for key in ("scheduledArrival", "delay", "departure", "minTransfer"):
        if body.get(key) in (None, ""):
            return f"Missing field: {key}"
    return None


def save_journey(body, result):
    if not os.environ.get("TABLE_NAME") or boto3 is None:
        return
    _db.Table(os.environ["TABLE_NAME"]).put_item(Item={
        "journeyId": str(uuid.uuid4()), "createdAt": datetime.now(timezone.utc).isoformat(),
        "input": json.dumps(body), "risk": result["risk"], "buffer": result["buffer"]})


def send_alert(body, result):
    if result["risk"] == "LOW" or not os.environ.get("TOPIC_ARN") or boto3 is None:
        return
    _sns.publish(TopicArn=os.environ["TOPIC_ARN"], Subject="Fog Mode alert",
                 Message=f"Your first train is delayed by {body['delay']} minutes. "
                         f"Connection risk: {result['risk']} (buffer {result['buffer']} min).")


def monitor_saved_journeys():
    """TODO: scan DynamoDB, fetch updated delays, recalculate, alert via SNS."""
    return {"statusCode": 200, "headers": HEADERS, "body": json.dumps({"monitored": 0})}


def lambda_handler(event, context=None):
    if event.get("source") == "aws.events":       # EventBridge schedule
        return monitor_saved_journeys()
    try:
        body = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        return {"statusCode": 400, "headers": HEADERS, "body": json.dumps({"error": "Invalid JSON"})}
    error = validate(body)
    if error:
        return {"statusCode": 400, "headers": HEADERS, "body": json.dumps({"error": error})}
    result = calculate_risk(body["scheduledArrival"], body["delay"], body["departure"], body["minTransfer"])
    save_journey(body, result)
    send_alert(body, result)
    return {"statusCode": 200, "headers": HEADERS, "body": json.dumps(result)}


if __name__ == "__main__":  # quick local test: python lambda_function.py
    sample = {"scheduledArrival": "10:00", "delay": 40, "departure": "11:00", "minTransfer": 10}
    print(lambda_handler({"body": json.dumps(sample)}))
