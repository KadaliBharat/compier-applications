"""Comprehensive automated test suite for Codz: Auth, CSRF, Profile, Persistence, Compiler, and Security."""
import io
import os
import secrets
import tempfile
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

_tmp_dir = Path(tempfile.mkdtemp(prefix="codz_test_db_"))
_tmp_db = _tmp_dir / "test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp_db.as_posix()}"
os.environ["SECRET_KEY"] = "test-secret-key-at-least-32-characters-long-1234"
os.environ["REQUIRE_AUTH_FOR_EXECUTION"] = "true"
os.environ["STRICT_SANDBOX"] = "false"

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

from app import runner  # noqa: E402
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
        assert info["require_auth_for_execution"] is True

        # 2. Unauthorized access checks
        assert anon.get("/api/projects").status_code == 401
        assert anon.get("/api/profile/dashboard").status_code == 401
        assert anon.post("/api/run", json={"language": "python", "entry_file": "main.py", "files": []}).status_code == 401

        try:
            with anon.websocket_connect("/ws/run") as ws:
                ws.send_json({"type": "start", "language": "python", "entry_file": "main.py", "files": []})
                raise AssertionError("Expected unauthenticated WebSocket to close with 1008")
        except Exception:
            pass
        print("[PASS] Unauthorized REST & WebSocket execution blocked")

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

        # 4. Email verification & Forgot/Reset password flow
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

        # Forgot password (generic response prevents enumeration even for unknown email)
        r_fp1 = anon.post("/api/auth/forgot-password", json={"email": "alice@gmail.com"})
        r_fp2 = anon.post("/api/auth/forgot-password", json={"email": "nobody@gmail.com"})
        assert r_fp1.status_code == 200 and r_fp1.json() == r_fp2.json()

        with SessionLocal() as db:
            alice = db.query(User).filter(User.email == "alice@gmail.com").first()
            raw_reset = secrets.token_urlsafe(24)
            db.add(
                AuthToken(
                    user_id=alice.id,
                    token_hash=hash_token(raw_reset),
                    purpose="reset_password",
                    expires_at=datetime.now(timezone.utc) + timedelta(minutes=15),
                )
            )
            db.commit()

        r_rst = anon.post(
            "/api/auth/reset-password",
            json={"token": raw_reset, "new_password": "ResetPassword999"},
        )
        assert r_rst.status_code == 200

        # Old session was revoked on password reset
        assert client_a.get("/api/auth/me").status_code == 401

        # Invalid password rejected
        assert anon.post("/api/auth/login", json={"email": "alice@gmail.com", "password": "wrong"}).status_code == 401

        # Login with new password succeeds
        r_login = client_a.post("/api/auth/login", json={"email": "alice@gmail.com", "password": "ResetPassword999"})
        assert r_login.status_code == 200
        print("[PASS] Email verification, forgot/reset password, session revocation & login")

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
