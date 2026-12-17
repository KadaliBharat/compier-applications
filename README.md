# Codz — Online Java & Python Compiler IDE

A full-stack online compiler and coding practice platform built with **React 18 + TypeScript + Tailwind + Monaco Editor** and **FastAPI + SQLite + OpenJDK 21 + Python 3**, designed to run natively on a single **AWS EC2 Ubuntu (24.04 / 26.04 LTS)** instance without Docker or microservices.

---

## Key Features

- **Workspace & Persistence:** Cloud-saved projects, nested folders, multi-tab Monaco Editor, per-file debounced autosave with flush-on-switch/logout, manual save, retry on failure, ZIP import/export, and drag-and-drop folder uploads.
- **Guest Mode & Safe Import:** Try the IDE immediately in Guest Mode (`localStorage`) with a clear `Guest · Local Only` badge, and migrate guest workspaces into your cloud account with 1 click (`Import Guest`).
- **Secure Authentication:** Email + bcrypt password registration/login, `HttpOnly` `SameSite=Lax` session cookies, Double-Submit CSRF protection (`X-CSRF-Token`), email verification, forgot/reset password, change password, rate limiting, and optional Google OAuth 2.0.
- **User Profile Dashboard:** Profile overview with avatar/initials, real SQLite-computed programming statistics, My Projects management (search, filter, sort, rename, delete), Recent Activity log, active session management, and account deletion.
- **Java & Python Compiler + Sandbox:** Interactive WebSocket console (`Scanner` & `input()`), multi-file Java/Python support, and fail-closed Linux `bubblewrap` (`bwrap`) + `codzrunner` unprivileged execution isolation.

---

## 1. Local Development Setup

**Prerequisites:** Python 3.10+, Node.js 18+, Java JDK 21 (`javac`, `java`).

```bash
# Backend
cd backend
python -m venv .venv
# Windows: .\.venv\Scripts\Activate.ps1
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --reload --port 8000

# Frontend (second terminal)
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**.

---

## 2. Running Automated Tests

```bash
cd backend
python test_e2e.py
```

Frontend typecheck & production build:
```bash
cd frontend
npm run build
```

---

## 3. AWS EC2 Deployment (Native Ubuntu 26.04 LTS — No Docker)

**Target EC2 Instance:** Ubuntu 26.04 LTS (or 24.04 LTS), 2 vCPU, ~2 GB RAM, ~15 GB disk.  
Open AWS Security Group inbound ports: **22 (SSH)**, **80 (HTTP)**, **443 (HTTPS)**.

```bash
ssh ubuntu@YOUR_EC2_PUBLIC_IP
git clone https://github.com/KadaliBharat/compier-applications.git ~/codz-compiler
cd ~/codz-compiler
sudo bash deploy/ec2-ubuntu-setup.sh
```

> **Note on low-RAM builds:** `deploy/ec2-ubuntu-setup.sh` automatically creates a 2 GB `/swapfile` and sets `NODE_OPTIONS="--max-old-space-size=1024"` before running `npm run build`. Alternatively, you may build `frontend/dist` locally and upload it.

### Enable HTTPS (Let's Encrypt)
1. Point your domain's DNS `A` record to `YOUR_EC2_PUBLIC_IP`.
2. Update `server_name yourdomain.com;` in `/etc/nginx/sites-available/codz`, then run:
   ```bash
   sudo apt-get install -y certbot python3-certbot-nginx
   sudo certbot --nginx -d yourdomain.com
   ```
3. In `/opt/codz-compiler/backend/.env`, set `COOKIE_SECURE=true`, `FRONTEND_URL=https://yourdomain.com`, and restart:
   ```bash
   sudo systemctl restart codz-backend
   ```

---

## 4. Database Backup, Restore & Rollback

### Online-Safe Backup (runs safely while the site is live)
```bash
sudo bash /opt/codz-compiler/deploy/backup-db.sh
# Creates /var/backups/codz/codz_YYYYMMDD_HHMMSS.db.gz
```

### Restore Database
```bash
sudo bash /opt/codz-compiler/deploy/restore-db.sh /var/backups/codz/codz_YYYYMMDD_HHMMSS.db.gz
```

### Rollback Code
```bash
cd ~/codz-compiler
git log --oneline -n 5
git checkout <previous-commit-hash>
sudo bash deploy/ec2-ubuntu-setup.sh
```

---

## 5. Migrating Safely from an Existing Flask / CodeSpace EC2 App

**Never overwrite or stop your running Flask app or its SQLite DB before verifying the migration in a copy.**

1. **Snapshot existing data first (read-only):**
   ```bash
   mkdir -p ~/migration_stage
   sqlite3 /path/to/existing_flask.db ".backup ~/migration_stage/flask_copy.db"
   ```
2. **Inspect schema & existing rows:**
   ```bash
   sqlite3 ~/migration_stage/flask_copy.db ".tables"
   sqlite3 ~/migration_stage/flask_copy.db ".schema"
   ```
3. **Run Codz side-by-side on a staging port (`8001`):**
   - Point a staging `.env` `DATABASE_URL=sqlite:///.../codz_staging.db`.
   - Write/run a read-only Python migration script that reads users/projects/files from `~/migration_stage/flask_copy.db` and inserts them into `codz_staging.db` (reusing existing `bcrypt` hashes or prompting reset if legacy hash format differs, preserving all user emails, project names, and file contents).
4. **Verify all migrated users, projects, and files** in the staging Codz dashboard (`My Projects`, `Overview`).
5. **Cutover:** Backup the production Flask DB again, run the verified migration into `/opt/codz-compiler/backend/data/codz.db`, and switch Nginx upstream from Flask's port to `127.0.0.1:8000` only after explicit approval.

---

## 6. Security Audit
See [SECURITY_AUDIT.md](./SECURITY_AUDIT.md) for the complete security review and sandbox isolation details.
