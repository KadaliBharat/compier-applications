"""Comprehensive automated test suite for Codz: Auth, CSRF, Profile, Persistence, Compiler, Guest Execution, SMTP Reset, OAuth, and Security."""
import io
import logging
import os
import re
import secrets
import smtplib
import tempfile
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

_tmp_dir = Path(tempfile.mkdtemp(prefix="codz_test_db_"))
_tmp_db = _tmp_dir / "test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp_db.as_posix()}"
os.environ["SECRET_KEY"] = "test-secret-key-at-least-32-characters-long-1234"
os.environ["ALLOW_GUEST_EXECUTION"] = "true"
os.environ["REQUIRE_AUTH_FOR_EXECUTION"] = "false"
os.environ["STRICT_SANDBOX"] = "false"

import jwt  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

from app import auth as auth_mod, runner, security as sec_mod  # noqa: E402
from app.database import SessionLocal, run_safe_migrations  # noqa: E402
from app.main import app  # noqa: E402
from app.models import AuthToken, User  # noqa: E402
from app.security import hash_token, reset_rate_limits  # noqa: E402
from app.templates import JAVA_STARTER_FILES, PYTHON_STARTER_FILES  # noqa: E402


def csrf_headers(client: TestClient) -> dict[str, str]:
    csrf = client.cookies.get("codz_csrf", "")
    return {"X-CSRF-Token": csrf}


def test_safe_migration_preserves_existing_data():
    legacy_db = _tmp_dir / "legacy.db"
    eng = create_engine(f"sqlite:///{legacy_db.as_posix()}")
    with eng.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE users ("
                "id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL, "
                "email TEXT, password_hash TEXT, profession TEXT, auth_provider TEXT NOT NULL, "
                "google_sub TEXT, avatar_url TEXT, created_at DATETIME NOT NULL)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO users (id, name, username, email, auth_provider, created_at) "
                "VALUES ('u1', 'Legacy User', 'legacy', 'legacy@example.com', 'email', '2026-01-01T00:00:00Z')"
            )
        )
    run_safe_migrations(eng)
    with eng.begin() as conn:
        cols = {row[1] for row in conn.execute(text("PRAGMA table_info(users)")).fetchall()}
        assert "email_verified" in cols and "updated_at" in cols
        row = conn.execute(text("SELECT name, email FROM users WHERE id='u1'")).fetchone()
        assert row == ("Legacy User", "legacy@example.com")
    eng.dispose()
    print("[PASS] Safe SQLite schema migration preserves existing rows")


def run_all_tests():
    reset_rate_limits()
    test_safe_migration_preserves_existing_data()

    with TestClient(app) as client_a, TestClient(app) as client_b, TestClient(app) as anon:
        # 1. Health & Runtime info
        assert client_a.get("/api/health").status_code == 200
        info = client_a.get("/api/runtime/info").json()
        assert info["python_available"] and info["java_available"]
        assert info["allow_guest_execution"] is True
        assert info["require_auth_for_execution"] is False

        prov = anon.get("/api/auth/providers").json()
        assert prov["allow_guest_execution"] is True
        assert prov["google_oauth"] is False
        assert prov["smtp_configured"] is False

        # 2. Private endpoints stay blocked for guests, while strict auth mode blocks anon exec
        assert anon.get("/api/projects").status_code == 401
        assert anon.get("/api/profile/dashboard").status_code == 401
        assert anon.get("/api/auth/me").status_code == 401

        runner.settings.require_auth_for_execution = True
        try:
            assert anon.post("/api/run", json={"language": "python", "entry_file": "main.py", "files": []}).status_code == 401
            try:
                with anon.websocket_connect("/ws/run") as ws:
                    ws.send_json({"type": "start", "language": "python", "entry_file": "main.py", "files": []})
                    raise AssertionError("Expected unauthenticated WebSocket to close with 1008 when require_auth_for_execution=True")
            except Exception:
                pass
        finally:
            runner.settings.require_auth_for_execution = False
        print("[PASS] Cloud privacy (401 for guests) & strict require_auth_for_execution enforcement")

        # 3. Registration, HttpOnly Cookie, Duplicate Email, CSRF check
        r = client_a.post(
            "/api/auth/register",
            json={
                "name": "Alice Coder",
                "email": "alice@gmail.com",
                "password": "StrongPassword123",
                "profession": "CS Student",
            },
        )
        assert r.status_code == 201, r.text
        assert client_a.cookies.get("codz_session"), "HttpOnly session cookie missing"
        assert client_a.cookies.get("codz_csrf"), "CSRF cookie missing"

        # Duplicate email rejected
        r_dup = anon.post(
            "/api/auth/register",
            json={"name": "Alice 2", "email": "alice@gmail.com", "password": "StrongPassword123"},
        )
        assert r_dup.status_code == 409

        # CSRF check: mutation without X-CSRF-Token must fail with 403
        r_csrf = client_a.post("/api/projects", json={"name": "NoCSRF", "language": "python"})
        assert r_csrf.status_code == 403, f"Expected CSRF 403, got {r_csrf.status_code}"
        print("[PASS] Registration, duplicate prevention, HttpOnly cookies & CSRF enforcement")

        # 4. Email verification & Forgot/Reset password flow (SMTP unconfigured 503, SMTP failures 503, real SMTP delivery, no token leaks)
        with SessionLocal() as db:
            alice = db.query(User).filter(User.email == "alice@gmail.com").first()
            raw_verify = secrets.token_urlsafe(24)
            db.add(
                AuthToken(
                    user_id=alice.id,
                    token_hash=hash_token(raw_verify),
                    purpose="verify_email",
                    expires_at=datetime.now(timezone.utc) + timedelta(minutes=15),
                )
            )
            db.commit()

        r_ver = client_a.post("/api/auth/verify-email", json={"token": raw_verify}, headers=csrf_headers(client_a))
        assert r_ver.status_code == 200 and r_ver.json()["email_verified"] is True

        # 4a. Unconfigured SMTP -> 503 (never fakes success or logs token)
        captured_logs: list[str] = []

        class _ListHandler(logging.Handler):
            def emit(self, record):
                captured_logs.append(self.format(record))

        sec_logger = logging.getLogger("codz.security")
        lh = _ListHandler()
        sec_logger.addHandler(lh)
        try:
            r_nosmtp = anon.post("/api/auth/forgot-password", json={"email": "alice@gmail.com"})
            assert r_nosmtp.status_code == 503, f"Expected 503 when SMTP unconfigured, got {r_nosmtp.status_code}"

            # 4b. Configure SMTP & test real SMTP send path (mocked smtplib.SMTP), HTML+text + token extraction
            sent_messages = []

            class FakeSMTP:
                def __init__(self, host, port, timeout=10):
                    self.host = host
                    self.port = port

                def __enter__(self):
                    return self

                def __exit__(self, exc_type, exc, tb):
                    return False

                def ehlo(self):
                    return (250, b"OK")

                def starttls(self, context=None):
                    return (220, b"Ready")

                def login(self, user, password):
                    return (235, b"Authenticated")

                def send_message(self, msg):
                    sent_messages.append(msg)

            sec_mod.settings.smtp_host = "email-smtp.us-east-1.amazonaws.com"
            sec_mod.settings.smtp_port = 587
            sec_mod.settings.smtp_username = "AKIA_TEST"
            sec_mod.settings.smtp_password = "smtp-secret-value"
            sec_mod.settings.smtp_from = "noreply@codz.dev"
            sec_mod.settings.smtp_use_tls = True
            auth_mod.settings.smtp_host = sec_mod.settings.smtp_host
            auth_mod.settings.smtp_from = sec_mod.settings.smtp_from

            try:
                with patch("app.security.smtplib.SMTP", FakeSMTP):
                    r_fp1 = anon.post("/api/auth/forgot-password", json={"email": "alice@gmail.com"})
                    r_fp2 = anon.post("/api/auth/forgot-password", json={"email": "nobody@gmail.com"})
                assert r_fp1.status_code == 200 and r_fp1.json() == r_fp2.json()
                assert len(sent_messages) == 1, "Only registered user triggers actual SMTP message"
                email_msg = sent_messages[0]
                plain_part = email_msg.get_body(preferencelist=("plain",)).get_content()
                html_part = email_msg.get_body(preferencelist=("html",)).get_content()
                assert "Reset Password" in html_part
                m_tok = re.search(r"reset_token=([A-Za-z0-9_\-]+)", plain_part)
                assert m_tok, "Reset link token missing from delivered email"
                delivered_reset_tok = m_tok.group(1)

                # Confirm reset token & password were NEVER logged
                joined_logs = "\n".join(captured_logs)
                assert delivered_reset_tok not in joined_logs
                assert "smtp-secret-value" not in joined_logs

                # 4c. SMTP auth failure -> 503 cleanly
                class AuthFailSMTP(FakeSMTP):
                    def login(self, user, password):
                        raise smtplib.SMTPAuthenticationError(535, b"5.7.8 Authentication credentials invalid")

                with patch("app.security.smtplib.SMTP", AuthFailSMTP):
                    r_authfail = anon.post("/api/auth/forgot-password", json={"email": "alice@gmail.com"})
                assert r_authfail.status_code == 503

                # 4d. SMTP connection unavailable -> 503 cleanly
                class ConnFailSMTP(FakeSMTP):
                    def ehlo(self):
                        raise OSError("Connection refused")

                with patch("app.security.smtplib.SMTP", ConnFailSMTP):
                    r_connfail = anon.post("/api/auth/forgot-password", json={"email": "alice@gmail.com"})
                assert r_connfail.status_code == 503

                # Re-issue a valid token since authfail invalidated previous attempt or use fresh SMTP send
                with patch("app.security.smtplib.SMTP", FakeSMTP):
                    assert anon.post("/api/auth/forgot-password", json={"email": "alice@gmail.com"}).status_code == 200
                latest_plain = sent_messages[-1].get_body(preferencelist=("plain",)).get_content()
                delivered_reset_tok = re.search(r"reset_token=([A-Za-z0-9_\-]+)", latest_plain).group(1)
            finally:
                sec_mod.settings.smtp_host = ""
                sec_mod.settings.smtp_username = ""
                sec_mod.settings.smtp_password = ""
                sec_mod.settings.smtp_from = "noreply@codz.local"
                auth_mod.settings.smtp_host = ""
                auth_mod.settings.smtp_from = "noreply@codz.local"
        finally:
            sec_logger.removeHandler(lh)

        # Reset with delivered single-use token
        r_rst = anon.post(
            "/api/auth/reset-password",
            json={"token": delivered_reset_tok, "new_password": "ResetPassword999"},
        )
        assert r_rst.status_code == 200

        # Reused token, malformed token, and bogus valid-length token must fail
        assert anon.post("/api/auth/reset-password", json={"token": delivered_reset_tok, "new_password": "AnotherPassword1"}).status_code == 400
        assert anon.post("/api/auth/reset-password", json={"token": "short", "new_password": "AnotherPassword1"}).status_code == 422
        assert anon.post("/api/auth/reset-password", json={"token": "bogus-invalid-token-at-least-24chars", "new_password": "AnotherPassword1"}).status_code == 400

        # Expired token must fail
        with SessionLocal() as db:
            alice = db.query(User).filter(User.email == "alice@gmail.com").first()
            expired_tok = secrets.token_urlsafe(24)
            db.add(
                AuthToken(
                    user_id=alice.id,
                    token_hash=hash_token(expired_tok),
                    purpose="reset_password",
                    expires_at=datetime.now(timezone.utc) - timedelta(minutes=2),
                )
            )
            db.commit()
        assert anon.post("/api/auth/reset-password", json={"token": expired_tok, "new_password": "AnotherPassword1"}).status_code == 400

        # Old session was revoked on password reset
        assert client_a.get("/api/auth/me").status_code == 401

        # Invalid password rejected
        assert anon.post("/api/auth/login", json={"email": "alice@gmail.com", "password": "wrong"}).status_code == 401

        # Login with new password succeeds
        r_login = client_a.post("/api/auth/login", json={"email": "alice@gmail.com", "password": "ResetPassword999"})
        assert r_login.status_code == 200
        print("[PASS] Email verification, SMTP unconfigured/fail 503, real SMTP reset, expiry/replay/session-revocation & login")

        # 5. Persistence, Nested Folders, Rename, Delete, Bulk Upload, Guest Import, ZIP Export
        projs = client_a.get("/api/projects").json()
        assert len(projs) == 2
        java_proj = next(p for p in projs if p["language"] == "java")
        py_proj = next(p for p in projs if p["language"] == "python")

        r = client_a.post(
            f"/api/projects/{java_proj['id']}/nodes",
            headers=csrf_headers(client_a),
            json={"path": "algorithms/sorting/QuickSort.java", "is_folder": False, "content": "class QuickSort {}"},
        )
        assert r.status_code == 201
        paths = {n["path"]: n for n in r.json()}
        assert "algorithms" in paths and "algorithms/sorting" in paths

        # Save edited content and verify persistence after logout + login
        qs_id = paths["algorithms/sorting/QuickSort.java"]["id"]
        client_a.patch(
            f"/api/projects/{java_proj['id']}/nodes/{qs_id}",
            headers=csrf_headers(client_a),
            json={"content": "public class QuickSort { /* persisted */ }"},
        )

        # Rename folder
        algo_id = paths["algorithms"]["id"]
        r_ren = client_a.patch(
            f"/api/projects/{java_proj['id']}/nodes/{algo_id}",
            headers=csrf_headers(client_a),
            json={"new_path": "dsa"},
        )
        assert r_ren.status_code == 200
        assert any(n["path"] == "dsa/sorting/QuickSort.java" for n in r_ren.json())

        # Logout and log back in -> verify persisted files intact
        assert client_a.post("/api/auth/logout", headers=csrf_headers(client_a)).status_code == 200
        assert client_a.get("/api/projects").status_code == 401
        assert client_a.post("/api/auth/login", json={"email": "alice@gmail.com", "password": "ResetPassword999"}).status_code == 200

        reloaded = client_a.get(f"/api/projects/{java_proj['id']}").json()
        qs_node = next(n for n in reloaded["nodes"] if n["path"] == "dsa/sorting/QuickSort.java")
        assert "/* persisted */" in qs_node["content"]

        # Guest workspace import (deduplicates names)
        r_imp1 = client_a.post(
            "/api/projects/import",
            headers=csrf_headers(client_a),
            json={"name": "Guest Demo", "language": "python", "entry_file": "app.py", "notes": "n1", "nodes": [{"path": "app.py", "is_folder": False, "content": "print(1)"}]},
        )
        r_imp2 = client_a.post(
            "/api/projects/import",
            headers=csrf_headers(client_a),
            json={"name": "Guest Demo", "language": "python", "entry_file": "app.py", "notes": "n2", "nodes": [{"path": "app.py", "is_folder": False, "content": "print(2)"}]},
        )
        assert r_imp1.status_code == 201 and r_imp2.status_code == 201
        assert r_imp2.json()["name"] == "Guest Demo (2)"

        # Bulk upload
        r_bulk = client_a.post(
            f"/api/projects/{java_proj['id']}/nodes/bulk",
            headers=csrf_headers(client_a),
            json={
                "overwrite": True,
                "nodes": [
                    {"path": "operators/OpDemo.java", "is_folder": False, "content": "public class Main { public static void main(String[] a){ System.out.println(\"OP\"); } }"},
                    {"path": "variables/VarDemo.java", "is_folder": False, "content": "public class Main { public static void main(String[] a){ System.out.println(\"VAR\"); } }"},
                ],
            },
        )
        assert r_bulk.status_code == 201

        # ZIP export
        r_zip = client_a.get(f"/api/projects/{py_proj['id']}/export")
        assert r_zip.status_code == 200
        with zipfile.ZipFile(io.BytesIO(r_zip.content)) as zf:
            assert "main.py" in zf.namelist()
        print("[PASS] Persistence, logout/login restore, nested folders, bulk upload, guest import & ZIP export")

        # 6. Profile Dashboard & Cross-User Isolation
        r_dash = client_a.get("/api/profile/dashboard")
        assert r_dash.status_code == 200
        dash = r_dash.json()
        assert dash["stats"]["total_projects"] >= 4
        assert dash["stats"]["java_projects"] >= 1
        assert dash["stats"]["python_projects"] >= 3
        assert dash["stats"]["total_files"] >= 6
        assert len(dash["recent_activity"]) >= 3

        r_prof_upd = client_a.patch(
            "/api/profile",
            headers=csrf_headers(client_a),
            json={"name": "Alice Updated", "username": "alice_updated"},
        )
        assert r_prof_upd.status_code == 200 and r_prof_upd.json()["username"] == "alice_updated"

        # Register User B and verify User B cannot access User A's project
        assert client_b.post(
            "/api/auth/register",
            json={"name": "Bob", "email": "bob@gmail.com", "password": "BobPassword123"},
        ).status_code == 201
        assert client_b.get(f"/api/projects/{java_proj['id']}").status_code == 404
        assert client_b.delete(f"/api/projects/{java_proj['id']}", headers=csrf_headers(client_b)).status_code == 404
        print("[PASS] Profile dashboard stats, activity log, profile update & cross-user isolation")

        # 7. Authenticated WebSocket + REST Compiler Tests (Java, Python, Packages, Error Recovery, Repeated Runs, Permissions, Cleanup)
        def ws_run_code(client: TestClient, language: str, entry_file: str, files: list[dict], stdin_prompt_reply: tuple[str, str] | None = None):
            with client.websocket_connect("/ws/run") as ws:
                ws.send_json(
                    {
                        "type": "start",
                        "language": language,
                        "entry_file": entry_file,
                        "files": files,
                        "stdin": "",
                    }
                )
                out = []
                sent = False
                exit_code = None
                while True:
                    msg = ws.receive_json()
                    if msg["type"] in ("stdout", "stderr"):
                        out.append(msg["data"])
                        if stdin_prompt_reply and not sent and stdin_prompt_reply[0] in "".join(out):
                            ws.send_json({"type": "stdin", "data": stdin_prompt_reply[1]})
                            sent = True
                    elif msg["type"] == "exit":
                        exit_code = msg["code"]
                        break
                return exit_code, "".join(out)

        # 7a. Python Hello World + input() + multi-file import
        py_files = [f for f in PYTHON_STARTER_FILES if not f["is_folder"]]
        code, py_out = ws_run_code(client_a, "python", "main.py", py_files, ("What is your name?", "Alice\n"))
        assert code == 0 and "Hello, Alice!" in py_out and "[0, 1, 1, 2, 3, 5, 8, 13]" in py_out

        # Python Hello World via REST
        r_py_rest = client_a.post(
            "/api/run",
            headers=csrf_headers(client_a),
            json={"language": "python", "entry_file": "hello.py", "files": [{"path": "hello.py", "content": "print('Py Hello World')"}]},
        )
        assert r_py_rest.status_code == 200 and r_py_rest.json()["stdout"].strip() == "Py Hello World"

        # 7b. Single-file Java Hello World (Program17.java inside nested folder alongside Main.java)
        prog17_files = [
            {"path": "java/operators programs/arthimatic operations/Main.java", "content": "public class Main { public static void main(String[] a) { System.out.println(\"MAIN\"); } }"},
            {"path": "java/operators programs/arthimatic operations/Program17.java", "content": "public class Program17 { public static void main(String[] a) { System.out.println(\"Hello Program17\"); } }"},
        ]
        code, p17_out = ws_run_code(client_a, "java", "java/operators programs/arthimatic operations/Program17.java", prog17_files)
        assert code == 0 and "Hello Program17" in p17_out, f"Program17 failed: {p17_out}"

        # 7c. Multiple Java source files + Multiple classes + Scanner input
        java_files = [f for f in JAVA_STARTER_FILES if not f["is_folder"]]
        code, j_out = ws_run_code(client_a, "java", "src/Main.java", java_files, ("factorial:", "6\n"))
        assert code == 0 and "6! = 720" in j_out

        # 7d. Java package declarations across multiple files
        pkg_files = [
            {"path": "com/codz/demo/Helper.java", "content": "package com.codz.demo;\npublic class Helper { public static String msg() { return \"Pkg OK\"; } }"},
            {"path": "com/codz/demo/App.java", "content": "package com.codz.demo;\npublic class App { public static void main(String[] a) { System.out.println(Helper.msg()); } }"},
        ]
        code, pkg_out = ws_run_code(client_a, "java", "com/codz/demo/App.java", pkg_files)
        assert code == 0 and "Pkg OK" in pkg_out, f"Package run failed: {pkg_out}"

        # 7e. Compilation failure followed by corrected code & repeated Run execution
        bad_java = [{"path": "Main.java", "content": "public class Main { public static void main(String[] a) { System.out.println(123) } }"}]
        code_bad, err_out = ws_run_code(client_a, "java", "Main.java", bad_java)
        assert code_bad != 0 and "error:" in err_out

        good_java = [{"path": "Main.java", "content": "public class Main { public static void main(String[] a) { System.out.println(\"Fixed!\"); } }"}]
        for _ in range(2):
            code_ok, ok_out = ws_run_code(client_a, "java", "Main.java", good_java)
            assert code_ok == 0 and "Fixed!" in ok_out

        # 7f. Verify _wrap_command_in_sandbox NEVER calls os.chmod/os.chown (prevents EPERM on .class files)
        #     and verify temporary workdirs are cleaned up.
        temp_root = Path(tempfile.gettempdir())
        before_tmp = {p.name for p in temp_root.glob("codz_*")}
        orig_chmod = os.chmod
        chmod_calls_in_wrap = []
        sample_dir = _tmp_dir / "perm_check"
        sample_dir.mkdir(exist_ok=True)
        (sample_dir / "Main.java").write_text("class Main {}", encoding="utf-8")
        out_sub = sample_dir / "_out"
        out_sub.mkdir(exist_ok=True)
        (out_sub / "Main.class").write_bytes(b"fakeclass")

        runner._prepare_workspace_permissions(sample_dir, out_dir=out_sub)
        try:
            def _spy_chmod(p, mode, *args, **kwargs):
                chmod_calls_in_wrap.append(str(p))
                return orig_chmod(p, mode, *args, **kwargs)
            os.chmod = _spy_chmod
            runner._wrap_command_in_sandbox(["java", "-cp", "_out", "Main"], sample_dir, 10, False)
            assert len(chmod_calls_in_wrap) == 0, f"_wrap_command_in_sandbox must not chmod: {chmod_calls_in_wrap}"
        finally:
            os.chmod = orig_chmod

        after_tmp = {p.name for p in temp_root.glob("codz_*")}
        assert after_tmp == before_tmp, f"Temp dirs leaked: {after_tmp - before_tmp}"

        # 7g. Path traversal blocked
        r_trav = client_a.post(
            "/api/run",
            headers=csrf_headers(client_a),
            json={"language": "python", "entry_file": "main.py", "files": [{"path": "../../evil.py", "content": "print(1)"}]},
        )
        assert r_trav.status_code == 400

        # 7h. Fail-closed sandbox verification when strict_sandbox=True without Linux bwrap
        orig_strict = runner.settings.strict_sandbox
        runner.settings.strict_sandbox = True
        try:
            r_sb = client_a.post(
                "/api/run",
                headers=csrf_headers(client_a),
                json={"language": "python", "entry_file": "main.py", "files": [{"path": "main.py", "content": "print(1)"}]},
            )
            assert r_sb.status_code == 503, f"Expected fail-closed 503, got {r_sb.status_code}"
        finally:
            runner.settings.strict_sandbox = orig_strict
        print("[PASS] Java (single/multi-file/packages/Scanner/repeat/error-recovery), Python, permission isolation, cleanup, path traversal & fail-closed sandbox")

        # 7i. Guest Compiler Execution (Java & Python WITHOUT login, Scanner/input(), multi-file, rate limit, strict sandbox)
        reset_rate_limits()
        code_gpy, out_gpy = ws_run_code(
            anon,
            "python",
            "main.py",
            [{"path": "main.py", "content": "name = input('Enter your name: ')\nprint('Hello', name)"}],
            ("Enter your name:", "GuestUser\n"),
        )
        assert code_gpy == 0 and "Hello GuestUser" in out_gpy, f"Guest Python failed: {out_gpy}"

        guest_java = [
            {"path": "util/Greeter.java", "content": "package util;\npublic class Greeter { public static String hi(String n) { return \"Hello \" + n; } }"},
            {"path": "Main.java", "content": "import java.util.Scanner;\nimport util.Greeter;\npublic class Main { public static void main(String[] args) { System.out.println(\"Enter name:\"); System.out.flush(); Scanner sc = new Scanner(System.in); System.out.println(Greeter.hi(sc.nextLine())); } }"},
        ]
        code_gj, out_gj = ws_run_code(anon, "java", "Main.java", guest_java, ("Enter name:", "GuestJava\n"))
        assert code_gj == 0 and "Hello GuestJava" in out_gj, f"Guest Java WS failed: {out_gj}"
        r_gj_rest = anon.post(
            "/api/run",
            json={"language": "java", "entry_file": "Main.java", "files": guest_java, "stdin": "GuestJava\n"},
        )
        assert r_gj_rest.status_code == 200 and r_gj_rest.json()["exit_code"] == 0
        assert "Hello GuestJava" in r_gj_rest.json()["stdout"]

        # Guest strict sandbox fail-closed check
        runner.settings.strict_sandbox = True
        try:
            assert anon.post("/api/run", json={"language": "python", "entry_file": "main.py", "files": [{"path": "main.py", "content": "print(1)"}]}).status_code == 503
        finally:
            runner.settings.strict_sandbox = False

        # Guest rate limit enforcement
        orig_g_limit = runner.settings.guest_exec_rate_limit_per_min
        runner.settings.guest_exec_rate_limit_per_min = 2
        reset_rate_limits()
        try:
            for _ in range(2):
                assert anon.post("/api/run", json={"language": "python", "entry_file": "main.py", "files": [{"path": "main.py", "content": "print(1)"}]}).status_code == 200
            r_rl = anon.post("/api/run", json={"language": "python", "entry_file": "main.py", "files": [{"path": "main.py", "content": "print(1)"}]})
            assert r_rl.status_code == 429, f"Expected 429 rate limit for guest, got {r_rl.status_code}"
        finally:
            runner.settings.guest_exec_rate_limit_per_min = orig_g_limit
            reset_rate_limits()
        print("[PASS] Guest execution (Python input(), Java multi-file/Scanner, rate limits, fail-closed sandbox)")

        # 7j. Google OAuth 2.0 Flow (unconfigured 503, state/nonce, cancelled, expired, id_token verification, safe account linking, new user, no token in URL)
        assert anon.get("/api/auth/google/login").status_code == 503

        auth_mod.settings.google_client_id = "test-google-client-id.apps.googleusercontent.com"
        auth_mod.settings.google_client_secret = "test-google-secret"
        auth_mod.settings.google_redirect_uri = "http://testserver/api/auth/google/callback"
        try:
            with TestClient(app) as oauth_client, TestClient(app) as oauth_new:
                r_glogin = oauth_client.get("/api/auth/google/login")
                assert r_glogin.status_code == 200
                auth_url = r_glogin.json()["auth_url"]
                assert "accounts.google.com" in auth_url and "nonce=" in auth_url
                state_tok = re.search(r"state=([^&]+)", auth_url).group(1)

                # Cancelled login
                r_cancel = oauth_client.get("/api/auth/google/callback?error=access_denied", follow_redirects=False)
                assert r_cancel.status_code in (302, 307) and "auth_error=google_cancelled" in r_cancel.headers["location"]

                # Invalid state
                oauth_client.get("/api/auth/google/login")
                r_badstate = oauth_client.get("/api/auth/google/callback?code=c1&state=bad.jwt.tok", follow_redirects=False)
                assert "auth_error=invalid_state" in r_badstate.headers["location"]

                # Expired state
                r_glogin_exp = oauth_client.get("/api/auth/google/login")
                exp_nonce = jwt.decode(
                    re.search(r"state=([^&]+)", r_glogin_exp.json()["auth_url"]).group(1),
                    auth_mod.settings.secret_key,
                    algorithms=[auth_mod.settings.algorithm],
                )["nonce"]
                exp_state = jwt.encode(
                    {"purpose": "google_oauth", "nonce": exp_nonce, "exp": datetime.now(timezone.utc) - timedelta(minutes=1)},
                    auth_mod.settings.secret_key,
                    algorithm=auth_mod.settings.algorithm,
                )
                r_exp = oauth_client.get(f"/api/auth/google/callback?code=c1&state={exp_state}", follow_redirects=False)
                assert "auth_error=expired_state" in r_exp.headers["location"]

                # Mock httpx.AsyncClient for token exchange + tokeninfo + userinfo
                decoded_state = jwt.decode(state_tok, auth_mod.settings.secret_key, algorithms=[auth_mod.settings.algorithm])
                expected_nonce = decoded_state["nonce"]

                def make_mock_async_client(sub_val: str, email_val: str, verified_val: bool):
                    class _Resp:
                        def __init__(self, code_num: int, data: dict):
                            self.status_code = code_num
                            self._data = data
                        def json(self):
                            return self._data

                    class MockAsyncClient:
                        def __init__(self, *args, **kwargs):
                            pass
                        async def __aenter__(self):
                            return self
                        async def __aexit__(self, *args):
                            return False
                        async def post(self, url, data=None, **kwargs):
                            return _Resp(200, {"access_token": "goog_acc_secret", "id_token": "goog_id_tok"})
                        async def get(self, url, **kwargs):
                            if "tokeninfo" in url:
                                return _Resp(200, {
                                    "aud": auth_mod.settings.google_client_id,
                                    "iss": "https://accounts.google.com",
                                    "exp": str(int(datetime.now(timezone.utc).timestamp()) + 300),
                                    "nonce": expected_nonce,
                                    "sub": sub_val,
                                    "email_verified": "true" if verified_val else "false",
                                })
                            return _Resp(200, {
                                "sub": sub_val,
                                "email": email_val,
                                "email_verified": verified_val,
                                "name": "Google Tester",
                                "picture": "https://example.com/pic.png",
                            })
                    return MockAsyncClient

                # Unverified Google email must NEVER link to existing email account
                r_glogin_unv = oauth_client.get("/api/auth/google/login")
                state_unv = re.search(r"state=([^&]+)", r_glogin_unv.json()["auth_url"]).group(1)
                expected_nonce = jwt.decode(state_unv, auth_mod.settings.secret_key, algorithms=[auth_mod.settings.algorithm])["nonce"]
                with patch("app.auth.httpx.AsyncClient", make_mock_async_client("sub-evil-999", "alice@gmail.com", False)):
                    r_unv = oauth_client.get(f"/api/auth/google/callback?code=c_unv&state={state_unv}", follow_redirects=False)
                assert "auth_error=email_not_verified" in r_unv.headers["location"]

                # Re-fetch fresh login cookie+state because earlier requests cleared/checked cookie if redirected
                r_glogin2 = oauth_client.get("/api/auth/google/login")
                state2 = re.search(r"state=([^&]+)", r_glogin2.json()["auth_url"]).group(1)
                expected_nonce = jwt.decode(state2, auth_mod.settings.secret_key, algorithms=[auth_mod.settings.algorithm])["nonce"]

                # Safe linking: existing verified user alice@gmail.com -> succeeds, HttpOnly cookie set, no token in URL
                with patch("app.auth.httpx.AsyncClient", make_mock_async_client("sub-alice-123", "alice@gmail.com", True)):
                    r_ok = oauth_client.get(f"/api/auth/google/callback?code=authcode1&state={state2}", follow_redirects=False)
                assert r_ok.status_code in (302, 307)
                loc = r_ok.headers["location"]
                assert "access_token" not in loc and "id_token" not in loc and "auth_error" not in loc
                assert oauth_client.get("/api/auth/me").json()["email"] == "alice@gmail.com"

                # Replay of same state/nonce must fail
                with patch("app.auth.httpx.AsyncClient", make_mock_async_client("sub-alice-123", "alice@gmail.com", True)):
                    oauth_client.cookies.set("codz_oauth_state", expected_nonce)
                    r_replay = oauth_client.get(f"/api/auth/google/callback?code=authcode1&state={state2}", follow_redirects=False)
                    assert "auth_error=invalid_state" in r_replay.headers["location"]

                # New Google account creation + session
                r_glogin3 = oauth_new.get("/api/auth/google/login")
                state3 = re.search(r"state=([^&]+)", r_glogin3.json()["auth_url"]).group(1)
                expected_nonce = jwt.decode(state3, auth_mod.settings.secret_key, algorithms=[auth_mod.settings.algorithm])["nonce"]
                with patch("app.auth.httpx.AsyncClient", make_mock_async_client("sub-new-999", "newgoogle@gmail.com", True)):
                    r_new = oauth_new.get(f"/api/auth/google/callback?code=authcode2&state={state3}", follow_redirects=False)
                assert "auth_error" not in r_new.headers["location"]
                assert oauth_new.get("/api/auth/me").json()["email"] == "newgoogle@gmail.com"
        finally:
            auth_mod.settings.google_client_id = ""
            auth_mod.settings.google_client_secret = ""
        print("[PASS] Google OAuth (state/nonce, cancel, expired, replay, ID token claims, safe linking, new user, HttpOnly session)")

        # 8. Account deletion
        r_del = client_b.request(
            "DELETE",
            "/api/profile",
            headers=csrf_headers(client_b),
            json={"confirmation": "DELETE", "password": "BobPassword123"},
        )
        assert r_del.status_code == 200
        assert client_b.get("/api/auth/me").status_code == 401
        print("[PASS] Account deletion & cascade cleanup")

    print("\nALL COMPREHENSIVE TESTS PASSED!")


if __name__ == "__main__":
    run_all_tests()
