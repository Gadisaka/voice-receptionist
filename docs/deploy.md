# Run it on a server

On a laptop, Maya only answers while the laptop is awake and the Cloudflare tunnel is running, and the tunnel URL changes on every restart. This guide moves n8n to a small Linux server so the phone line stays up with a fixed address.

```mermaid
flowchart LR
  Vapi -->|"HTTPS /webhook/*"| Caddy
  subgraph Server
    Caddy -->|webhooks and /healthz only| n8n
  end
  Laptop -.->|"SSH tunnel, port 5678"| n8n
```

- **Caddy** gets a free HTTPS certificate and publishes only `/webhook/*` and `/healthz`. Every other path, including the n8n editor and its API, gets a 404.
- **n8n** listens on the server itself. You open the editor through an SSH tunnel at `http://localhost:5678`, the same address as before, so the Google sign-ins you set up keep working without changes.
- **Your data moves across.** The script copies n8n's workflows, credentials and history from the laptop, so you don't reconnect Google or HubSpot.

## What you need

- **A server** with Ubuntu 22.04/24.04 or Debian 12, 1 GB of RAM or more, and SSH access as root or a user with passwordless sudo. For example, a Hetzner CX22 (about €4/month) or a DigitalOcean basic droplet ($6/month).
- **A domain (optional).** Without one, the script uses a free address built from the server's IP, such as `n8n.203-0-113-5.sslip.io`. To use your own domain, add an `A` record pointing a name like `n8n.example.com` at the server's IP before you start.
- On the laptop: the project folder with a working `.env`, Docker running, and `npm install` done.

## Move it

From the project folder on the laptop:

```sh
npm run server:move -- root@203.0.113.5                 # free sslip.io address
npm run server:move -- root@203.0.113.5 n8n.example.com # or your own domain
```

The script:

1. Installs Docker, a firewall (SSH, 80 and 443 only), automatic security updates and 1 GB of swap on the server.
2. Stops n8n on the laptop and copies its data.
3. Uploads the data plus `deploy/docker-compose.yml`, `deploy/Caddyfile` and a small server `.env` that holds only the domain, timezone and n8n encryption key. Vapi, Google and HubSpot keys stay on the laptop.
4. Starts n8n and Caddy and sets up a nightly backup.
5. Waits until `https://<address>/healthz` answers.
6. Sets `N8N_PUBLIC_URL` and `N8N_SERVER` in your `.env`, saves the old file as `.env.before-server`, and runs `npm run vapi:sync`.

Then call the number. You can close `cloudflared`, and the laptop can sleep.

## Everyday use

| Command | What it does |
|---|---|
| `npm run server:editor` | Opens the n8n editor at `http://localhost:5678`. Ctrl+C closes it. Keep it open while you run `npm run n8n:push`. |
| `npm run server:logs` | Follows n8n and Caddy logs. |
| `npm run server:update` | Pulls the newest n8n and Caddy and restarts. |
| `npm run server:backup` | Takes a backup now. |
| `bash tests/run-tests.sh` | Runs the live checks against the server's public address. |

Local n8n stays stopped, because the editor tunnel uses port 5678 on the laptop. If you start local n8n again, stop it before running `npm run server:editor`.

## Backups

Every night at 08:30 UTC (03:30 or 04:30 in New York), `/opt/voice-receptionist/backup.sh` pauses n8n for a few seconds and writes `/opt/voice-receptionist/backups/n8n-YYYY-MM-DD.tgz`. It keeps 14 days. To copy the latest one to the laptop:

```sh
scp 'root@203.0.113.5:/opt/voice-receptionist/backups/n8n-*.tgz' .
```

## Going back to the laptop

```sh
cp .env.before-server .env
docker compose up -d
cloudflared tunnel --url http://localhost:5678   # then update N8N_PUBLIC_URL as before
npm run vapi:sync
```

The laptop still has its data from before the move. Anything that changed on the server since then is only in the server's backups.

## Troubleshooting

- **`/healthz` never answers.** Check `npm run server:logs`. Caddy can only get a certificate if ports 80 and 443 are reachable, so check the hosting provider's own firewall too. With your own domain, the `A` record must already point at the server.
- **"The server already has n8n data, so it was kept."** Running the move again doesn't overwrite the server. To replace the server's data with the laptop's, run `FORCE=1 npm run server:move -- root@...`.
- **sudo asks for a password.** Use root, or give your user passwordless sudo.
- **Google asks you to sign in again later.** Open the editor with `npm run server:editor` and reconnect from there; the callback still goes to `localhost:5678`.
