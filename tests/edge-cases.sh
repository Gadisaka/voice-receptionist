#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
set -a
# shellcheck disable=SC1091
source .env
set +a

python3 - "$VAPI_SERVER_SECRET" <<'PY'
import json, sys, urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

secret = sys.argv[1]
tz = ZoneInfo("America/New_York")
now = datetime.now(tz)
tomorrow = now.date() + timedelta(days=1)
sunday = now.date() + timedelta(days=(6 - now.weekday()) % 7 or 7)
phone = "+14155550197"
base = "http://localhost:5678/webhook/vapi-tools"

def post(name, arguments, number=phone):
    payload = {
        "message": {
            "type": "tool-calls",
            "toolCallList": [{
                "id": name,
                "type": "function",
                "function": {"name": name, "arguments": arguments},
            }],
            "call": {"id": name, "customer": {"number": number}},
        }
    }
    request = urllib.request.Request(
        base,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "x-vapi-secret": secret},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        body = json.load(response)
    text = body["results"][0]["result"]
    print(f"=== {name} ===")
    print(text)
    return text

failures = []
past = post("book_viewing", {
    "full_name": "Edge Case",
    "property_id": "HR-101",
    "start_time": (now - timedelta(days=1)).isoformat(),
    "lead_intent": "rent",
})
if "already passed" not in past.lower():
    failures.append("past booking was not rejected")

closed = post("book_viewing", {
    "full_name": "Edge Case",
    "property_id": "HR-101",
    "start_time": datetime(sunday.year, sunday.month, sunday.day, 11, 0, tzinfo=tz).isoformat(),
    "lead_intent": "rent",
})
if "sunday" not in closed.lower():
    failures.append("sunday booking was not rejected")

late = post("book_viewing", {
    "full_name": "Edge Case",
    "property_id": "HR-101",
    "start_time": datetime(tomorrow.year, tomorrow.month, tomorrow.day, 20, 0, tzinfo=tz).isoformat(),
    "lead_intent": "rent",
})
if "9:00" not in late and "6:00" not in late:
    failures.append("after-hours booking was not rejected")

start = datetime(tomorrow.year, tomorrow.month, tomorrow.day, 15, 0, tzinfo=tz)
first = post("book_viewing", {
    "full_name": "Edge Case",
    "property_id": "HR-102",
    "start_time": start.isoformat(),
    "lead_intent": "rent",
})
second = post("book_viewing", {
    "full_name": "Edge Case",
    "property_id": "HR-102",
    "start_time": start.isoformat(),
    "lead_intent": "rent",
})
if "booked" not in first.lower():
    failures.append("first booking did not book")
if "booked" not in second.lower() or "isn't available" in second.lower():
    failures.append("duplicate booking did not return the existing viewing")

empty = post("find_booking", {}, "+14155550196")
if "don't see any upcoming" not in empty.lower():
    failures.append("empty find_booking did not offer to book")

if "booked" in first.lower():
    found = post("find_booking", {})
    if "Reference " in found:
        event_id = found.split("Reference ", 1)[1].split(".", 1)[0].strip()
        post("cancel_viewing", {"event_id": event_id, "reason": "edge-case cleanup"})

if failures:
    print("FAILED")
    for failure in failures:
        print("-", failure)
    sys.exit(1)
print("EDGE CHECKS PASSED")
PY
