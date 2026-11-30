# Security

Maya books, moves and cancels real calendar events and writes leads into a CRM, all from a phone call. This page explains what protects that and how to report a problem.

## Reporting a vulnerability

Please **don't open a public issue** for security problems. Report them privately through [GitHub security advisories](https://github.com/gadisaka/voice-receptionist/security/advisories/new) with steps to reproduce, and allow time for a fix before disclosing.

## Threat model

| Threat | Protection |
|---|---|
| Someone calling the n8n webhooks directly | Both webhooks (`vapi-tools` and `vapi-events`) require the `x-vapi-secret` header. Requests without it get a 403 before any workflow runs. |
| A caller changing someone else's viewing | Find, reschedule and cancel only work on events tagged with the caller's own number, compared digit by digit. A hidden or missing number owns nothing. |
| Double bookings from a repeated tool call | Booking the same number at the same start time returns the existing viewing instead of creating another. The slot is re-checked against the calendar right before the event is created. |
| The assistant inventing listings or times | The prompt requires `search_listings` before describing a property and `check_availability` before offering times. Bookings are validated server-side against business hours, Sundays, the past and a 30-day horizon. |
| Requests for legal, mortgage or negotiation advice | Maya declines and offers an agent callback or a transfer. |
| Someone reaching the n8n editor on the server | Caddy publishes only `/webhook/*` and `/healthz`; everything else returns 404. n8n listens on `127.0.0.1`, the firewall allows only SSH, 80 and 443, and the editor is opened through an SSH tunnel. See [docs/deploy.md](docs/deploy.md). |
| Secrets leaking | API keys live in `.env` and `.secrets/`, both ignored by git. Workflow JSON only holds placeholders, filled in by `npm run n8n:push`. The server's `.env` holds only the domain, timezone and n8n encryption key. |

## What's still up to you

- **Caller ID is the only identity check.** Phone numbers can be spoofed, so someone who fakes a customer's number can manage that customer's viewings. A production setup should confirm changes with a one-time code by text.
- **Two callers can still grab the same slot** if they book within the same second. There's no lock between the availability check and creating the event.
- **The webhook address is public.** The webhook secret is what protects it; use a long random value and rotate it if it leaks.

> [!IMPORTANT]
> This is a personal demo project and has **not** had a professional security audit.
