# Architecture

A caller reaches Maya, a Vapi assistant. Maya talks, and when she needs data she calls a tool. Every custom tool posts to the same n8n webhook. n8n checks a shared secret, runs the matching workflow, and returns a short sentence Maya can speak. When the call ends, Vapi sends a second webhook that logs the lead.

```mermaid
flowchart LR
  Caller --> Vapi["Vapi assistant Maya"]
  Vapi -->|tool-calls| Router["n8n 01 Vapi tool router"]
  Router --> Search["02 Search listings"] --> Sheet[Google Sheet]
  Router --> Avail["03 Check availability"] --> Cal[Google Calendar]
  Router --> Book["04 Book viewing"] --> Cal
  Book --> HubSpot
  Book -.->|after the booking| Notify["Gmail confirmation"]
  Router --> Manage["05 Find, reschedule, cancel"] --> Cal
  Vapi -->|end-of-call-report| Report["06 End of call report"] --> HubSpot
  Report --> CallLog[Sheet Call Log]
  Report --> AgentEmail[Agent follow-up email]
```

## Tools

| Tool | What Maya uses it for |
|---|---|
| `search_listings` | Reads the listings sheet and speaks up to three matches. Pending listings stay hidden. |
| `check_availability` | Builds 30-minute slots from 9:00 to 18:00 America/New_York, minus busy events, Sundays, past times, and dates more than 30 days out. |
| `book_viewing` | Rechecks the slot, creates the calendar event, upserts the HubSpot contact, then emails a confirmation if the caller gave an address. |
| `find_booking` | Lists upcoming events whose description contains this caller's phone number. |
| `reschedule_viewing` | Moves one of those events after checking the new time is free. |
| `cancel_viewing` | Deletes one of those events and adds a HubSpot note. |
| `transferCall` | Dials the human agent number from `.env`. |
| `endCall` | Hangs up after Maya says goodbye. |

The router rejects requests that do not send the `x-vapi-secret` header. A tool error still returns a spoken fallback instead of an HTTP 500, so the call does not die mid-sentence.
