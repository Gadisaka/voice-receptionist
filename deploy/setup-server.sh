#!/usr/bin/env bash
# Prepares a fresh Ubuntu or Debian server: Docker, a firewall, automatic
# security updates and a little swap. Safe to run more than once.
# Usually run for you by deploy/move-to-server.sh.
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run as root (or with sudo)." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q ca-certificates curl ufw unattended-upgrades cron

if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker"
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

# Firewall: SSH and the web only. n8n itself listens on 127.0.0.1.
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw allow 443/udp >/dev/null
ufw --force enable >/dev/null

# Security updates without logging in.
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null

# n8n is happier with some swap on a 1 GB server.
if ! swapon --show | grep -q .; then
  echo "Adding 1 GB of swap"
  fallocate -l 1G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

mkdir -p /opt/voice-receptionist/backups
echo "Server ready: $(docker --version)"
