#!/usr/bin/env bash
set -euo pipefail

# Native AWS EC2 Ubuntu (24.04 / 26.04 LTS) Setup Script for Codz (No Docker)
# Usage: sudo bash deploy/ec2-ubuntu-setup.sh

APP_DIR="/opt/codz-compiler"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNNER_USER="codzrunner"

echo "=== [0/8] Ensuring 2G swapfile for 2GB EC2 builds & javac ==="
if [ -z "$(swapon --show)" ] && [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "=== [1/8] Installing Ubuntu packages (Python3, OpenJDK 21, Nginx, Node.js, bubblewrap) ==="
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y python3 python3-venv python3-pip openjdk-21-jdk nginx curl rsync openssl bubblewrap sqlite3 util-linux

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 24 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi

echo "=== [2/8] Creating dedicated unprivileged sandbox user (${RUNNER_USER}) ==="
if ! id -u "${RUNNER_USER}" >/dev/null 2>&1; then
  useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "${RUNNER_USER}"
fi
# Add www-data to codzrunner group so www-data can prepare 0750/2770 workspaces and clean _out without chmod 777
usermod -a -G "${RUNNER_USER}" www-data

cat > /etc/sudoers.d/codzrunner <<'EOF'
www-data ALL=(codzrunner) NOPASSWD: /usr/bin/bwrap
EOF
chmod 0440 /etc/sudoers.d/codzrunner

# Allow bubblewrap user namespaces under Ubuntu AppArmor if kernel restriction is active
if [ -d /etc/apparmor.d ]; then
  cat > /etc/apparmor.d/bwrap <<'EOF'
abi <abi/4.0>,
include <tunables/global>

profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
  include if exists <local/bwrap>
}
EOF
  systemctl reload apparmor || true
fi

echo "=== [3/8] Syncing code to ${APP_DIR} (preserving data/ and .env) ==="
mkdir -p "${APP_DIR}"
rsync -a --delete \
  --exclude '.git' \
  --exclude 'frontend/node_modules' \
  --exclude 'backend/.venv' \
  --exclude 'backend/.env' \
  --exclude 'backend/data' \
  "${REPO_DIR}/" "${APP_DIR}/"

echo "=== [4/8] Setting up Python virtual environment & secure environment ==="
cd "${APP_DIR}/backend"
python3 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -r requirements.txt
mkdir -p "${APP_DIR}/backend/data"

if [ ! -f "${APP_DIR}/backend/.env" ]; then
  cp "${APP_DIR}/deploy/environment.example" "${APP_DIR}/backend/.env"
  SECRET=$(openssl rand -hex 32)
  PUBLIC_IP=$(curl -s --max-time 4 https://api.ipify.org || curl -s --max-time 4 http://169.254.169.254/latest/meta-data/public-ipv4 || echo "localhost")
  sed -i "s|REPLACE_WITH_AT_LEAST_32_RANDOM_BYTES_FROM_OPENSSL_RAND_HEX_32|${SECRET}|g" "${APP_DIR}/backend/.env"
  sed -i "s|http://YOUR_EC2_PUBLIC_IP,https://YOUR_DOMAIN|http://${PUBLIC_IP},http://localhost|g" "${APP_DIR}/backend/.env"
  sed -i "s|FRONTEND_URL=https://YOUR_DOMAIN|FRONTEND_URL=http://${PUBLIC_IP}|g" "${APP_DIR}/backend/.env"
  sed -i "s|GOOGLE_REDIRECT_URI=https://YOUR_DOMAIN/api/auth/google/callback|GOOGLE_REDIRECT_URI=http://${PUBLIC_IP}/api/auth/google/callback|g" "${APP_DIR}/backend/.env"
  echo "Created initial ${APP_DIR}/backend/.env from template."
else
  echo "Preserving existing ${APP_DIR}/backend/.env (not overwriting)."
fi

echo "=== [4.5/8] Pre-deployment configuration validation ==="
cd "${APP_DIR}/backend"
.venv/bin/python - <<'PY'
import sys
from pathlib import Path
from dotenv import dotenv_values
from app.config import Settings

env_path = Path(".env")
vals = dotenv_values(env_path)

required_exact = {
    "APP_ENV": "production",
    "STORAGE_PROVIDER": "s3",
    "STRICT_SANDBOX": "true",
    "SANDBOX_MODE": "bwrap",
}
errors = []
for key, expected in required_exact.items():
    actual = (vals.get(key) or "").strip().lower()
    if actual != expected:
        errors.append(f"{key} must be '{expected}' in production .env (got '{vals.get(key, '')}')")

for non_empty_key in ("SECRET_KEY", "AWS_REGION", "S3_BUCKET"):
    if not (vals.get(non_empty_key) or "").strip():
        errors.append(f"{non_empty_key} must not be empty")

placeholder_markers = (
    "replace_with",
    "your_bucket",
    "your_private_codz",
    "your_ec2_public_ip",
    "your_domain",
    "yourdomain.com",
    "your_client_id",
    "your_client_secret",
    "dev-only",
    "changeme",
    "<your_",
)
for k, v in vals.items():
    if not v:
        continue
    low = v.strip().lower()
    for marker in placeholder_markers:
        if marker in low:
            errors.append(f"{k} contains placeholder/example value ('{marker}')")
            break

if not errors:
    try:
        cfg = Settings(_env_file=str(env_path))
        cfg.validate_production_security()
    except Exception as exc:
        errors.append(str(exc))

if errors:
    print("PRE-DEPLOYMENT VALIDATION FAILED for /opt/codz-compiler/backend/.env:", file=sys.stderr)
    for err in errors:
        print(f"  - {err}", file=sys.stderr)
    print("\nFix /opt/codz-compiler/backend/.env (preserving SECRET_KEY & existing data) and re-run deploy/ec2-ubuntu-setup.sh.", file=sys.stderr)
    sys.exit(1)

print("Pre-deployment .env validation PASSED (production, SECRET_KEY >= 32 chars, S3 configured, STRICT_SANDBOX=true, SANDBOX_MODE=bwrap).")
PY

echo "=== [5/8] Building React production bundle ==="
cd "${APP_DIR}/frontend"
NODE_OPTIONS="--max-old-space-size=1024" npm ci || NODE_OPTIONS="--max-old-space-size=1024" npm install
NODE_OPTIONS="--max-old-space-size=1024" npm run build

echo "=== [6/8] Hardening filesystem permissions ==="
chown -R www-data:www-data "${APP_DIR}"
chmod 750 "${APP_DIR}/backend"
chmod 700 "${APP_DIR}/backend/data"
chmod 600 "${APP_DIR}/backend/.env"
chmod 755 "${APP_DIR}/deploy/"*.sh

echo "=== [7/8] Verifying bubblewrap sandbox isolation ==="
su -s /bin/sh www-data -c "sudo -n -u ${RUNNER_USER} /usr/bin/bwrap --unshare-all --ro-bind /usr /usr --ro-bind /bin /bin --ro-bind /lib /lib --ro-bind-try /lib64 /lib64 --proc /proc --dev /dev /bin/true"
echo "Sandbox verification PASSED!"

echo "=== [8/8] Configuring systemd & Nginx ==="
cp "${APP_DIR}/deploy/codz-backend.service" /etc/systemd/system/codz-backend.service
systemctl daemon-reload
systemctl enable codz-backend
systemctl restart codz-backend

cp "${APP_DIR}/deploy/nginx.conf" /etc/nginx/sites-available/codz
ln -sf /etc/nginx/sites-available/codz /etc/nginx/sites-enabled/codz
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx
systemctl restart nginx

echo "Codz deployed cleanly on EC2! Check: sudo systemctl status codz-backend nginx"
