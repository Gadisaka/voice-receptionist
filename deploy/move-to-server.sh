#!/usr/bin/env bash
# Moves the running n8n from this laptop to a server, with its workflows,
# credentials and history, then points Vapi at the server.
#
#   deploy/move-to-server.sh root@203.0.113.5                 # free sslip.io address
#   deploy/move-to-server.sh root@203.0.113.5 n8n.example.com # your own domain
#
# Run it from the project folder on the laptop. The server needs Ubuntu or
# Debian and SSH access as root or a sudo user. Safe to run again: data
# already on the server is kept unless you set FORCE=1.
set -euo pipefail
cd "$(dirname "$0")/.."

host="${1:-}"
domain="${2:-}"
if [ -z "$host" ]; then
  sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
fi
if [ ! -f .env ]; then
  echo "No .env in $(pwd). Run this from the project folder." >&2
  exit 1
fi
# Reads one value from .env without running it as shell code.
env_value() {
  local line
  line="$(grep -E "^$1=" .env | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%$'\r'}"
  case "$line" in
    \"*|\'*) ;;
    *) line="${line%%[[:space:]]#*}" ;;
  esac
  line="${line%"${line##*[![:space:]]}"}"
  line="${line#"${line%%[![:space:]]*}"}"
  case "$line" in
    \"*\") line="${line:1:${#line}-2}" ;;
    \'*\') line="${line:1:${#line}-2}" ;;
  esac
  printf '%s' "$line"
}
N8N_ENCRYPTION_KEY="$(env_value N8N_ENCRYPTION_KEY)"
GENERIC_TIMEZONE="$(env_value GENERIC_TIMEZONE)"
N8N_VERSION="$(env_value N8N_VERSION)"
if [ -z "$N8N_ENCRYPTION_KEY" ]; then
  echo "N8N_ENCRYPTION_KEY is missing from .env." >&2
  exit 1
fi

local_volume="${LOCAL_VOLUME:-voice-receptionist_n8n_data}"
if ! docker volume inspect "$local_volume" >/dev/null 2>&1; then
  echo "Can't find the Docker volume $local_volume on this laptop." >&2
  echo "List them with: docker volume ls   then rerun with LOCAL_VOLUME=<name>" >&2
  exit 1
fi

remote() { ssh -o ServerAliveInterval=30 "$host" "$@"; }

echo "==> 1/6 Preparing the server"
if [ "$(remote id -u)" = "0" ]; then sudo=""; else sudo="sudo"; fi
remote "$sudo bash -s" < deploy/setup-server.sh

if [ -z "$domain" ]; then
  ip="$(remote "curl -4 -fsS https://api.ipify.org")"
  domain="n8n.${ip//./-}.sslip.io"
fi
echo "    Public address: https://$domain"

echo "==> 2/6 Copying n8n data from this laptop (local n8n stops)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
docker compose stop n8n
docker run --rm -v "$local_volume":/data:ro -v "$tmp":/backup alpine \
  tar czf /backup/n8n-data.tgz -C /data .
cat > "$tmp/server.env" <<EOF
N8N_DOMAIN=$domain
N8N_ENCRYPTION_KEY='$N8N_ENCRYPTION_KEY'
GENERIC_TIMEZONE=${GENERIC_TIMEZONE:-America/New_York}
N8N_VERSION=${N8N_VERSION:-latest}
EOF

echo "==> 3/6 Uploading"
remote "rm -rf /tmp/vr-upload && mkdir -p /tmp/vr-upload"
scp -q deploy/docker-compose.yml deploy/Caddyfile deploy/backup.sh "$tmp/n8n-data.tgz" "$host:/tmp/vr-upload/"
scp -q "$tmp/server.env" "$host:/tmp/vr-upload/server.env"

echo "==> 4/6 Starting n8n and Caddy on the server"
remote "$sudo bash -s" <<EOF
set -euo pipefail
cd /opt/voice-receptionist
install -m 644 /tmp/vr-upload/docker-compose.yml /tmp/vr-upload/Caddyfile .
install -m 755 /tmp/vr-upload/backup.sh .
install -m 600 /tmp/vr-upload/server.env .env
docker volume create voice-receptionist_n8n_data >/dev/null
if docker run --rm -v voice-receptionist_n8n_data:/data alpine test -e /data/database.sqlite && [ "${FORCE:-0}" != "1" ]; then
  echo "    The server already has n8n data, so it was kept. FORCE=1 replaces it with the laptop's."
else
  docker compose stop n8n >/dev/null 2>&1 || true
  docker run --rm -v voice-receptionist_n8n_data:/data -v /tmp/vr-upload:/up:ro alpine \
    sh -c 'find /data -mindepth 1 -delete && tar xzf /up/n8n-data.tgz -C /data && chown -R 1000:1000 /data'
  echo "    n8n data restored"
fi
docker compose pull -q
docker compose up -d
echo '30 8 * * * root /opt/voice-receptionist/backup.sh >> /opt/voice-receptionist/backups/backup.log 2>&1' > /etc/cron.d/voice-receptionist-backup
rm -rf /tmp/vr-upload
EOF

echo "==> 5/6 Waiting for https://$domain/healthz (the first certificate can take a minute)"
ok=""
for _ in $(seq 1 40); do
  if curl -fsS -m 5 "https://$domain/healthz" >/dev/null 2>&1; then ok=1; break; fi
  sleep 3
done
if [ -z "$ok" ]; then
  echo "The server isn't answering on https://$domain yet. Check with:" >&2
  echo "  ssh $host 'cd /opt/voice-receptionist && $sudo docker compose logs --tail 50'" >&2
  echo "Your laptop .env is unchanged. Restart local n8n with: docker compose up -d" >&2
  exit 1
fi

echo "==> 6/6 Pointing Vapi at the server"
cp .env .env.before-server
awk -v url="https://$domain" -v server="$host" '
  /^N8N_PUBLIC_URL=/ { print "N8N_PUBLIC_URL=" url; seen_url = 1; next }
  /^N8N_SERVER=/ { print "N8N_SERVER=" server; seen_server = 1; next }
  { print }
  END {
    if (!seen_url) print "N8N_PUBLIC_URL=" url
    if (!seen_server) print "N8N_SERVER=" server
  }' .env.before-server > .env
npm run vapi:sync

cat <<EOF

Done. Maya now answers through https://$domain, even when this laptop is off.

  Open the n8n editor:   npm run server:editor   then http://localhost:5678
  Server logs:           npm run server:logs
  Old settings:          .env.before-server

Local n8n stays stopped so port 5678 is free for the editor tunnel.
You can close the cloudflared tunnel now.
EOF
