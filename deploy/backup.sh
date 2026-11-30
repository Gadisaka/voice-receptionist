#!/usr/bin/env bash
# Nightly backup of n8n's data (workflows, credentials, call history).
# Pauses n8n for a few seconds so the database is copied in a consistent state.
# Installed as a nightly job by deploy/move-to-server.sh. Keeps 14 days.
set -euo pipefail

dir=/opt/voice-receptionist
cd "$dir"
mkdir -p backups

docker compose stop n8n >/dev/null
trap 'docker compose start n8n >/dev/null' EXIT
docker run --rm \
  -v voice-receptionist_n8n_data:/data:ro \
  -v "$dir/backups":/backup \
  alpine tar czf "/backup/n8n-$(date +%F).tgz" -C /data .

find backups -name 'n8n-*.tgz' -mtime +14 -delete
echo "Backup written: backups/n8n-$(date +%F).tgz"
