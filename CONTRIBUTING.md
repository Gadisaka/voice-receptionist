# Contributing

Thanks for helping. Bug reports, ideas, docs fixes and pull requests are all welcome.

## Reporting bugs

[Open an issue](https://github.com/gadisaka/voice-receptionist/issues/new) with:
- what the caller said, what Maya said back, and what you expected
- the tool call and its result from the Vapi call log, or the failed n8n execution. Remove phone numbers, emails, keys and tunnel URLs first.

For security problems, follow [SECURITY.md](SECURITY.md) instead.

## Development setup

```sh
git clone https://github.com/gadisaka/voice-receptionist.git && cd voice-receptionist
npm install
npm test
```

`npm test` runs the logic tests and needs no accounts. To test against a running n8n with real Google and HubSpot connections, fill in `.env` and run:

```sh
bash tests/run-tests.sh
bash tests/edge-cases.sh
```

## Guidelines

- **Logic goes in `n8n/lib/logic.mjs`, not in the workflow JSON.** `npm run n8n:build` copies it into every Code node. Edit `n8n/scripts/build-workflows.ts`, rebuild, and commit the generated workflows with your change. CI fails if they don't match.
- **Tool results are speech.** Keep them to one or two short sentences Maya can say out loud, and never return an HTTP error to Vapi mid-call.
- **One timezone.** Everything uses America/New_York. Don't introduce another.
- **Changes to who can see or change a booking** need a test in `tests/logic.test.mjs`.
- **Never commit `.env`, `.secrets/`, real credential ids or sheet ids.** Workflow JSON keeps placeholders.
