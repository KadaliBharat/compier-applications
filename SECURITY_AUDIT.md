# Codz Security Audit Report

## 1. Repository Issues Found & Remediated

| # | Area | Original Vulnerability / Bug | Fix Implemented |
|---|------|------------------------------|-----------------|
| 1 | **Authentication Storage** | JWT stored in browser `localStorage` (vulnerable to XSS exfiltration) | Switched to `HttpOnly`, `SameSite=Lax` session cookie (`codz_session`) + `UserSession` DB tracking |
| 2 | **CSRF Protection** | Cookie-less Bearer auth had no CSRF protection when moving to cookies | Double-submit CSRF cookie (`codz_csrf`) verified against `X-CSRF-Token` header on all mutations |
| 3 | **Passwordless Login** | `quick-login` allowed signing into a username without any password | Removed passwordless account login; all persistent accounts require bcrypt-hashed passwords or Google OAuth |
| 4 | **OAuth Token Exposure** | Google OAuth callback redirected to `/?token=<jwt>` in URL query string | Callback now sets `HttpOnly` session cookie directly on the redirect response + binds `state` nonce to `HttpOnly` cookie |
| 5 | **Weak JWT Secret** | Hardcoded dev secret could accidentally run in production | `Settings.validate_production_security()` fails fast on startup if `APP_ENV=production` with weak/default `SECRET_KEY` |
| 6 | **Account Enumeration & Recovery** | No email verification, forgot-password, or session revocation | Added single-use SHA-256 hashed `AuthToken`s, generic anti-enumeration responses, session revocation on password reset/change |
| 7 | **Unauthenticated Execution** | `/ws/run` and `/api/run` allowed anonymous execution | Added `require_auth_for_execution=True` enforcing WebSocket & REST session verification + per-user rate limiting |
| 8 | **Compiler Process Isolation** | User code ran as the `www-data` service user and could read `.env` & `codz.db` | Implemented fail-closed Linux `bubblewrap` (`bwrap`) sandbox (`--unshare-all`, `--ro-bind` system dirs, `--bind` job dir only, `--clearenv`, `prlimit`) under unprivileged `codzrunner` user (`STRICT_SANDBOX=true`) |
| 9 | **Persistence & Autosave Bugs** | Single debounce timer cancelled saves when switching files/projects or logging out | Replaced with per-file `pendingSavesRef` queue, `flushPendingSaves()` before project switch/logout, `beforeunload` guard, SQLite WAL + `PRAGMA foreign_keys=ON` + `busy_timeout=5000` |
| 10 | **Folder Rename Collisions** | Folder rename didn't pre-check descendant path collisions | Added pre-flight descendant path conflict validation and atomic DB transaction rollback |

---

## 2. Sandbox Isolation Architecture (No Docker)

On Ubuntu EC2 (`STRICT_SANDBOX=true`, `SANDBOX_MODE=bwrap`):
1. Application runs as `www-data`, owning `/opt/codz-compiler/backend/.env` (`chmod 600`) and `/opt/codz-compiler/backend/data/codz.db` (`chmod 700` dir).
2. Submitted Java/Python code is executed via `sudo -n -u codzrunner /usr/bin/bwrap ...`:
   - **PID/Net/IPC/UTS/User Namespaces (`--unshare-all`)**: No internet/network access, cannot inspect host processes.
   - **Minimal Read-Only Mounts**: Only `/usr`, `/bin`, `/lib`, `/lib64`, `/etc/alternatives`, `/etc/java-21-openjdk` are readable; `/opt/codz-compiler` does not exist inside the sandbox.
   - **Scoped Workspace**: Only the temporary job directory is mounted at `/workspace` and cleaned up in `finally`.
   - **Fail-Closed**: If `bwrap` or `codzrunner` cannot be invoked when `STRICT_SANDBOX=true`, execution is rejected with `SandboxUnavailableError` instead of falling back to unsandboxed execution.
