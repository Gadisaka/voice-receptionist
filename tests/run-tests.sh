#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
set -a
# shellcheck disable=SC1091
source .env
set +a

BASE="${N8N_PUBLIC_URL%/}/webhook/vapi-tools"
if ! curl -sf -m 12 "${N8N_PUBLIC_URL%/}/healthz" >/dev/null; then
  echo "Public tunnel is not answering. Using http://localhost:5678"
  BASE="http://localhost:5678/webhook/vapi-tools"
fi

python3 - "$BASE" "$VAPI_SERVER_SECRET" "${AGENT_NOTIFY_EMAIL}" <<'PY'
import json, sys, urllib.request, urllib.error
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

base, secret, email = sys.argv[1:]
tz = ZoneInfo("America/New_York")
day = datetime.now(tz).date() + timedelta(days=1)
while day.weekday() == 6:
    day += timedelta(days=1)
start = datetime(day.year, day.month, day.day, 11, 30, tzinfo=tz)
later = datetime(day.year, day.month, day.day, 16, 0, tzinfo=tz)
phone = "+14155550199"
other = "+14155550198"

def post(payload, header=True):
    data = json.dumps(payload).encode()
    headers = {"Content-Type": "application/json"}
    if header:
        headers["x-vapi-secret"] = secret
    request = urllib.request.Request(base, data=data, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            body = response.read().decode()
            print(response.status, body[:500])
            return response.status, json.loads(body) if body else {}
    except urllib.error.HTTPError as error:
        body = error.read().decode()
        print(error.code, body[:500])
        return error.code, body

def tool(name, arguments, call_id, number=phone):
    return {
        "message": {
            "type": "tool-calls",
            "toolCallList": [{
                "id": call_id,
                "type": "function",
                "function": {"name": name, "arguments": arguments},
            }],
            "call": {"id": call_id, "customer": {"number": number}},
        }
    }

def spoken(body):
    return body["results"][0]["result"]

failures = []

print("=== malformed ===")
status, body = post(json.load(open("tests/payloads/malformed.json")))
if status != 200 or "results" not in body:
    failures.append("malformed did not return results")

print("=== stringified search ===")
status, body = post(json.load(open("tests/payloads/search-stringified.json")))
text = spoken(body) if status == 200 and isinstance(body, dict) else ""
print(text)
if "HR-104" not in text:
    failures.append("stringified search missed HR-104")

print("=== search ===")
status, body = post(json.load(open("tests/payloads/search-listings.json")))
text = spoken(body) if status == 200 and isinstance(body, dict) else ""
print(text)
if "HR-101" not in text or "HR-109" in text:
    failures.append(f"search result unexpected: {text}")

print("=== availability", day.isoformat(), "===")
status, body = post(tool("check_availability", {"date": day.isoformat(), "time_preference": "morning"}, "call_avail"))
text = spoken(body) if status == 200 and isinstance(body, dict) else ""
print(text)
if "I have" not in text and "fully booked" not in text and "closed" not in text:
    failures.append(f"availability result unexpected: {text}")

print("=== book ===")
status, body = post(tool("book_viewing", {
    "full_name": "Test Caller",
    "property_id": "HR-101",
    "start_time": start.isoformat(),
    "email": email,
    "budget": "2000",
    "move_timeline": "next month",
    "lead_intent": "rent",
}, "call_book"))
text = spoken(body) if status == 200 and isinstance(body, dict) else ""
print(text)
if "booked" not in text.lower():
    failures.append(f"book result unexpected: {text}")

print("=== book busy ===")
status, body = post(tool("book_viewing", {
    "full_name": "Other Caller",
    "property_id": "HR-101",
    "start_time": start.isoformat(),
    "lead_intent": "rent",
}, "call_busy", other))
text = spoken(body) if status == 200 and isinstance(body, dict) else ""
print(text)
if "isn't available" not in text.lower() and "already" not in text.lower():
    failures.append(f"busy slot was not rejected: {text}")

print("=== find ===")
status, body = post(tool("find_booking", {}, "call_find"))
text = spoken(body) if status == 200 and isinstance(body, dict) else ""
print(text)
if "Reference " not in text:
    failures.append(f"find did not return a reference: {text}")
    event_id = ""
else:
    event_id = text.split("Reference ", 1)[1].split(".", 1)[0].strip()

if event_id:
    print("=== reschedule", event_id, "===")
    status, body = post(tool("reschedule_viewing", {"event_id": event_id, "new_start_time": later.isoformat()}, "call_move"))
    text = spoken(body) if status == 200 and isinstance(body, dict) else ""
    print(text)
    if "moved" not in text.lower():
        failures.append(f"reschedule result unexpected: {text}")

    print("=== cancel ===")
    status, body = post(tool("cancel_viewing", {"event_id": event_id, "reason": "test cleanup"}, "call_cancel"))
    text = spoken(body) if status == 200 and isinstance(body, dict) else ""
    print(text)
    if "cancelled" not in text.lower():
        failures.append(f"cancel result unexpected: {text}")

print("=== missing secret ===")
status, _body = post(json.load(open("tests/payloads/malformed.json")), header=False)
if status not in (401, 403):
    failures.append(f"missing secret returned {status}")

if failures:
    print("FAILED")
    for failure in failures:
        print("-", failure)
    sys.exit(1)
print("ALL CHECKS PASSED")
PY
