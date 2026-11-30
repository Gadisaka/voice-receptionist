#!/usr/bin/env bash
# shellcheck disable=SC2029  # $compose and $sudo are meant to expand here
# Everyday commands for the server, run from the laptop.
#   deploy/server.sh editor   open the n8n editor at http://localhost:5678 (Ctrl+C to close)
#   deploy/server.sh logs     follow n8n and Caddy logs
#   deploy/server.sh update   pull the newest n8n and Caddy images and restart
#   deploy/server.sh backup   take a backup now (nightly backups run on their own)
# Uses N8N_SERVER from .env, which deploy/move-to-server.sh sets.
set -euo pipefail
cd "$(dirname "$0")/.."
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
host="$(env_value N8N_SERVER)"
if [ -z "$host" ]; then
  echo "N8N_SERVER is missing from .env. Run deploy/move-to-server.sh first." >&2
  exit 1
fi
N8N_PUBLIC_URL="$(env_value N8N_PUBLIC_URL)"
if [ "$(ssh "$host" id -u)" = "0" ]; then sudo=""; else sudo="sudo"; fi
compose="cd /opt/voice-receptionist && $sudo docker compose"

case "${1:-}" in
  editor)
    if lsof -nP -iTCP:5678 -sTCP:LISTEN >/dev/null 2>&1; then
      echo "Something on this laptop already uses port 5678 (local n8n?). Stop it with: docker compose stop n8n" >&2
      exit 1
    fi
    echo "n8n editor: http://localhost:5678   (Ctrl+C to close)"
    ssh -N -L 5678:localhost:5678 "$host"
    ;;
  logs)
    ssh -t "$host" "$compose logs -f --tail 100"
    ;;
  update)
    ssh "$host" "$compose pull -q && $compose up -d && $sudo docker image prune -f >/dev/null"
    echo "Updated. Check: curl -fsS ${N8N_PUBLIC_URL%/}/healthz"
    ;;
  backup)
    ssh "$host" "$sudo /opt/voice-receptionist/backup.sh"
    ;;
  *)
    sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
