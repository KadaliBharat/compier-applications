#!/usr/bin/env bash
set -euo pipefail

# One-command setup script for Ubuntu 22.04 / 24.04 LTS on an Azure VM
# Usage: sudo bash deploy/azure-ubuntu-setup.sh

APP_DIR="/opt/codz-compiler"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "=== [0/6] Ensuring swap space for low-RAM Azure VMs ==="
if [ -z "$(swapon --show)" ] && [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "=== [1/6] Installing Ubuntu packages (Python3, OpenJDK 21, Nginx, Node.js) ==="
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y python3 python3-venv python3-pip openjdk-21-jdk nginx curl rsync openssl

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 18 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi

echo "=== [2/6] Syncing code to ${APP_DIR} ==="
mkdir -p "${APP_DIR}"
rsync -a --delete \
  --exclude '.git' \
  --exclude 'frontend/node_modules' \
  --exclude 'backend/.venv' \
  --exclude 'backend/.env' \
  --exclude 'backend/data' \
  "${REPO_DIR}/" "${APP_DIR}/"

echo "=== [3/6] Setting up Python backend & SQLite database ==="
cd "${APP_DIR}/backend"
python3 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -r requirements.txt
mkdir -p "${APP_DIR}/backend/data"

if [ ! -f "${APP_DIR}/backend/.env" ]; then
  cp "${APP_DIR}/backend/.env.example" "${APP_DIR}/backend/.env"
  SECRET=$(openssl rand -hex 32)
  PUBLIC_IP=$(curl -s --max-time 4 https://api.ipify.org || curl -s --max-time 4 http://ifconfig.me || echo "localhost")
  sed -i "s|change-this-to-a-long-random-secret-key-in-production|${SECRET}|g" "${APP_DIR}/backend/.env"
  sed -i "s|http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000|http://${PUBLIC_IP},http://localhost|g" "${APP_DIR}/backend/.env"
  sed -i "s|FRONTEND_URL=http://localhost:5173|FRONTEND_URL=http://${PUBLIC_IP}|g" "${APP_DIR}/backend/.env"
  sed -i "s|GOOGLE_REDIRECT_URI=http://localhost:8000/api/auth/google/callback|GOOGLE_REDIRECT_URI=http://${PUBLIC_IP}/api/auth/google/callback|g" "${APP_DIR}/backend/.env"
fi

echo "=== [4/6] Building React frontend ==="
cd "${APP_DIR}/frontend"
NODE_OPTIONS="--max-old-space-size=1024" npm ci || NODE_OPTIONS="--max-old-space-size=1024" npm install
NODE_OPTIONS="--max-old-space-size=1024" npm run build

echo "=== [5/6] Configuring systemd service & permissions ==="
chown -R www-data:www-data "${APP_DIR}"
cp "${APP_DIR}/deploy/codz-backend.service" /etc/systemd/system/codz-backend.service
systemctl daemon-reload
systemctl enable codz-backend
systemctl restart codz-backend

echo "=== [6/6] Configuring Nginx reverse proxy ==="
cp "${APP_DIR}/deploy/nginx.conf" /etc/nginx/sites-available/codz
ln -sf /etc/nginx/sites-available/codz /etc/nginx/sites-enabled/codz
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx
systemctl restart nginx

echo ""
echo "=========================================================="
echo "Codz Compiler deployed successfully!"
echo "Open in browser: http://$(curl -s --max-time 3 http://ifconfig.me || echo 'YOUR_AZURE_VM_IP')"
echo "Check backend logs: sudo journalctl -u codz-backend -f"
echo "=========================================================="
