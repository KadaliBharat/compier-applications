# Codz — Online Java & Python Compiler IDE

A full-stack online compiler and coding practice platform built with **React 18 + TypeScript + Tailwind + Monaco Editor** and **FastAPI + SQLite + Amazon S3 + OpenJDK 21 + Python 3**, designed to run natively on a single **AWS EC2 Ubuntu (24.04 / 26.04 LTS)** instance without Docker or microservices.

### Architecture Overview (EC2 + Private S3)

- **EC2 Instance:** React static bundle (Nginx), FastAPI/Uvicorn, SQLite (`users`, `projects`, `file_nodes` metadata, `activity_logs`, `user_sessions`, `auth_tokens`), and ephemeral isolated `bwrap` compiler temp workspaces.
- **Private Amazon S3 Bucket:** Immutable cloud-neutral object keys (`users/{user_id}/projects/{project_id}/files/{node_id}`) storing actual source/uploaded file contents with SSE-S3 encryption, plus SQLite backups (`backups/codz_YYYYMMDD_HHMMSS.db.gz`).
- **Local Development / Tests:** `STORAGE_PROVIDER=local` stores objects cleanly on local disk behind the same `StorageBackend` interface without requiring AWS credentials.

---

## Key Features

- **Workspace & Persistence:** Cloud-saved projects, nested folders, multi-tab Monaco Editor, per-file debounced autosave with flush-on-switch/logout, manual save, retry on failure, ZIP import/export, and drag-and-drop folder uploads.
- **Guest Mode & Safe Import:** Try the IDE immediately in Guest Mode (`localStorage`) with a clear `Guest · Local Only` badge, and migrate guest workspaces into your cloud account with 1 click (`Import Guest`).
- **Secure Authentication:** Email + bcrypt password registration/login, `HttpOnly` `SameSite=Lax` session cookies, Double-Submit CSRF protection (`X-CSRF-Token`), email verification, forgot/reset password, change password, rate limiting, and optional Google OAuth 2.0.
- **User Profile Dashboard:** Profile overview with avatar/initials, real SQLite-computed programming statistics, My Projects management (search, filter, sort, rename, delete), Recent Activity log, active session management, and account deletion.
- **Java & Python Compiler + Sandbox:** Interactive WebSocket console (`Scanner` & `input()`), multi-file Java/Python support, and fail-closed Linux `bubblewrap` (`bwrap`) + `codzrunner` unprivileged execution isolation.

---

## 1. Local Development Setup

**Prerequisites:** Python 3.10+, Node.js 24 LTS, Java JDK 21 (`javac`, `java`).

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
**Runtime Prerequisites:** Node.js 24 LTS, Python 3, OpenJDK 21, Nginx, bubblewrap, SQLite 3, and an EC2 IAM Instance Role for your private S3 bucket.  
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

## 6. Amazon S3 Storage, Backups & Migration Portability

### A. Private S3 Bucket Setup
1. Create a private S3 bucket (for example in `ap-south-1`).
2. Keep **Block all public access** enabled (`ON`). Never add public bucket policies or ACLs.
3. Enable **Default encryption**: Server-side encryption with Amazon S3 managed keys (**SSE-S3 / AES256**) (or SSE-KMS).
4. Optional recommended hardening: enable **S3 Versioning** and a lifecycle rule to expire noncurrent object versions after 30–90 days.

### B. Least-Privilege EC2 IAM Role Policy (No Access Keys in `.env`)
Attach an **IAM Instance Profile** to your EC2 instance with permissions scoped strictly to your bucket (`YOUR_BUCKET_NAME`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "CodzBucketListPrefix",
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": "arn:aws:s3:::YOUR_BUCKET_NAME",
      "Condition": {
        "StringLike": {
          "s3:prefix": ["users/*", "backups/*"]
        }
      }
    },
    {
      "Sid": "CodzObjectReadWriteDelete",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": [
        "arn:aws:s3:::YOUR_BUCKET_NAME/users/*",
        "arn:aws:s3:::YOUR_BUCKET_NAME/backups/*"
      ]
    }
  ]
}
```

Set in `/opt/codz-compiler/backend/.env`:
```env
STORAGE_PROVIDER=s3
AWS_REGION=ap-south-1
S3_BUCKET=YOUR_BUCKET_NAME
S3_SSE_ALGORITHM=AES256
```

### C. Migrating Existing SQLite `FileNode.content` to S3
1. Back up and verify in dry-run mode first:
   ```bash
   cd /opt/codz-compiler/backend
   .venv/bin/python -m scripts.migrate_sqlite_files_to_storage --dry-run
   ```
2. Apply migration (automatically creates an online SQLite `.bak` copy first, verifies SHA-256 readback from S3 per file, and only clears legacy SQLite `content` after verification; safe to re-run):
   ```bash
   cd /opt/codz-compiler/backend
   sudo -u www-data .venv/bin/python -m scripts.migrate_sqlite_files_to_storage --apply
   ```

### D. Online Database Backup & S3 Restore
- **Create timestamped online SQLite backup locally + upload to `backups/` in S3:**
  ```bash
  cd /opt/codz-compiler/backend
  sudo -u www-data .venv/bin/python -m scripts.backup_db_to_s3 --backup-dir /var/backups/codz
  ```
- **List available backups in S3:**
  ```bash
  cd /opt/codz-compiler/backend
  sudo -u www-data .venv/bin/python -m scripts.restore_db_from_s3 --list
  ```
- **Restore a backup safely (stop service first, restore with integrity check, restart):**
  ```bash
  sudo systemctl stop codz-backend
  cd /opt/codz-compiler/backend
  sudo -u www-data .venv/bin/python -m scripts.restore_db_from_s3 --key backups/codz_YYYYMMDD_HHMMSS.db.gz --apply
  sudo chown www-data:www-data /opt/codz-compiler/backend/data/codz.db
  sudo chmod 600 /opt/codz-compiler/backend/data/codz.db
  sudo systemctl start codz-backend
  ```

### E. EC2-to-EC2 Migration Procedure
1. Attach an IAM Role with access to the same `S3_BUCKET` on the new EC2 instance.
2. Run a fresh database backup on the old EC2 (`scripts.backup_db_to_s3`).
3. Provision the new EC2 (`deploy/ec2-ubuntu-setup.sh`), configure `backend/.env` with the same `SECRET_KEY`, `AWS_REGION`, and `S3_BUCKET`, then restore the latest SQLite backup via `scripts.restore_db_from_s3 --latest --apply`.
4. All project files in S3 remain readable immediately because object keys are host-independent.

### F. AWS Region / Account Migration Procedure
Because SQLite stores cloud-neutral keys (`users/{user_id}/projects/{project_id}/files/{node_id}`) with **no AWS URLs or account IDs**:
1. Sync objects from the old bucket to the new region/account bucket:
   ```bash
   aws s3 sync s3://OLD_BUCKET s3://NEW_BUCKET --source-region OLD_REGION --region NEW_REGION
   ```
2. Update `S3_BUCKET` and `AWS_REGION` in `backend/.env` and restart `codz-backend`. Zero SQLite row rewrites are needed.

### G. Adding Azure Blob Storage Later (Multi-Cloud Portability)
The project API (`backend/app/projects.py`) only calls `StorageBackend` in `backend/app/storage/`:
1. Create `backend/app/storage/azure_blob.py` subclassing `StorageBackend` (using `azure-storage-blob` + `DefaultAzureCredential` / Managed Identity).
2. Add Azure settings (`AZURE_STORAGE_ACCOUNT_URL`, `AZURE_STORAGE_CONTAINER`) to `backend/app/config.py`.
3. Register `"azure"` in `backend/app/storage/factory.py`.
4. Copy objects (`rclone` / AzCopy) keeping identical `users/{user_id}/projects/{project_id}/files/{node_id}` keys and switch `STORAGE_PROVIDER=azure`.

---

## 7. Security Audit
See [SECURITY_AUDIT.md](./SECURITY_AUDIT.md) for the complete security review and sandbox isolation details.
