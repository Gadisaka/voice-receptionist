# Haven Realty AI Receptionist

An AI receptionist that answers calls 24/7, books property viewings, and logs every lead to the CRM — built with Vapi + n8n.

## Try it

Call **+1 (712) 409-2054**. The line is offline when the local Cloudflare tunnel is not running.

Demo video: record it from [docs/demo-script.md](docs/demo-script.md).

## Problem → Solution

A missed call is a missed lead, especially after hours. Maya answers, searches real listings, books a viewing on a real calendar, and writes the lead into HubSpot before the caller hangs up.

## Features

- Inbound phone calls and a browser test call, with the same assistant.
- Listing search across rent and sale, with pending homes left out.
- Availability in America/New_York, then book, reschedule, and cancel.
- Confirmation email, HubSpot contact, call note, and a call-log row.
- Transfer to a person, and a refusal of legal or mortgage advice.
- Shared-secret webhooks and an error workflow that emails the agent.

## Architecture

```mermaid
flowchart LR
  Caller --> Vapi["Vapi assistant Maya"]
  Vapi -->|tool-calls| Router["n8n router"]
  Router --> Sheet[Google Sheet]
  Router --> Cal[Google Calendar]
  Router --> HubSpot
  Vapi -->|end of call| Report["n8n end-of-call"] --> HubSpot
```

The full diagram and tool table are in [docs/architecture.md](docs/architecture.md).

## Results

From the connected demo calls (one web booking and four inbound phone calls):

- Average length: about 82 seconds.
- Average cost: about $0.15 per call.
- The scripted phone scenarios — book, busy time, reschedule, cancel, transfer, and a mortgage-advice refusal — were confirmed on live calls.
- Booking the same slot twice returns the existing viewing instead of creating another event.

## Engineering decisions

- **Respond, then finish.** Tool results are one speakable sentence. Confirmation email and CRM notes do not block that response. The end-of-call webhook answers `{ ok: true }` before it writes the log.
- **Idempotent booking.** If the same phone number already has an event at that start time, Maya returns that booking.
- **Secret check.** n8n rejects tool and event webhooks that omit `x-vapi-secret`.
- **One timezone.** n8n, the slot math, and the prompt all use America/New_York.
- **Errors stay on the call.** A failed tool becomes a polite sentence. A failed workflow emails the agent with the execution link.

## Setup

Condensed from [DAY1_VOICE_RECEPTIONIST_GUIDE.md](DAY1_VOICE_RECEPTIONIST_GUIDE.md):

1. Copy `.env.example` to `.env` and fill in the Vapi, n8n, Google, and HubSpot values. Do not commit `.env`.
2. `docker compose up -d`, then expose port 5678 with `cloudflared tunnel --url http://localhost:5678`. Put that URL in `N8N_PUBLIC_URL` and recreate the container.
3. Import `data/listings.csv` into a Google Sheet and connect Google, HubSpot, and the Vapi header credential in n8n.
4. `npm install`, then `npm run n8n:push` and `npm run vapi:sync`.

Workflow JSON keeps credential names and sheet ids as placeholders. The push script fills them from `.env` and the n8n credential list.

Quick tunnels change URL every restart. Update `N8N_PUBLIC_URL`, recreate n8n, and run `npm run vapi:sync` again. A stable demo belongs on a small VPS with a domain.

## What I'd do next

Multiple agent calendars, a two-way sync of viewings into the CRM, outbound callbacks, Spanish, and a VPS deployment so the number stays up when this laptop sleeps. Transfer from this US Vapi number to an international mobile is the fragile hop; a local number in the caller's country would be the production fix.
