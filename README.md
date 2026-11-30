<h1 align="center">Haven Realty AI Receptionist</h1>

<p align="center">
  <b>An AI receptionist that answers calls 24/7.</b> Maya books property viewings on a real calendar and logs every lead to the CRM. Built with Vapi and n8n.
</p>

<p align="center">
  <a href="#try-it">Try it</a> •
  <a href="#architecture">Architecture</a> •
  <a href="#engineering-decisions">Decisions</a> •
  <a href="#setup">Setup</a> •
  <a href="docs/deploy.md">Deploy</a> •
  <a href="#tests">Tests</a> •
  <a href="SECURITY.md">Security</a>
</p>

<p align="center">
  <a href="https://github.com/gadisaka/voice-receptionist/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/gadisaka/voice-receptionist/test.yml?style=flat-square&label=tests"></a>
  <img alt="Voice" src="https://img.shields.io/badge/voice-Vapi-555?style=flat-square">
  <img alt="Workflows" src="https://img.shields.io/badge/workflows-n8n-EA4B71?style=flat-square">
  <img alt="CRM" src="https://img.shields.io/badge/CRM-HubSpot-FF7A59?style=flat-square">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-green?style=flat-square"></a>
</p>

## Try it

Call **+1 (712) 409-2054**. Maya answers around the clock from a small server; see [docs/deploy.md](docs/deploy.md).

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

Quick tunnels change URL every restart. Update `N8N_PUBLIC_URL`, recreate n8n, and run `npm run vapi:sync` again.

### Run it on a server

Once it works on the laptop, one command moves n8n, with its workflows and credentials, to a small Linux server behind Caddy and HTTPS, then points Vapi at it:

```sh
npm run server:move -- root@<server-ip>   # add a domain as a second argument, or get a free sslip.io address
```

Only the webhooks are public; the n8n editor stays private behind an SSH tunnel (`npm run server:editor`). Nightly backups are included. Full guide: [docs/deploy.md](docs/deploy.md).

## Tests

```sh
npm install
npm test                    # slot maths, timezones, search and booking ownership; no accounts needed
bash tests/run-tests.sh     # book, busy slot, find, reschedule, cancel and a missing secret against a live n8n
bash tests/edge-cases.sh    # past times, Sundays, after hours and a repeated booking
```

GitHub Actions runs `npm test` on every push and checks that the committed workflows match `npm run n8n:build`.

## What I'd do next

Text confirmations and day-before reminders, a code by text before changing a booking, multiple agent calendars, a two-way sync of viewings into the CRM, outbound callbacks, and Spanish. Transfer from this US Vapi number to an international mobile is the fragile hop; a local number in the caller's country would be the production fix.

## License

[MIT](LICENSE). Security reports: see [SECURITY.md](SECURITY.md). Contributions: see [CONTRIBUTING.md](CONTRIBUTING.md).
