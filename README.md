# Codz — Online Java & Python Compiler IDE

A full-stack online compiler and coding practice IDE (inspired by **Programiz Online Compiler** and **OnlineGDB**) supporting **Java** and **Python 3**, hierarchical **files & folders**, **interactive stdin/stdout console** over WebSockets, and **flexible accounts**:

1. **Use Now (Guest Mode — No Login Needed):** Open the app and immediately write, organize files/folders, and run Java or Python code (saved locally in `localStorage`).
2. **Quick Account (Without Gmail or Password):** Pick a Name & Username to save workspaces in the server database without entering an email or password.
3. **Email (Gmail) & Password Account:** Full account registration & login with `bcrypt` password hashing and JWT tokens.
4. **Continue with Google (OAuth 2.0):** Optional one-click Gmail login (enabled when `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` are set in `backend/.env`).

---

## Architecture (For Learning)

```text
codz-compiler/
├── backend/                  # FastAPI + SQLite + WebSocket Code Runner
│   ├── app/
│   │   ├── main.py           # FastAPI app, CORS, static SPA fallback
│   │   ├── config.py         # Environment config (.env)
│   │   ├── database.py       # SQLAlchemy + SQLite engine
│   │   ├── models.py         # User, Project, FileNode tables
│   │   ├── schemas.py        # Pydantic request/response schemas
│   │   ├── auth.py           # Email/Password, Quick Username, & Google OAuth
│   │   ├── projects.py       # Projects, nested folders/files CRUD, ZIP export
│   │   ├── templates.py      # Starter Java & Python projects
│   │   └── runner.py         # WebSocket (/ws/run) & REST (/api/run) sandbox
│   ├── requirements.txt
│   └── .env.example
├── frontend/                 # React + TypeScript + Tailwind + Monaco Editor
│   └── src/
│       ├── App.tsx           # 3-pane IDE layout, tabs, WebSocket execution
│       ├── api.ts            # REST + WebSocket client
│       └── components/
│           ├── AuthModal.tsx     # Email, Quick Account, Google & Guest UI
│           ├── FileTree.tsx      # Folders, files, rename, delete, upload, ZIP
│           └── ConsolePanel.tsx  # Live console + interactive stdin + notes
├── deploy/
│   ├── azure-ubuntu-setup.sh # One-command Ubuntu Azure VM setup script
│   ├── nginx.conf            # Reverse proxy for /api, /ws, and React build
│   └── codz-backend.service  # systemd service for uvicorn
├── Dockerfile
└── docker-compose.yml
```

### How Code Execution Works
- When you click **Run** (`Ctrl+Enter`), the browser opens a WebSocket to `/ws/run` and sends all files in the current workspace.
- The backend writes your files into an isolated temporary folder (`tempfile.mkdtemp`), protecting against path traversal.
- **Java:** Runs `javac -encoding UTF-8 -d _out ...` across all `.java` files in your folders, detects the `main(String[] args)` class (including `package` declarations), and runs `java -Xmx256m -cp _out <MainClass>`.
- **Python:** Runs `python3 -u <entry_file>` with `PYTHONPATH` set to the workspace root so imports across folders work seamlessly, and `-u` unbuffers `stdout` so `input()` prompts appear immediately before you type.
- **Interactive Input:** Anything you type in the Console input bar is streamed immediately to the running process's `stdin` over the WebSocket.
- **Resource Limits (Ubuntu Linux):** Enforces wall-clock timeout (15s), CPU time, file size limit, memory limit, output truncation (256 KB), and process-group cleanup (`SIGKILL`).

---

## 1. Run Locally (Windows / macOS / Linux)

**Prerequisites:** Python 3.10+, Node.js 18+, Java JDK 17+ (`javac` and `java` on `PATH`).

### Backend
```bash
cd backend
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# Linux / macOS:
# source .venv/bin/activate

pip install -r requirements.txt
copy .env.example .env   # Linux/macOS: cp .env.example .env
uvicorn app.main:app --reload --port 8000
```

### Frontend (in a second terminal)
```bash
cd frontend
npm install
npm run dev
```
Open **http://localhost:5173** in your browser.

---

## 2. Push to GitHub

From the `codz-compiler` root directory:

```bash
git init
git add .
git commit -m "Initial commit: Codz Java & Python online compiler IDE"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/codz-compiler.git
git push -u origin main
```

---

## 3. Deploy on an Azure Ubuntu VM

### Step A: Create the Ubuntu VM in Azure Portal
1. Go to **Azure Portal → Virtual Machines → Create → Azure Virtual Machine**.
2. Choose **Ubuntu Server 22.04 LTS** or **24.04 LTS** (Size: `Standard_B1ms` or `Standard_B2s` recommended — 2 GB+ RAM works best when compiling Java).
3. Under **Networking / Inbound port rules**, allow:
   - **SSH (22)**
   - **HTTP (80)**
   - **HTTPS (443)** (optional, if you add a domain + SSL)

### Step B: SSH into the VM & Deploy (Option 1 — Native Ubuntu + Nginx)
```bash
ssh azureuser@YOUR_AZURE_VM_PUBLIC_IP

# Clone your GitHub repo
git clone https://github.com/YOUR_USERNAME/codz-compiler.git
cd codz-compiler

# Run the automated setup script
sudo bash deploy/azure-ubuntu-setup.sh
```
That's it! Visit `http://YOUR_AZURE_VM_PUBLIC_IP` in your browser.

### Option 2 — Deploy with Docker Compose on the Ubuntu VM
```bash
ssh azureuser@YOUR_AZURE_VM_PUBLIC_IP
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 git
sudo usermod -aG docker $USER
# (Re-login or run `newgrp docker`)

git clone https://github.com/YOUR_USERNAME/codz-compiler.git
cd codz-compiler
cp backend/.env.example backend/.env
# Edit backend/.env to set a strong SECRET_KEY and your VM IP
docker compose up -d --build
```

---

## 4. (Optional) Enable "Continue with Google" (Gmail Sign-In)

1. Go to [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials).
2. Create an **OAuth 2.0 Client ID** (Web application).
3. Add **Authorized redirect URI**:
   - Local: `http://localhost:8000/api/auth/google/callback`
   - Azure VM: `http://YOUR_AZURE_VM_IP/api/auth/google/callback` (or `https://yourdomain.com/api/auth/google/callback`)
4. Edit `/opt/codz-compiler/backend/.env` on your VM and set:
   ```env
   GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=your-client-secret
   GOOGLE_REDIRECT_URI=http://YOUR_AZURE_VM_IP/api/auth/google/callback
   FRONTEND_URL=http://YOUR_AZURE_VM_IP
   ```
5. Restart the backend:
   ```bash
   sudo systemctl restart codz-backend
   ```

## 5. (Optional) Add Free HTTPS with Let's Encrypt
If you point a domain name (e.g. `codz.yourdomain.com`) to your Azure VM IP:
```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d codz.yourdomain.com
```
