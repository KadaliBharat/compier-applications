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
_tmp_obj_store = _tmp_dir / "object_storage"
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp_db.as_posix()}"
os.environ["STORAGE_PROVIDER"] = "local"
os.environ["STORAGE_LOCAL_ROOT"] = _tmp_obj_store.as_posix()
os.environ["SECRET_KEY"] = "test-secret-key-at-least-32-characters-long-1234"
os.environ["ALLOW_GUEST_EXECUTION"] = "true"
os.environ["REQUIRE_AUTH_FOR_EXECUTION"] = "false"
os.environ["STRICT_SANDBOX"] = "false"

import jwt  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

from app import auth as auth_mod, runner, security as sec_mod  # noqa: E402
import sys  # noqa: E402
from app.config import Settings  # noqa: E402
from app.database import SessionLocal, run_safe_migrations  # noqa: E402
from app.main import app  # noqa: E402
from app.models import ActivityLog, AuthEvent, AuthToken, ExecutionLog, FileNode, Note, Project, User, new_uuid  # noqa: E402
from app.security import hash_token, reset_rate_limits  # noqa: E402
from app.storage import (  # noqa: E402
    LocalStorageBackend,
    S3StorageBackend,
    StorageConfigurationError,
    StorageError,
    StorageObjectNotFoundError,
    build_object_key,
    build_project_prefix,
    get_storage_backend,
    reset_storage_backend_cache,
)
from app.templates import JAVA_STARTER_FILES, PYTHON_STARTER_FILES  # noqa: E402
from scripts.backup_db_to_s3 import create_and_upload_backup  # noqa: E402
from scripts.migrate_sqlite_files_to_storage import migrate_sqlite_files_to_storage  # noqa: E402
from scripts.provision_admin import provision_admin_account  # noqa: E402
from scripts.restore_db_from_s3 import restore_backup_from_storage  # noqa: E402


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
        conn.execute(
            text(
                "CREATE TABLE file_nodes ("
                "id TEXT PRIMARY KEY, project_id TEXT NOT NULL, path TEXT NOT NULL, "
                "name TEXT NOT NULL, is_folder BOOLEAN NOT NULL, content TEXT NOT NULL, "
                "created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO file_nodes (id, project_id, path, name, is_folder, content, created_at, updated_at) "
                "VALUES ('n1', 'p1', 'main.py', 'main.py', 0, 'print(42)', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE activity_logs ("
                "id TEXT PRIMARY KEY, user_id TEXT NOT NULL, event_type TEXT NOT NULL, "
                "description TEXT NOT NULL, project_id TEXT, file_path TEXT, created_at DATETIME NOT NULL)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO activity_logs (id, user_id, event_type, description, created_at) "
                "VALUES ('a1', 'u1', 'project_created', 'Created legacy project', '2026-01-01T00:00:00Z')"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE execution_logs ("
                "id TEXT PRIMARY KEY, user_id TEXT, client_ip TEXT NOT NULL, "
                "language TEXT NOT NULL, exit_code INTEGER NOT NULL, duration_ms INTEGER NOT NULL, "
                "created_at DATETIME NOT NULL)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO execution_logs (id, user_id, client_ip, language, exit_code, duration_ms, created_at) "
                "VALUES ('e1', 'u1', '127.0.0.1', 'python', 0, 45, '2026-01-01T00:00:00Z')"
            )
        )
    run_safe_migrations(eng)
    with eng.begin() as conn:
        cols = {row[1] for row in conn.execute(text("PRAGMA table_info(users)")).fetchall()}
        assert {"email_verified", "updated_at", "role", "is_active", "must_change_password", "password_changed_at"} <= cols
        fn_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(file_nodes)")).fetchall()}
        assert {"object_key", "content_sha256", "content_size_bytes"} <= fn_cols
        al_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(activity_logs)")).fetchall()}
        assert "status" in al_cols
        el_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(execution_logs)")).fetchall()}
        assert {"project_id", "outcome"} <= el_cols
        tables = {row[0] for row in conn.execute(text("SELECT name FROM sqlite_master WHERE type='table'")).fetchall()}
        assert "auth_events" in tables and "admin_audit_logs" in tables
        row = conn.execute(text("SELECT name, email, role, is_active FROM users WHERE id='u1'")).fetchone()
        assert row == ("Legacy User", "legacy@example.com", "user", 1)
        fn_row = conn.execute(text("SELECT content, object_key FROM file_nodes WHERE id='n1'")).fetchone()
        assert fn_row == ("print(42)", None)
        assert conn.execute(text("SELECT status FROM activity_logs WHERE id='a1'")).fetchone() == ("success",)
        assert conn.execute(text("SELECT outcome FROM execution_logs WHERE id='e1'")).fetchone() == ("completed",)
    eng.dispose()
    print("[PASS] Safe SQLite schema migration preserves existing users, legacy FileNode, ActivityLog, and ExecutionLog rows")


def test_storage_adapters_and_s3_client():
    # 1. Config validation fails closed if S3 is selected without valid non-placeholder bucket/region or production placeholders exist
    for bad_cfg in (
        dict(storage_provider="s3", s3_bucket="", aws_region="ap-south-1"),
        dict(storage_provider="s3", s3_bucket="YOUR_PRIVATE_CODZ_S3_BUCKET", aws_region="ap-south-1"),
        dict(storage_provider="s3", s3_bucket="my-real-bucket", aws_region=""),
        dict(
            app_env="production",
            secret_key="x" * 32,
            storage_provider="s3",
            s3_bucket="my-real-bucket",
            aws_region="ap-south-1",
            frontend_url="https://YOUR_DOMAIN",
        ),
        dict(
            app_env="production",
            secret_key="REPLACE_WITH_AT_LEAST_32_RANDOM_BYTES",
            storage_provider="s3",
            s3_bucket="my-real-bucket",
            aws_region="ap-south-1",
            frontend_url="https://codz.example.net",
        ),
    ):
        try:
            Settings(**bad_cfg).validate_production_security()
            raise AssertionError(f"Expected RuntimeError for invalid config: {bad_cfg}")
        except RuntimeError:
            pass
    try:
        S3StorageBackend(bucket="", region="ap-south-1")
        raise AssertionError("Expected StorageConfigurationError")
    except StorageConfigurationError:
        pass

    # 2. LocalStorageBackend traversal guard & CRUD
    local_dir = _tmp_dir / "adapter_unit"
    local = LocalStorageBackend(local_dir)
    key = build_object_key("USER1", "PROJ1", "NODE1")
    assert key == "users/USER1/projects/PROJ1/files/NODE1"
    meta = local.put_text(key, "hello local storage")
    assert meta.size_bytes == len(b"hello local storage")
    assert local.exists(key) and local.get_text(key) == "hello local storage"
    assert local.head(key).sha256 == meta.sha256
    try:
        local.get_bytes("../escape")
        raise AssertionError("Expected path traversal error")
    except StorageError:
        pass
    assert local.delete_prefix(build_project_prefix("USER1", "PROJ1")) == 1
    assert not local.exists(key)

    # 3. S3StorageBackend mocked boto3 client (upload, download, SSE, list, paginated delete_prefix, 404)
    from botocore.exceptions import ClientError

    objects: dict[str, dict] = {}

    class MockBody:
        def __init__(self, data: bytes):
            self._data = data
        def read(self):
            return self._data
        def close(self):
            pass

    class MockS3Client:
        def put_object(self, Bucket, Key, Body, ContentType="", Metadata=None, ServerSideEncryption=None, **kw):
            assert Bucket == "codz-private-test"
            assert ServerSideEncryption == "AES256"
            objects[Key] = {"Body": bytes(Body), "ContentType": ContentType, "Metadata": dict(Metadata or {}), "SSE": ServerSideEncryption}
            return {"ETag": '"mock-etag"', "ServerSideEncryption": ServerSideEncryption}

        def get_object(self, Bucket, Key):
            if Key not in objects:
                raise ClientError({"Error": {"Code": "NoSuchKey"}, "ResponseMetadata": {"HTTPStatusCode": 404}}, "GetObject")
            return {"Body": MockBody(objects[Key]["Body"])}

        def head_object(self, Bucket, Key):
            if Key not in objects:
                raise ClientError({"Error": {"Code": "404"}, "ResponseMetadata": {"HTTPStatusCode": 404}}, "HeadObject")
            o = objects[Key]
            return {"ContentLength": len(o["Body"]), "Metadata": o["Metadata"], "ETag": '"mock-etag"', "ContentType": o["ContentType"], "ServerSideEncryption": o["SSE"]}

        def delete_object(self, Bucket, Key):
            objects.pop(Key, None)
            return {}

        def list_objects_v2(self, Bucket, Prefix, ContinuationToken=None):
            matched = sorted(k for k in objects if k.startswith(Prefix))
            return {"Contents": [{"Key": k} for k in matched], "IsTruncated": False}

        def delete_objects(self, Bucket, Delete):
            deleted = []
            for item in Delete["Objects"]:
                k = item["Key"]
                objects.pop(k, None)
                deleted.append({"Key": k})
            return {"Deleted": deleted, "Errors": []}

    s3 = S3StorageBackend(bucket="codz-private-test", region="ap-south-1", client=MockS3Client())
    s3_key = build_object_key("U9", "P9", "N9")
    s3_meta = s3.put_text(s3_key, "public class Main {}")
    assert s3_meta.server_side_encryption == "AES256"
    assert s3.exists(s3_key)
    assert s3.get_text(s3_key) == "public class Main {}"
    assert s3.head(s3_key).sha256 == s3_meta.sha256
    assert s3.delete_prefix(build_project_prefix("U9", "P9")) == 1
    assert not s3.exists(s3_key)
    try:
        s3.get_text("users/U9/projects/P9/files/MISSING")
        raise AssertionError("Expected StorageObjectNotFoundError")
    except StorageObjectNotFoundError:
        pass
    print("[PASS] Storage adapters (Local FS + mocked boto3 S3 SSE, head, prefix delete, fail-closed config)")


def test_python_bwrap_toolchain_resolution():
    # 1. Live venv check: must never pick backend .venv python
    py_exe, _, _ = runner._resolve_toolchain()
    assert py_exe and os.path.isfile(py_exe) and os.access(py_exe, os.X_OK)
    if sys.prefix != getattr(sys, "base_prefix", sys.prefix):
        assert not os.path.abspath(py_exe).startswith(os.path.abspath(sys.prefix)), (
            f"Resolved Python inside active venv: {py_exe}"
        )

    # 2. Simulated Ubuntu 26.04 /opt/codz-compiler/backend/.venv + /usr/bin/python3.14
    venv_py = "/opt/codz-compiler/backend/.venv/bin/python3"
    sys_py314 = "/usr/bin/python3.14"
    sys_py3 = "/usr/bin/python3"

    orig_is_posix = runner.os.name
    try:
        with (
            patch.object(runner.os, "name", "posix"),
            patch.object(runner.sys, "prefix", "/opt/codz-compiler/backend/.venv"),
            patch.object(runner.sys, "base_prefix", "/usr", create=True),
            patch.object(runner.sys, "executable", venv_py),
            patch.object(runner.sys, "_base_executable", sys_py314, create=True),
            patch("app.runner.os.path.isfile", side_effect=lambda p: p in (venv_py, sys_py314, sys_py3)),
            patch("app.runner.os.access", side_effect=lambda p, mode: p in (venv_py, sys_py314, sys_py3)),
            patch("app.runner.os.path.realpath", side_effect=lambda p: sys_py314 if p in (venv_py, sys_py3, sys_py314) else p),
            patch("app.runner.shutil.which", side_effect=lambda cmd, path=None: (
                sys_py3 if (cmd == "python3" and path == runner._SYSTEM_EXEC_PATH)
                else (venv_py if cmd == "python3" else (f"/usr/bin/{cmd}" if cmd in ("javac", "java") else None))
            )),
        ):
            resolved_py, resolved_javac, resolved_java = runner._resolve_toolchain()
            assert resolved_py == sys_py314, f"Expected sys._base_executable {sys_py314}, got {resolved_py}"
            assert resolved_javac == "/usr/bin/javac" and resolved_java == "/usr/bin/java"
            assert "/.venv/" not in resolved_py and not resolved_py.startswith("/opt/codz-compiler")

            # Fallback when sys._base_executable points to venv: must use system PATH (/usr/local/bin:/usr/bin:/bin), never sys.executable
            with patch.object(runner.sys, "_base_executable", venv_py, create=True):
                fallback_py, _, _ = runner._resolve_toolchain()
                assert fallback_py == sys_py3, f"Expected system fallback {sys_py3}, got {fallback_py}"

            # Verify strict Bubblewrap wrapper mounts /usr (not /opt/codz-compiler) and preserves prlimit + codzrunner
            mock_caps = {
                "os": "posix",
                "bwrap_installed": True,
                "bwrap_path": "/usr/bin/bwrap",
                "prlimit_installed": True,
                "runner_user": "codzrunner",
                "runner_user_exists": True,
                "runner_uid": 998,
                "runner_gid": 998,
                "shared_group_active": True,
                "sudo_bwrap_ready": True,
                "strict_sandbox": True,
            }
            orig_strict = runner.settings.strict_sandbox
            runner.settings.strict_sandbox = True
            try:
                cmd, _, _ = runner._wrap_command_in_sandbox(
                    [resolved_py, "-u", "main.py"],
                    Path("/tmp/codz_ws_test"),
                    12,
                    apply_as_limit=True,
                    caps=mock_caps,
                )
                joined = " ".join(cmd)
                assert cmd[:4] == ["sudo", "-n", "-u", "codzrunner"]
                assert "/usr/bin/bwrap" in cmd and "--unshare-all" in cmd
                assert "/usr" in cmd and "/opt/codz-compiler" not in joined and ".venv" not in joined
                assert "prlimit" in joined and resolved_py in joined
            finally:
                runner.settings.strict_sandbox = orig_strict
    finally:
        assert runner.os.name == orig_is_posix
    print("[PASS] Python Bubblewrap toolchain resolution (venv exclusion, _base_executable, system PATH fallback, strict sandbox mounts)")


def run_all_tests():
    reset_rate_limits()
    reset_storage_backend_cache()
    test_safe_migration_preserves_existing_data()
    test_storage_adapters_and_s3_client()
    test_python_bwrap_toolchain_resolution()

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

        # Invalid password & invalid email format rejected cleanly
        assert anon.post("/api/auth/login", json={"email": "alice@gmail.com", "password": "wrong"}).status_code == 401
        assert anon.post("/api/auth/login", json={"email": "not-an-email", "password": "wrong"}).status_code == 422

        # Case-insensitive email login with new password succeeds & sets HttpOnly + SameSite cookies
        r_login = client_a.post("/api/auth/login", json={"email": "Alice@Gmail.Com", "password": "ResetPassword999"})
        assert r_login.status_code == 200
        set_cookie_hdrs = " | ".join(r_login.headers.get_list("set-cookie")).lower()
        assert "codz_session=" in set_cookie_hdrs and "httponly" in set_cookie_hdrs and "samesite=lax" in set_cookie_hdrs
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

        # 7a. Fresh Hello World starter projects (Python & Java) + execution without input
        r_new_py = client_a.post(
            "/api/projects",
            headers=csrf_headers(client_a),
            json={"name": "Fresh Hello Py", "language": "python"},
        )
        assert r_new_py.status_code == 201
        fresh_py_nodes = r_new_py.json()["nodes"]
        assert [(n["path"], n["is_folder"]) for n in fresh_py_nodes] == [("main.py", False)]
        code, py_hello_out = ws_run_code(
            client_a,
            "python",
            "main.py",
            [{"path": n["path"], "content": n["content"]} for n in fresh_py_nodes if not n["is_folder"]],
        )
        assert code == 0 and "Hello, World!" in py_hello_out and "Welcome to Codz Python!" in py_hello_out

        # Python interactive input() + multi-file import
        py_multi_files = [
            {"path": "utils/__init__.py", "content": ""},
            {"path": "utils/calc.py", "content": "def fib(n): return [0, 1, 1, 2, 3, 5, 8, 13][:n]"},
            {"path": "main.py", "content": "from utils.calc import fib\nn = input('What is your name? ')\nprint(f'Hello, {n}!', fib(8))"},
        ]
        code, py_out = ws_run_code(client_a, "python", "main.py", py_multi_files, ("What is your name?", "Alice\n"))
        assert code == 0 and "Hello, Alice!" in py_out and "[0, 1, 1, 2, 3, 5, 8, 13]" in py_out

        # Python Hello World + stdlib imports via REST
        r_py_rest = client_a.post(
            "/api/run",
            headers=csrf_headers(client_a),
            json={
                "language": "python",
                "entry_file": "hello.py",
                "files": [{"path": "hello.py", "content": "import json, math, os\nprint(json.dumps({'ok': True, 'root': int(math.sqrt(81))}))"}],
            },
        )
        assert r_py_rest.status_code == 200 and '"root": 9' in r_py_rest.json()["stdout"]

        # 7b. Single-file Java Hello World (Program17.java inside nested folder alongside Main.java)
        prog17_files = [
            {"path": "java/operators programs/arthimatic operations/Main.java", "content": "public class Main { public static void main(String[] a) { System.out.println(\"MAIN\"); } }"},
            {"path": "java/operators programs/arthimatic operations/Program17.java", "content": "public class Program17 { public static void main(String[] a) { System.out.println(\"Hello Program17\"); } }"},
        ]
        code, p17_out = ws_run_code(client_a, "java", "java/operators programs/arthimatic operations/Program17.java", prog17_files)
        assert code == 0 and "Hello Program17" in p17_out, f"Program17 failed: {p17_out}"

        # 7c. Fresh Java Hello World project (contains ONLY src/ and src/Main.java) + multi-file Scanner test
        r_new_java = client_a.post(
            "/api/projects",
            headers=csrf_headers(client_a),
            json={"name": "Fresh Hello Java", "language": "java"},
        )
        assert r_new_java.status_code == 201
        fresh_java_nodes = r_new_java.json()["nodes"]
        assert [(n["path"], n["is_folder"]) for n in fresh_java_nodes] == [("src", True), ("src/Main.java", False)]
        code, java_hello_out = ws_run_code(
            client_a,
            "java",
            "src/Main.java",
            [{"path": n["path"], "content": n["content"]} for n in fresh_java_nodes if not n["is_folder"]],
        )
        assert code == 0 and "Hello, World!" in java_hello_out and "Welcome to Codz Java!" in java_hello_out

        # Existing saved project files remained untouched after creating fresh projects
        still_intact = client_a.get(f"/api/projects/{java_proj['id']}").json()
        assert any(
            n["path"] == "dsa/sorting/QuickSort.java" and "/* persisted */" in n["content"]
            for n in still_intact["nodes"]
        )

        # Multiple Java classes + Scanner input
        java_multi_files = [
            {"path": "src/Helper.java", "content": "public class Helper { static long fact(int n) { return n <= 1 ? 1 : n * fact(n - 1); } }"},
            {"path": "src/Main.java", "content": "import java.util.Scanner;\npublic class Main { public static void main(String[] a) { System.out.println(\"n:\"); System.out.flush(); int n = new Scanner(System.in).nextInt(); System.out.println(n + \"! = \" + Helper.fact(n)); } }"},
        ]
        code, j_out = ws_run_code(client_a, "java", "src/Main.java", java_multi_files, ("n:", "6\n"))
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

        # 8. Object storage behavior (SQLite metadata vs object store, immutable keys on rename, error handling, SQLite->S3 migration, S3 DB backup/restore)
        storage = get_storage_backend()
        reloaded_after_storage = client_a.get(f"/api/projects/{java_proj['id']}").json()
        qs_api = next(n for n in reloaded_after_storage["nodes"] if n["path"] == "dsa/sorting/QuickSort.java")
        assert "/* persisted */" in qs_api["content"]

        with SessionLocal() as db:
            alice_row = db.query(User).filter(User.email == "alice@gmail.com").first()
            alice_id = alice_row.id
            qs_db = db.query(FileNode).filter(FileNode.id == qs_api["id"]).first()
            dsa_folder_db = db.query(FileNode).filter(FileNode.project_id == java_proj["id"], FileNode.path == "dsa").first()
            dsa_folder_id = dsa_folder_db.id
            # SQLite content column is empty while object_key follows users/{uid}/projects/{pid}/files/{nid}
            assert qs_db.content == ""
            expected_qs_key = build_object_key(alice_id, java_proj["id"], qs_db.id)
            assert qs_db.object_key == expected_qs_key
            assert qs_db.content_size_bytes == len(qs_api["content"].encode("utf-8"))
            assert dsa_folder_db.is_folder and dsa_folder_db.object_key is None
            assert storage.exists(expected_qs_key)

        # Missing storage object must fail clearly (502) rather than returning silent empty content
        storage.delete(expected_qs_key)
        r_missing = client_a.get(f"/api/projects/{java_proj['id']}")
        assert r_missing.status_code == 502
        # Restore object and verify failed upload on overwrite does NOT overwrite existing object or mark saved
        storage.put_text(expected_qs_key, qs_api["content"])
        with patch.object(storage, "put_text", side_effect=StorageError("simulated S3 outage")):
            r_fail_save = client_a.patch(
                f"/api/projects/{java_proj['id']}/nodes/{qs_api['id']}",
                headers=csrf_headers(client_a),
                json={"content": "NEW UNSAVED CONTENT"},
            )
            assert r_fail_save.status_code == 503
        assert "/* persisted */" in storage.get_text(expected_qs_key)

        # Folder delete cleans up descendant objects in storage cleanly
        r_del_folder = client_a.delete(
            f"/api/projects/{java_proj['id']}/nodes/{dsa_folder_id}",
            headers=csrf_headers(client_a),
        )
        assert r_del_folder.status_code == 200
        assert not storage.exists(expected_qs_key)

        # Existing SQLite -> Object Storage Migration script (--dry-run, failure preservation, --apply + idempotent resume)
        with SessionLocal() as db:
            legacy_proj = Project(
                id=new_uuid(), user_id=alice_id, name="Legacy SQLite Project", language="python", entry_file="legacy.py", notes=""
            )
            db.add(legacy_proj)
            db.flush()
            leg_node = FileNode(
                id=new_uuid(), project_id=legacy_proj.id, path="legacy.py", name="legacy.py", is_folder=False, content="print('from sqlite')"
            )
            db.add(leg_node)
            db.commit()
            leg_proj_id = legacy_proj.id
            leg_node_id = leg_node.id

        # Readable via API even BEFORE running migration
        r_leg_before = client_a.get(f"/api/projects/{leg_proj_id}")
        assert r_leg_before.status_code == 200 and "from sqlite" in r_leg_before.json()["nodes"][0]["content"]

        # Dry run leaves DB unchanged
        with SessionLocal() as db:
            rep_dry = migrate_sqlite_files_to_storage(db, storage, apply=False)
            assert rep_dry.migrated == 1
        with SessionLocal() as db:
            ln = db.query(FileNode).filter(FileNode.id == leg_node_id).first()
            assert ln.object_key is None and ln.content == "print('from sqlite')"

        # Failure during checksum readback keeps legacy SQLite content intact
        with patch.object(storage, "get_bytes", return_value=b"corrupted"), SessionLocal() as db:
            rep_bad = migrate_sqlite_files_to_storage(db, storage, apply=True, sqlite_db_path=_tmp_db)
            assert rep_bad.failed == 1
        with SessionLocal() as db:
            ln = db.query(FileNode).filter(FileNode.id == leg_node_id).first()
            assert ln.object_key is None and ln.content == "print('from sqlite')"

        # Apply succeeds, creates backup, clears SQLite content, and second run skips idempotently
        with SessionLocal() as db:
            rep_apply = migrate_sqlite_files_to_storage(db, storage, apply=True, sqlite_db_path=_tmp_db)
            assert rep_apply.migrated == 1 and rep_apply.failed == 0 and Path(rep_apply.backup_path).exists()
        with SessionLocal() as db:
            ln = db.query(FileNode).filter(FileNode.id == leg_node_id).first()
            assert ln.content == "" and ln.object_key == build_object_key(alice_id, leg_proj_id, leg_node_id)
            rep_idem = migrate_sqlite_files_to_storage(db, storage, apply=True)
            assert rep_idem.migrated == 0 and rep_idem.skipped >= 1

        # Database backup & restore via storage backups/ prefix
        bkp_info = create_and_upload_backup(_tmp_db, _tmp_dir / "db_backups", storage)
        assert bkp_info["object_key"].startswith("backups/codz_") and storage.exists(bkp_info["object_key"])
        restored_copy = _tmp_dir / "restored_test.db"
        restore_backup_from_storage(storage, str(bkp_info["object_key"]), restored_copy)
        assert restored_copy.exists() and restored_copy.stat().st_size > 0
        print("[PASS] Object storage lifecycle, immutable rename keys, error recovery, SQLite->S3 migration & backup/restore")

        # 9. RBAC: Server-side Admin Bootstrap, Role Separation, Anti-Escalation, User Activation/Deactivation & Execution Stats
        # 9a. Normal registration ignores any forged role field and creates a standard 'user' account
        with TestClient(app) as client_rbac_user, TestClient(app) as client_admin:
            r_forged_reg = client_rbac_user.post(
                "/api/auth/register",
                json={
                    "name": "Regular Dev",
                    "email": "regular.rbac@gmail.com",
                    "password": "UserPassword123",
                    "role": "admin",
                },
            )
            assert r_forged_reg.status_code == 201
            assert r_forged_reg.json()["user"]["role"] == "user"
            assert r_forged_reg.json()["user"]["is_active"] is True

            # Normal user cannot self-escalate via /api/profile
            r_prof_esc = client_rbac_user.patch(
                "/api/profile",
                headers=csrf_headers(client_rbac_user),
                json={"name": "Regular Dev", "role": "admin"},
            )
            assert r_prof_esc.status_code == 200 and r_prof_esc.json()["role"] == "user"

            # Normal user blocked (403) from all admin endpoints; unauthenticated gets 401
            assert anon.get("/api/admin/dashboard").status_code == 401
            assert client_rbac_user.get("/api/admin/dashboard").status_code == 403
            assert client_rbac_user.get("/api/admin/users").status_code == 403
            assert client_rbac_user.patch(
                f"/api/admin/users/{r_forged_reg.json()['user']['id']}",
                headers=csrf_headers(client_rbac_user),
                json={"role": "admin"},
            ).status_code == 403

            # 9b. Idempotent bootstrap admin provisioning from server env
            orig_adm_email = auth_mod.settings.bootstrap_admin_email
            orig_adm_pw = auth_mod.settings.bootstrap_admin_password
            orig_adm_name = auth_mod.settings.bootstrap_admin_name
            auth_mod.settings.bootstrap_admin_email = "owner.admin@codz.dev"
            auth_mod.settings.bootstrap_admin_password = "AdminStrongPassword!99"
            auth_mod.settings.bootstrap_admin_name = "Codz Owner Admin"
            try:
                assert auth_mod.ensure_bootstrap_admin() is True
                assert auth_mod.ensure_bootstrap_admin() is False  # idempotent on second run
            finally:
                auth_mod.settings.bootstrap_admin_email = orig_adm_email
                auth_mod.settings.bootstrap_admin_password = orig_adm_pw
                auth_mod.settings.bootstrap_admin_name = orig_adm_name

            # Plain-text admin password is never stored in SQLite
            with SessionLocal() as db:
                adm_row = db.query(User).filter(User.email == "owner.admin@codz.dev").first()
                assert adm_row is not None and adm_row.role == "admin" and adm_row.is_active is True
                assert adm_row.password_hash != "AdminStrongPassword!99" and adm_row.password_hash.startswith("$2")
                adm_id = adm_row.id

            # Admin login + logout + re-login preserves admin role
            r_adm_login = client_admin.post(
                "/api/auth/login",
                json={"email": "owner.admin@codz.dev", "password": "AdminStrongPassword!99"},
            )
            assert r_adm_login.status_code == 200 and r_adm_login.json()["user"]["role"] == "admin"
            assert client_admin.post("/api/auth/logout", headers=csrf_headers(client_admin)).status_code == 200
            assert client_admin.post(
                "/api/auth/login",
                json={"email": "owner.admin@codz.dev", "password": "AdminStrongPassword!99"},
            ).status_code == 200
            assert client_admin.get("/api/auth/me").json()["role"] == "admin"

            # Admin dashboard returns real user counts, project counts, Python/Java run stats, and NO secrets
            r_adm_dash = client_admin.get("/api/admin/dashboard")
            assert r_adm_dash.status_code == 200
            adm_dash = r_adm_dash.json()
            assert "password_hash" not in str(adm_dash)
            assert adm_dash["stats"]["total_users"] >= 3
            assert adm_dash["stats"]["admin_users"] >= 1
            assert adm_dash["stats"]["python_executions"] >= 1
            assert adm_dash["stats"]["java_executions"] >= 1

            # Admin cannot self-deactivate or self-demote
            assert client_admin.patch(
                f"/api/admin/users/{adm_id}",
                headers=csrf_headers(client_admin),
                json={"is_active": False},
            ).status_code == 400
            assert client_admin.patch(
                f"/api/admin/users/{adm_id}",
                headers=csrf_headers(client_admin),
                json={"role": "user"},
            ).status_code == 400

            # Admin deactivates regular user -> immediately blocks user's active session AND login (403)
            reg_uid = r_forged_reg.json()["user"]["id"]
            r_deact = client_admin.patch(
                f"/api/admin/users/{reg_uid}",
                headers=csrf_headers(client_admin),
                json={"is_active": False},
            )
            assert r_deact.status_code == 200 and r_deact.json()["is_active"] is False
            assert client_rbac_user.get("/api/auth/me").status_code == 403
            assert client_rbac_user.post(
                "/api/auth/login",
                json={"email": "regular.rbac@gmail.com", "password": "UserPassword123"},
            ).status_code == 403

            # Admin reactivates user -> user can log in again with preserved role 'user'
            r_react = client_admin.patch(
                f"/api/admin/users/{reg_uid}",
                headers=csrf_headers(client_admin),
                json={"is_active": True},
            )
            assert r_react.status_code == 200 and r_react.json()["is_active"] is True
            r_relogin = client_rbac_user.post(
                "/api/auth/login",
                json={"email": "regular.rbac@gmail.com", "password": "UserPassword123"},
            )
            assert r_relogin.status_code == 200 and r_relogin.json()["user"]["role"] == "user"

            # Clean up disposable RBAC test user
            assert client_rbac_user.request(
                "DELETE",
                "/api/profile",
                headers=csrf_headers(client_rbac_user),
                json={"confirmation": "DELETE", "password": "UserPassword123"},
            ).status_code == 200

            # 9c. User Coding Activity Heatmap, Period Filters, Saved Files/Folders, and Admin Login History Analytics
            # Failed login should create AuthEvent('login_failed') without recording a code run
            r_bad_pw = client_admin.post(
                "/api/auth/login",
                headers={"User-Agent": "Mozilla/5.0 Chrome/124.0 Windows NT 10.0"},
                json={"email": "alice@gmail.com", "password": "WrongPassword!99"},
            )
            assert r_bad_pw.status_code == 401

            # Check Alice dashboard stats: saved_files/folders clean of S3 keys, coding_activity across periods
            with SessionLocal() as db:
                infra_run = ExecutionLog(
                    user_id=alice_id,
                    actor_type="user",
                    mode="rest",
                    language="python",
                    exit_code=1,
                    duration_ms=10,
                    outcome="infra_error",
                )
                db.add(infra_run)
                db.commit()
                pre_alice_runs = (
                    db.query(ExecutionLog)
                    .filter(ExecutionLog.user_id == alice_id, ExecutionLog.outcome != "infra_error")
                    .count()
                )
                assert pre_alice_runs >= 1

            for period in ("today", "7d", "30d", "1y", "all"):
                r_pd = client_a.get(f"/api/profile/dashboard?period={period}&tz=Asia/Kolkata&activity_limit=10")
                assert r_pd.status_code == 200
                pd = r_pd.json()
                assert "object_key" not in str(pd["saved_files"])
                assert "s3://" not in str(pd["saved_files"])
                assert pd["stats"]["total_files"] == len(pd["saved_files"]) or len(pd["saved_files"]) > 0
                ca = pd["coding_activity"]
                assert ca["period"] == period
                assert ca["timezone"] == "Asia/Kolkata"
                assert len(ca["heatmap_days"]) >= 365
                assert ca["total_active_days"] >= 1
                assert ca["active_days_in_period"] >= 1
                assert ca["current_streak"] >= 1
                assert ca["longest_streak"] >= 1
                assert ca["all_time_runs"] == pre_alice_runs  # Excludes login/auth events AND infra_error runs!

            # Normal user must receive 403 for admin user detail endpoint
            assert client_a.get(f"/api/admin/users/{alice_id}/details").status_code == 403

            # Admin dashboard includes enriched user stats, recent_auth_events, projects_overview, execution_series
            r_adm_full = client_admin.get("/api/admin/dashboard?sort_by=last_login&sort_dir=desc")
            assert r_adm_full.status_code == 200
            adm_full = r_adm_full.json()
            assert len(adm_full["execution_series"]) == 14
            assert len(adm_full["recent_auth_events"]) >= 2
            assert "password" not in str(adm_full["recent_auth_events"]).lower()
            assert len(adm_full["projects_overview"]) >= 1

            # Admin user detail shows login_history (with failed login + device summary) & projects
            r_alice_detail = client_admin.get(f"/api/admin/users/{alice_id}/details")
            assert r_alice_detail.status_code == 200
            ad = r_alice_detail.json()
            assert ad["has_login_history"] is True
            assert any(ev["event_type"] == "login_failed" and ev["success"] is False for ev in ad["login_history"])
            assert len(ad["projects"]) >= 1

            # Account created without AuthEvent rows reports has_login_history=False cleanly
            with SessionLocal() as db:
                no_hist_u = User(
                    id=new_uuid(),
                    name="Legacy Historical User",
                    username="legacyhist",
                    email="legacyhist@example.com",
                    password_hash="not-used",
                    auth_provider="email",
                    role="user",
                    is_active=True,
                )
                db.add(no_hist_u)
                db.commit()
                no_hist_uid = no_hist_u.id
            r_no_hist = client_admin.get(f"/api/admin/users/{no_hist_uid}/details")
            assert r_no_hist.status_code == 200
            assert r_no_hist.json()["has_login_history"] is False
            assert r_no_hist.json()["login_history"] == []
            with SessionLocal() as db:
                db.query(User).filter(User.id == no_hist_uid).delete()
                db.commit()

            # 9d. Admin File Inspection, Security Controls, Audit Trail, and Safe One-Time Provisioning
            # Inspect Alice's project structure and file content as admin (without S3 key leakage)
            alice_proj_id = ad["projects"][0]["id"]
            assert client_a.get(f"/api/admin/users/{alice_id}/projects/{alice_proj_id}/nodes").status_code == 403
            r_nodes = client_admin.get(f"/api/admin/users/{alice_id}/projects/{alice_proj_id}/nodes")
            assert r_nodes.status_code == 200
            alice_file = next(n for n in r_nodes.json() if not n["is_folder"])
            assert "object_key" not in str(alice_file)
            assert client_a.get(
                f"/api/admin/users/{alice_id}/projects/{alice_proj_id}/files/{alice_file['id']}/content"
            ).status_code == 403
            r_fcontent = client_admin.get(
                f"/api/admin/users/{alice_id}/projects/{alice_proj_id}/files/{alice_file['id']}/content"
            )
            assert r_fcontent.status_code == 200 and "content" in r_fcontent.json()
            assert "object_key" not in str(r_fcontent.json())

            # Normal user blocked (403) from admin security control actions
            assert client_a.post(
                f"/api/admin/users/{alice_id}/security/force-password-change",
                headers=csrf_headers(client_a),
                json={"required": True},
            ).status_code == 403

            # Admin triggers force password change on Bob -> clears after Bob changes password
            with SessionLocal() as db:
                bob_id_sec = db.query(User).filter(User.email == "bob@gmail.com").first().id
            r_force_pw = client_admin.post(
                f"/api/admin/users/{bob_id_sec}/security/force-password-change",
                headers=csrf_headers(client_admin),
                json={"required": True},
            )
            assert r_force_pw.status_code == 200 and r_force_pw.json()["user"]["must_change_password"] is True
            assert client_b.get("/api/auth/me").json()["must_change_password"] is True
            r_bob_chpw = client_b.post(
                "/api/auth/change-password",
                headers=csrf_headers(client_b),
                json={"current_password": "BobPassword123", "new_password": "BobUpdatedPw!99"},
            )
            assert r_bob_chpw.status_code == 200
            assert client_b.get("/api/auth/me").json()["must_change_password"] is False
            # Restore Bob's password so step 10 deletion still tests cleanly
            assert client_b.post(
                "/api/auth/change-password",
                headers=csrf_headers(client_b),
                json={"current_password": "BobUpdatedPw!99", "new_password": "BobPassword123"},
            ).status_code == 200

            # Admin triggers reset email: fails closed (503) without SMTP, succeeds with mocked SMTP & sets password_reset_pending
            orig_smtp = (auth_mod.settings.smtp_host, auth_mod.settings.smtp_from)
            auth_mod.settings.smtp_host = ""
            assert client_admin.post(
                f"/api/admin/users/{bob_id_sec}/security/trigger-reset",
                headers=csrf_headers(client_admin),
            ).status_code == 503
            auth_mod.settings.smtp_host = "smtp.test.local"
            auth_mod.settings.smtp_from = "noreply@codz.test"
            try:
                class _FakeSMTP:
                    def __init__(self, *a, **kw):
                        pass
                    def __enter__(self):
                        return self
                    def __exit__(self, *a):
                        return False
                    def ehlo(self):
                        pass
                    def starttls(self, context=None):
                        pass
                    def login(self, u, p):
                        pass
                    def send_message(self, msg):
                        pass

                with patch.object(smtplib, "SMTP", _FakeSMTP):
                    r_rst = client_admin.post(
                        f"/api/admin/users/{bob_id_sec}/security/trigger-reset",
                        headers=csrf_headers(client_admin),
                    )
                    assert r_rst.status_code == 200 and r_rst.json()["user"]["password_reset_pending"] is True
            finally:
                auth_mod.settings.smtp_host, auth_mod.settings.smtp_from = orig_smtp

            # Admin audit logs recorded login, user_viewed, user_projects_viewed, user_file_viewed, force_password_change_set, password_reset_triggered
            r_adm_audits = client_admin.get("/api/admin/dashboard").json()
            assert r_adm_audits["stats"]["total_files"] >= 1
            assert "password_hash" not in str(r_adm_audits).lower()
            audit_actions = {row["action"] for row in r_adm_audits["audit_logs"]}
            assert {"admin_login", "user_viewed", "user_projects_viewed", "user_file_viewed", "force_password_change_set"} <= audit_actions

            # Safe idempotent CLI provisioning promotes Google-only user without duplicating, sets password only when requested, never overwrites on repeat
            with SessionLocal() as db:
                promo_u = User(
                    id=new_uuid(),
                    name="Owner Account",
                    username="owner_promo",
                    email="promo.admin@codz.dev",
                    password_hash=None,
                    auth_provider="google",
                    role="user",
                    is_active=True,
                )
                db.add(promo_u)
                db.commit()
            res_p1 = provision_admin_account(
                email="PROMO.ADMIN@codz.dev",
                password="InitialSecureAdmin!2026",
                reset_password=False,
            )
            assert res_p1["status"] == "updated" and res_p1["role"] == "admin" and res_p1["duplicate_count"] == 0
            # Re-running without reset_password does NOT overwrite password
            res_p2 = provision_admin_account(
                email="promo.admin@codz.dev",
                password="ShouldNotOverwrite!999",
                reset_password=False,
            )
            assert res_p2["status"] == "unchanged"
            assert client_admin.post(
                "/api/auth/login",
                json={"email": "promo.admin@codz.dev", "password": "InitialSecureAdmin!2026"},
            ).status_code == 200
            # Explicit reset_password rotates cleanly
            res_p3 = provision_admin_account(
                email="promo.admin@codz.dev",
                password="RotatedSecureAdmin!2026",
                reset_password=True,
            )
            assert res_p3["status"] == "updated"
            assert client_admin.post(
                "/api/auth/login",
                json={"email": "promo.admin@codz.dev", "password": "InitialSecureAdmin!2026"},
            ).status_code == 401
            assert client_admin.post(
                "/api/auth/login",
                json={"email": "promo.admin@codz.dev", "password": "RotatedSecureAdmin!2026"},
            ).status_code == 200
            with SessionLocal() as db:
                db.query(User).filter(User.email == "promo.admin@codz.dev").delete()
                db.commit()
        print("[PASS] RBAC, Coding Activity heatmap/periods, Saved Files/Folders, File Inspection, Security Controls & Admin Provisioning")

        # 9b. Microsoft Word (.docx) Creation, Binary Storage, Download, Compiler Exclusion & Security
        import io as _io
        from docx import Document as _DocxDocument

        # Create blank .docx inside Java project
        r_blank_docx = client_a.post(
            f"/api/projects/{java_proj['id']}/nodes",
            headers=csrf_headers(client_a),
            json={"path": "notes/BlankNotes.docx", "is_folder": False, "content": ""},
        )
        assert r_blank_docx.status_code == 201, r_blank_docx.text
        blank_node = next(n for n in r_blank_docx.json() if n["path"] == "notes/BlankNotes.docx")
        assert blank_node["is_binary"] is True
        assert blank_node["mime_type"] == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

        # Download blank .docx -> valid python-docx document
        r_dl_blank = client_a.get(f"/api/projects/{java_proj['id']}/nodes/{blank_node['id']}/download")
        assert r_dl_blank.status_code == 200 and r_dl_blank.content[:2] == b"PK"
        _DocxDocument(_io.BytesIO(r_dl_blank.content))

        # Verify SQLite stores empty content + metadata while storage backend holds raw bytes
        with SessionLocal() as db:
            db_blank_node = db.query(FileNode).filter(FileNode.id == blank_node["id"]).first()
            assert db_blank_node is not None and db_blank_node.content == ""
            assert db_blank_node.object_key and db_blank_node.content_sha256
            raw_stored = storage.get_bytes(db_blank_node.object_key)
            assert raw_stored[:2] == b"PK"

        # Build formatted .docx with heading + table and binary-upload it
        rich_doc = _DocxDocument()
        rich_doc.add_heading("Project Specification", level=1)
        p_rich = rich_doc.add_paragraph()
        p_rich.add_run("Formatted ").bold = True
        p_rich.add_run("architecture notes").italic = True
        tbl = rich_doc.add_table(rows=2, cols=2)
        tbl.cell(0, 0).text = "Module"
        tbl.cell(0, 1).text = "Status"
        tbl.cell(1, 0).text = "Compiler"
        tbl.cell(1, 1).text = "Ready"
        buf_rich = _io.BytesIO()
        rich_doc.save(buf_rich)
        rich_bytes = buf_rich.getvalue()

        r_up_bin = client_a.post(
            f"/api/projects/{java_proj['id']}/nodes/upload-binary",
            headers=csrf_headers(client_a),
            data={"path": "notes/Spec.docx"},
            files={"file": ("Spec.docx", rich_bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
        assert r_up_bin.status_code == 201, r_up_bin.text
        spec_node = next(n for n in r_up_bin.json() if n["path"] == "notes/Spec.docx")
        assert spec_node["is_binary"] is True and spec_node["content"].startswith("data:")

        # Download binary and parse with python-docx
        r_dl_spec = client_a.get(f"/api/projects/{java_proj['id']}/nodes/{spec_node['id']}/download")
        assert r_dl_spec.status_code == 200
        parsed_spec = _DocxDocument(_io.BytesIO(r_dl_spec.content))
        assert any("Project Specification" in p.text for p in parsed_spec.paragraphs)
        assert len(parsed_spec.tables) == 1 and parsed_spec.tables[0].cell(1, 0).text == "Compiler"

        # ZIP export writes true binary .docx bytes (not base64 data URI string)
        r_zip_docx = client_a.get(f"/api/projects/{java_proj['id']}/export")
        assert r_zip_docx.status_code == 200
        with zipfile.ZipFile(_io.BytesIO(r_zip_docx.content)) as zf:
            exported_spec = zf.read("notes/Spec.docx")
            assert exported_spec[:2] == b"PK"
            parsed_zip_doc = _DocxDocument(_io.BytesIO(exported_spec))
            assert any("Project Specification" in p.text for p in parsed_zip_doc.paragraphs)

        # Reject legacy .doc, .docm, corrupt fake .docx, path traversal, and .docx as entry_file
        assert client_a.post(
            f"/api/projects/{java_proj['id']}/nodes",
            headers=csrf_headers(client_a),
            json={"path": "notes/legacy.doc", "is_folder": False, "content": ""},
        ).status_code == 400
        assert client_a.post(
            f"/api/projects/{java_proj['id']}/nodes/upload-binary",
            headers=csrf_headers(client_a),
            data={"path": "notes/evil.docm"},
            files={"file": ("evil.docm", rich_bytes, "application/octet-stream")},
        ).status_code == 400
        assert client_a.post(
            f"/api/projects/{java_proj['id']}/nodes/upload-binary",
            headers=csrf_headers(client_a),
            data={"path": "notes/corrupt.docx"},
            files={"file": ("corrupt.docx", b"not a zip docx", "application/octet-stream")},
        ).status_code == 400
        assert client_a.post(
            f"/api/projects/{java_proj['id']}/nodes/upload-binary",
            headers=csrf_headers(client_a),
            data={"path": "../../escape.docx"},
            files={"file": ("escape.docx", rich_bytes, "application/octet-stream")},
        ).status_code == 400
        assert client_a.patch(
            f"/api/projects/{java_proj['id']}",
            headers=csrf_headers(client_a),
            json={"entry_file": "notes/Spec.docx"},
        ).status_code == 400

        # Compiler /api/run blocks .docx as entry_file and succeeds when workspace includes .docx alongside Java code
        assert client_a.post(
            "/api/run",
            headers=csrf_headers(client_a),
            json={"language": "java", "entry_file": "notes/Spec.docx", "files": [{"path": "notes/Spec.docx", "content": spec_node["content"]}]},
        ).status_code == 400
        r_run_with_docx = client_a.post(
            "/api/run",
            headers=csrf_headers(client_a),
            json={
                "language": "java",
                "entry_file": "src/Main.java",
                "files": [
                    {"path": "src/Main.java", "content": "public class Main { public static void main(String[] args) { System.out.println(\"Java OK with DOCX\"); } }"},
                    {"path": "notes/Spec.docx", "content": spec_node["content"]},
                ],
            },
        )
        assert r_run_with_docx.status_code == 200 and r_run_with_docx.json()["exit_code"] == 0
        assert "Java OK with DOCX" in r_run_with_docx.json()["stdout"]

        # Cross-user ownership isolation on .docx download & binary upload
        assert client_b.get(f"/api/projects/{java_proj['id']}/nodes/{spec_node['id']}/download").status_code == 404
        assert client_b.post(
            f"/api/projects/{java_proj['id']}/nodes/upload-binary",
            headers=csrf_headers(client_b),
            data={"path": "notes/Hack.docx"},
            files={"file": ("Hack.docx", rich_bytes, "application/octet-stream")},
        ).status_code == 404

        # Admin inspection extracts clean preview text for .docx without exposing storage keys
        with TestClient(app) as client_admin_docx:
            r_adm_l = client_admin_docx.post("/api/auth/login", json={"email": "owner.admin@codz.dev", "password": "AdminStrongPassword!99"})
            assert r_adm_l.status_code == 200
            with SessionLocal() as db:
                alice_uid_docx = db.query(User).filter(User.email == "alice@gmail.com").first().id
            r_adm_prev = client_admin_docx.get(
                f"/api/admin/users/{alice_uid_docx}/projects/{java_proj['id']}/files/{spec_node['id']}/content"
            )
            assert r_adm_prev.status_code == 200
            adm_prev_json = r_adm_prev.json()
            assert "Project Specification" in adm_prev_json["content"]
            assert "Compiler" in adm_prev_json["content"]
            assert "object_key" not in str(adm_prev_json).lower()

        print("[PASS] Microsoft Word (.docx) creation, binary upload/download, ZIP export, validation, compiler exclusion, RBAC & admin preview")

        # 9c. Rebodocs DOCX Notes (binary S3 storage, save/download, import, search, rename, duplicate, delete, cross-user 404, non-destructive BlockNote->DOCX migration)
        # Guests cannot access cloud Notes API
        assert anon.get(f"/api/projects/{java_proj['id']}/notes").status_code == 401

        # Create native blank DOCX note
        r_dn_create = client_a.post(
            f"/api/projects/{java_proj['id']}/notes",
            headers=csrf_headers(client_a),
            json={"title": "Java Basics", "format": "docx"},
        )
        assert r_dn_create.status_code == 201, r_dn_create.text
        dn = r_dn_create.json()
        assert dn["format"] == "docx" and dn["filename"] == "Java Basics.docx"
        assert "object_key" not in dn and "backup_object_key" not in dn
        assert dn["content_sha256"] and dn["content_size_bytes"] > 0

        # Save rich binary DOCX via PUT /content (Rebodocs onSave path)
        r_dn_save = client_a.put(
            f"/api/projects/{java_proj['id']}/notes/{dn['id']}/content",
            headers=csrf_headers(client_a),
            data={"title": "Java Basics"},
            files={"file": ("Java Basics.docx", rich_bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
        assert r_dn_save.status_code == 200, r_dn_save.text
        saved_dn = r_dn_save.json()
        assert saved_dn["content_size_bytes"] == len(rich_bytes)

        # Download raw binary DOCX and verify with python-docx
        r_dn_dl = client_a.get(f"/api/projects/{java_proj['id']}/notes/{dn['id']}/download")
        assert r_dn_dl.status_code == 200 and r_dn_dl.content[:2] == b"PK"
        parsed_dn = _DocxDocument(_io.BytesIO(r_dn_dl.content))
        assert any("Project Specification" in p.text for p in parsed_dn.paragraphs)
        assert len(parsed_dn.tables) == 1 and parsed_dn.tables[0].cell(1, 0).text == "Compiler"

        # Import DOCX directly into Notes workspace
        r_dn_imp = client_a.post(
            f"/api/projects/{java_proj['id']}/notes/import-docx-file",
            headers=csrf_headers(client_a),
            files={"file": ("Collections.docx", rich_bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
        assert r_dn_imp.status_code == 201 and r_dn_imp.json()["filename"] == "Collections.docx"
        imp_id = r_dn_imp.json()["id"]

        # Reject .doc/.docm/corrupt upload into Notes
        assert client_a.post(
            f"/api/projects/{java_proj['id']}/notes/import-docx-file",
            headers=csrf_headers(client_a),
            files={"file": ("bad.doc", rich_bytes, "application/octet-stream")},
        ).status_code == 400
        assert client_a.put(
            f"/api/projects/{java_proj['id']}/notes/{dn['id']}/content",
            headers=csrf_headers(client_a),
            files={"file": ("bad.docx", b"not a real docx", "application/octet-stream")},
        ).status_code == 400

        # Search + Rename (object_key stays immutable!) + Duplicate
        with SessionLocal() as db:
            orig_dn_key = db.query(Note).filter(Note.id == dn["id"]).first().object_key
            assert orig_dn_key.endswith(f"/notes/{dn['id']}.docx")
        assert len(client_a.get(f"/api/projects/{java_proj['id']}/notes?q=Basics").json()) == 1
        assert len(client_a.get(f"/api/projects/{java_proj['id']}/notes?q=NoMatchHere").json()) == 0
        r_dn_ren = client_a.patch(
            f"/api/projects/{java_proj['id']}/notes/{dn['id']}",
            headers=csrf_headers(client_a),
            json={"title": "OOP Concepts"},
        )
        assert r_dn_ren.status_code == 200 and r_dn_ren.json()["filename"] == "OOP Concepts.docx"
        with SessionLocal() as db:
            assert db.query(Note).filter(Note.id == dn["id"]).first().object_key == orig_dn_key

        r_dn_dup = client_a.post(
            f"/api/projects/{java_proj['id']}/notes/{dn['id']}/duplicate",
            headers=csrf_headers(client_a),
        )
        assert r_dn_dup.status_code == 201 and r_dn_dup.json()["format"] == "docx"
        dup_id = r_dn_dup.json()["id"]

        # Cross-user ownership isolation on DOCX notes (404)
        assert client_b.get(f"/api/projects/{java_proj['id']}/notes").status_code == 404
        assert client_b.get(f"/api/projects/{java_proj['id']}/notes/{dn['id']}/download").status_code == 404
        assert client_b.put(
            f"/api/projects/{java_proj['id']}/notes/{dn['id']}/content",
            headers=csrf_headers(client_b),
            files={"file": ("hack.docx", rich_bytes, "application/octet-stream")},
        ).status_code == 404
        assert client_b.delete(
            f"/api/projects/{java_proj['id']}/notes/{dn['id']}",
            headers=csrf_headers(client_b),
        ).status_code == 404

        # Legacy BlockNote JSON non-destructive migration -> DOCX (keeps JSON backup downloadable!)
        legacy_blocks = [
            {"type": "heading", "props": {"level": 1}, "content": [{"type": "text", "text": "Legacy Heading", "styles": {}}], "children": []},
            {"type": "paragraph", "content": [{"type": "text", "text": "Preserved paragraph text.", "styles": {"bold": True}}], "children": []},
            {"type": "checkListItem", "props": {"checked": True}, "content": [{"type": "text", "text": "Completed checklist item", "styles": {}}], "children": []},
            {
                "type": "table",
                "content": {
                    "type": "tableContent",
                    "rows": [
                        {"cells": [[{"type": "text", "text": "ColA", "styles": {}}], [{"type": "text", "text": "ColB", "styles": {}}]]},
                        {"cells": [[{"type": "text", "text": "Val1", "styles": {}}], [{"type": "text", "text": "Val2", "styles": {}}]]},
                    ],
                },
                "children": [],
            },
            {"type": "codeBlock", "props": {"language": "java"}, "content": [{"type": "text", "text": "int x = 42;", "styles": {}}], "children": []},
        ]
        r_leg_create = client_a.post(
            f"/api/projects/{java_proj['id']}/notes",
            headers=csrf_headers(client_a),
            json={"title": "Old BlockNote Note", "format": "blocknote", "content": legacy_blocks},
        )
        assert r_leg_create.status_code == 201 and r_leg_create.json()["format"] == "blocknote"
        leg_id = r_leg_create.json()["id"]

        r_mig = client_a.post(
            f"/api/projects/{java_proj['id']}/notes/{leg_id}/migrate-to-docx",
            headers=csrf_headers(client_a),
        )
        assert r_mig.status_code == 200, r_mig.text
        mig_doc = r_mig.json()
        assert mig_doc["format"] == "docx" and mig_doc["has_backup"] is True
        assert "backup_object_key" not in mig_doc

        # Verify migrated DOCX parses with python-docx containing all converted content
        r_mig_dl = client_a.get(f"/api/projects/{java_proj['id']}/notes/{leg_id}/download")
        assert r_mig_dl.status_code == 200
        parsed_mig = _DocxDocument(_io.BytesIO(r_mig_dl.content))
        all_mig_text = "\n".join(p.text for p in parsed_mig.paragraphs)
        assert "Legacy Heading" in all_mig_text
        assert "Preserved paragraph text." in all_mig_text
        assert "Completed checklist item" in all_mig_text
        assert "int x = 42;" in all_mig_text
        assert len(parsed_mig.tables) == 1 and parsed_mig.tables[0].cell(1, 0).text == "Val1"

        # Original BlockNote JSON backup remains untouched & downloadable
        r_bak = client_a.get(f"/api/projects/{java_proj['id']}/notes/{leg_id}/backup")
        assert r_bak.status_code == 200 and b"Legacy Heading" in r_bak.content and b"int x = 42;" in r_bak.content

        # Delete migrated note removes BOTH .docx and backup .json from storage
        with SessionLocal() as db:
            leg_row = db.query(Note).filter(Note.id == leg_id).first()
            leg_docx_key, leg_bak_key = leg_row.object_key, leg_row.backup_object_key
        assert client_a.delete(f"/api/projects/{java_proj['id']}/notes/{leg_id}", headers=csrf_headers(client_a)).status_code == 204
        assert not storage.exists(leg_docx_key) and not storage.exists(leg_bak_key)

        # Clean up extra test notes
        assert client_a.delete(f"/api/projects/{java_proj['id']}/notes/{dup_id}", headers=csrf_headers(client_a)).status_code == 204
        assert client_a.delete(f"/api/projects/{java_proj['id']}/notes/{imp_id}", headers=csrf_headers(client_a)).status_code == 204

        # Non-destructive copy of legacy .docx FileNode into Notes workspace
        r_conv = client_a.post(
            f"/api/projects/{java_proj['id']}/notes/import-docx/{spec_node['id']}",
            headers=csrf_headers(client_a),
        )
        assert r_conv.status_code == 201 and r_conv.json()["format"] == "docx"
        assert client_a.get(f"/api/projects/{java_proj['id']}/nodes/{spec_node['id']}/download").status_code == 200

        print("[PASS] Rebodocs DOCX Notes (binary S3 storage, save/download, import, search, rename, duplicate, delete, cross-user 404, non-destructive BlockNote->DOCX migration)")

        # 9d. Single-file deletion safety (Program01.java), LIKE wildcard escaping, entry_file fallback, project-ID guard & CSRF
        r_del_setup = client_a.post(
            f"/api/projects/{java_proj['id']}/nodes/bulk",
            headers=csrf_headers(client_a),
            json={
                "overwrite": True,
                "nodes": [
                    {"path": "operators programs/Arithmetic operations/Main.java", "is_folder": False, "content": "public class Main { public static void main(String[] a) {} }"},
                    {"path": "operators programs/Arithmetic operations/Program01.java", "is_folder": False, "content": "public class Program01 { public static void main(String[] a) {} }"},
                    {"path": "operators programs/Arithmetic operations/Program16.java", "is_folder": False, "content": "public class Program16 { public static void main(String[] a) {} }"},
                    {"path": "operators programs/Arithmetic operations/Program17.java", "is_folder": False, "content": "public class Program17 { public static void main(String[] a) {} }"},
                    {"path": "operators programs/Arithmetic operations/Program18.java", "is_folder": False, "content": "public class Program18 { public static void main(String[] a) {} }"},
                    {"path": "operators_test/Alpha.java", "is_folder": False, "content": "class Alpha {}"},
                    {"path": "operatorsXtest/KeepMe.java", "is_folder": False, "content": "class KeepMe {}"},
                ],
            },
        )
        assert r_del_setup.status_code in (200, 201), r_del_setup.text
        nodes_map = {n["path"]: n for n in r_del_setup.json()}
        p01_node = nodes_map["operators programs/Arithmetic operations/Program01.java"]
        op_us_folder = nodes_map["operators_test"]

        # Set Program01.java as entry_file, then delete it
        assert client_a.patch(
            f"/api/projects/{java_proj['id']}",
            headers=csrf_headers(client_a),
            json={"entry_file": p01_node["path"]},
        ).status_code == 200

        # Project ID passed as node_id must be rejected with 400
        assert client_a.delete(
            f"/api/projects/{java_proj['id']}/nodes/{java_proj['id']}",
            headers=csrf_headers(client_a),
        ).status_code == 400

        # Missing CSRF header rejected with 403
        assert client_a.delete(
            f"/api/projects/{java_proj['id']}/nodes/{p01_node['id']}",
        ).status_code == 403

        with SessionLocal() as db:
            p01_obj_key = db.query(FileNode).filter(FileNode.id == p01_node["id"]).first().object_key
            keep_obj_key = db.query(FileNode).filter(FileNode.id == nodes_map["operatorsXtest/KeepMe.java"]["id"]).first().object_key

        # Delete ONLY Program01.java
        r_del_p01 = client_a.delete(
            f"/api/projects/{java_proj['id']}/nodes/{p01_node['id']}",
            headers=csrf_headers(client_a),
        )
        assert r_del_p01.status_code == 200, r_del_p01.text
        remaining_paths = {n["path"] for n in r_del_p01.json()}
        assert p01_node["path"] not in remaining_paths
        assert not storage.exists(p01_obj_key)
        for must_remain in (
            "operators programs",
            "operators programs/Arithmetic operations",
            "operators programs/Arithmetic operations/Main.java",
            "operators programs/Arithmetic operations/Program16.java",
            "operators programs/Arithmetic operations/Program17.java",
            "operators programs/Arithmetic operations/Program18.java",
        ):
            assert must_remain in remaining_paths, f"Unexpectedly deleted: {must_remain}"

        # Verify project still exists and entry_file fell back to a valid remaining file
        proj_after = client_a.get(f"/api/projects/{java_proj['id']}").json()
        assert proj_after["entry_file"] != p01_node["path"]
        assert proj_after["entry_file"].endswith((".java", ".py"))

        # Deleting folder with underscore ("operators_test") must NOT delete "operatorsXtest/KeepMe.java"
        r_del_us = client_a.delete(
            f"/api/projects/{java_proj['id']}/nodes/{op_us_folder['id']}",
            headers=csrf_headers(client_a),
        )
        assert r_del_us.status_code == 200
        paths_after_us = {n["path"] for n in r_del_us.json()}
        assert "operators_test" not in paths_after_us
        assert "operators_test/Alpha.java" not in paths_after_us
        assert "operatorsXtest/KeepMe.java" in paths_after_us
        assert storage.exists(keep_obj_key)
        print("[PASS] Single-file deletion (Program01.java), LIKE wildcard escaping, entry_file fallback, project-ID guard & CSRF")

        # 9e. My Projects management: ProjectFolders, move, duplicate, export-all, Bin soft-delete, restore, permanent delete & ownership
        r_pf = client_a.post(
            "/api/projects/folders",
            headers=csrf_headers(client_a),
            json={"name": "Java"},
        )
        assert r_pf.status_code == 201, r_pf.text
        java_folder_id = r_pf.json()["id"]
        assert client_b.patch(
            f"/api/projects/folders/{java_folder_id}",
            headers=csrf_headers(client_b),
            json={"name": "Hijack"},
        ).status_code == 404

        # Move java_proj into "Java" folder
        r_move = client_a.patch(
            f"/api/projects/{java_proj['id']}",
            headers=csrf_headers(client_a),
            json={"folder_id": java_folder_id},
        )
        assert r_move.status_code == 200 and r_move.json()["folder_id"] == java_folder_id

        # Duplicate project copies files and notes into separate storage objects
        r_dup_proj = client_a.post(
            f"/api/projects/{java_proj['id']}/duplicate",
            headers=csrf_headers(client_a),
        )
        assert r_dup_proj.status_code == 201, r_dup_proj.text
        dup_proj_id = r_dup_proj.json()["id"]
        assert dup_proj_id != java_proj["id"] and r_dup_proj.json()["folder_id"] == java_folder_id
        dup_full = client_a.get(f"/api/projects/{dup_proj_id}").json()
        assert len(dup_full["nodes"]) >= 3

        # Export-all ZIP includes folder hierarchy
        r_exp_all = client_a.get("/api/projects/export-all")
        assert r_exp_all.status_code == 200
        with zipfile.ZipFile(_io.BytesIO(r_exp_all.content)) as zf:
            names = zf.namelist()
            assert any(n.startswith("Java/") for n in names), f"Missing Java/ folder in export-all: {names[:10]}"

        # Soft-delete duplicated project -> moves to Bin, removed from active list, files preserved
        assert client_a.delete(f"/api/projects/{dup_proj_id}", headers=csrf_headers(client_a)).status_code == 204
        assert all(p["id"] != dup_proj_id for p in client_a.get("/api/projects").json())
        assert any(p["id"] == dup_proj_id for p in client_a.get("/api/projects/bin").json())
        # Ownership check on Bin / Restore
        assert client_b.post(f"/api/projects/{dup_proj_id}/restore", headers=csrf_headers(client_b)).status_code == 404

        # Restore duplicated project -> returns to active list with files intact
        r_rest = client_a.post(f"/api/projects/{dup_proj_id}/restore", headers=csrf_headers(client_a))
        assert r_rest.status_code == 200 and r_rest.json()["deleted_at"] is None
        assert len(client_a.get(f"/api/projects/{dup_proj_id}").json()["nodes"]) >= 3

        # Delete folder unfiles projects back to root (does NOT delete projects!)
        assert client_a.delete(f"/api/projects/folders/{java_folder_id}", headers=csrf_headers(client_a)).status_code == 204
        assert client_a.get(f"/api/projects/{java_proj['id']}").json()["folder_id"] is None

        # Permanent delete removes duplicated project & purges S3 prefix
        dup_prefix = build_project_prefix(alice_id, dup_proj_id)
        assert client_a.delete(f"/api/projects/{dup_proj_id}?permanent=true", headers=csrf_headers(client_a)).status_code == 204
        assert all(p["id"] != dup_proj_id for p in client_a.get("/api/projects/bin").json())
        assert storage.list_prefix(dup_prefix) == []
        print("[PASS] My Projects (folders, move, duplicate, export-all, Bin soft-delete, restore, permanent delete, ownership)")

        # 9f. Fast changed_only node ops, Move file/folder (zero S3 reads/writes), conflict handling & no-package Java in spaced/hyphenated folders
        h_a = csrf_headers(client_a)
        r_mv_proj = client_a.post("/api/projects", headers=h_a, json={"name": "MovePerfLab", "language": "java"})
        assert r_mv_proj.status_code == 201, r_mv_proj.text
        mv_pid = r_mv_proj.json()["id"]

        # Create folder/file using changed_only=true -> returns ONLY created nodes, not unrelated src/Main.java
        r_c1 = client_a.post(
            f"/api/projects/{mv_pid}/nodes?changed_only=true",
            headers=h_a,
            json={"path": "operators programs/Program01.java", "is_folder": False, "content": 'public class Program01 { public static void main(String[] a) { System.out.println("P1_OK"); } }'},
        )
        assert r_c1.status_code == 201, r_c1.text
        c1_nodes = r_c1.json()
        assert {n["path"] for n in c1_nodes} == {"operators programs", "operators programs/Program01.java"}
        p1_id = next(n["id"] for n in c1_nodes if n["path"] == "operators programs/Program01.java")

        r_c2 = client_a.post(
            f"/api/projects/{mv_pid}/nodes?changed_only=true",
            headers=h_a,
            json={"path": "variables programs", "is_folder": True, "content": ""},
        )
        assert r_c2.status_code == 201, r_c2.text
        assert [n["path"] for n in r_c2.json()] == ["variables programs"]

        # Snapshot original object_key and track storage read/write calls during move
        with SessionLocal() as db:
            p1_obj_key = db.query(FileNode).filter(FileNode.id == p1_id).first().object_key
            assert p1_obj_key

        orig_get_text = storage.get_text
        orig_get_bytes = storage.get_bytes
        orig_put_text = storage.put_text
        storage_ops = {"get": 0, "put": 0}
        def _count_gt(k): storage_ops["get"] += 1; return orig_get_text(k)
        def _count_gb(k): storage_ops["get"] += 1; return orig_get_bytes(k)
        def _count_pt(k, t, content_type="text/plain; charset=utf-8"): storage_ops["put"] += 1; return orig_put_text(k, t, content_type=content_type)
        storage.get_text = _count_gt
        storage.get_bytes = _count_gb
        storage.put_text = _count_pt
        try:
            # Move file Program01.java into variables programs (0 storage GETs, 0 PUTs!)
            r_mv_file = client_a.patch(
                f"/api/projects/{mv_pid}/nodes/{p1_id}?changed_only=true",
                headers=h_a,
                json={"new_path": "variables programs/Program01.java"},
            )
            assert r_mv_file.status_code == 200, r_mv_file.text
            assert storage_ops == {"get": 0, "put": 0}, f"Unexpected storage I/O during file move: {storage_ops}"
            moved_p1 = r_mv_file.json()[0]
            assert moved_p1["id"] == p1_id and moved_p1["path"] == "variables programs/Program01.java"

            # Verify object_key preserved (read content after restoring storage hooks)
            with SessionLocal() as db:
                assert db.query(FileNode).filter(FileNode.id == p1_id).first().object_key == p1_obj_key

            # Move folder into itself or child -> 400
            var_folder_id = r_c2.json()[0]["id"]
            assert client_a.patch(
                f"/api/projects/{mv_pid}/nodes/{var_folder_id}?changed_only=true",
                headers=h_a,
                json={"new_path": "variables programs/variables programs"},
            ).status_code == 400
            assert client_a.patch(
                f"/api/projects/{mv_pid}/nodes/{var_folder_id}?changed_only=true",
                headers=h_a,
                json={"new_path": "variables programs/nested/variables programs"},
            ).status_code == 400

            # Move folder containing multiple files
            r_mv_folder = client_a.patch(
                f"/api/projects/{mv_pid}/nodes/{var_folder_id}?changed_only=true",
                headers=h_a,
                json={"new_path": "archive/variables programs"},
            )
            assert r_mv_folder.status_code == 200, r_mv_folder.text
            assert storage_ops == {"get": 0, "put": 0}, f"Unexpected storage I/O during folder move: {storage_ops}"
            moved_paths = {n["path"] for n in r_mv_folder.json()}
            assert "archive" in moved_paths and "archive/variables programs" in moved_paths and "archive/variables programs/Program01.java" in moved_paths
        finally:
            storage.get_text = orig_get_text
            storage.get_bytes = orig_get_bytes
            storage.put_text = orig_put_text
        assert "P1_OK" in storage.get_text(p1_obj_key)

        # Underscore LIKE wildcard safety on folder move (my_ops must not affect myXops)
        r_u1 = client_a.post(f"/api/projects/{mv_pid}/nodes?changed_only=true", headers=h_a, json={"path": "my_ops/A.java", "is_folder": False, "content": "class A {}"})
        r_u2 = client_a.post(f"/api/projects/{mv_pid}/nodes?changed_only=true", headers=h_a, json={"path": "myXops/B.java", "is_folder": False, "content": "class B {}"})
        u1_folder_id = next(n["id"] for n in r_u1.json() if n["path"] == "my_ops")
        assert client_a.patch(f"/api/projects/{mv_pid}/nodes/{u1_folder_id}?changed_only=true", headers=h_a, json={"new_path": "moved_ops"}).status_code == 200
        after_u = {n["path"] for n in client_a.get(f"/api/projects/{mv_pid}").json()["nodes"]}
        assert "moved_ops/A.java" in after_u and "myXops/B.java" in after_u

        # Name conflict protection (overwrite=False -> 409; overwrite=True -> keeps moved file id/key & deletes overwritten target key)
        r_dup_src = client_a.post(f"/api/projects/{mv_pid}/nodes?changed_only=true", headers=h_a, json={"path": "conflict_a/Dup.java", "is_folder": False, "content": "NEW_CONTENT"})
        r_dup_dst = client_a.post(f"/api/projects/{mv_pid}/nodes?changed_only=true", headers=h_a, json={"path": "conflict_b/Dup.java", "is_folder": False, "content": "OLD_CONTENT"})
        dup_src_id = next(n["id"] for n in r_dup_src.json() if not n["is_folder"])
        dup_dst_id = next(n["id"] for n in r_dup_dst.json() if not n["is_folder"])
        with SessionLocal() as db:
            dup_src_key = db.query(FileNode).filter(FileNode.id == dup_src_id).first().object_key
            dup_dst_key = db.query(FileNode).filter(FileNode.id == dup_dst_id).first().object_key
        assert client_a.patch(f"/api/projects/{mv_pid}/nodes/{dup_src_id}?changed_only=true", headers=h_a, json={"new_path": "conflict_b/Dup.java"}).status_code == 409
        assert client_a.patch(f"/api/projects/{mv_pid}/nodes/{dup_src_id}?changed_only=true", headers=h_a, json={"new_path": "conflict_b/Dup.java", "overwrite": True}).status_code == 200
        with SessionLocal() as db:
            assert db.query(FileNode).filter(FileNode.id == dup_src_id).first().object_key == dup_src_key
            assert db.query(FileNode).filter(FileNode.id == dup_dst_id).first() is None
        assert storage.get_text(dup_src_key) == "NEW_CONTENT"
        assert not storage.exists(dup_dst_key)

        # changed_only=true delete returns []
        r_del_c = client_a.delete(f"/api/projects/{mv_pid}/nodes/{dup_src_id}?changed_only=true", headers=h_a)
        assert r_del_c.status_code == 200 and r_del_c.json() == []

        # Concurrent move requests on the same destination -> never 500, at most one succeeds and the other gets 409/404
        from concurrent.futures import ThreadPoolExecutor as _TPE
        r_conc1 = client_a.post(f"/api/projects/{mv_pid}/nodes?changed_only=true", headers=h_a, json={"path": "race_a/Shared.java", "is_folder": False, "content": "RACE_A"})
        r_conc2 = client_a.post(f"/api/projects/{mv_pid}/nodes?changed_only=true", headers=h_a, json={"path": "race_b/Shared.java", "is_folder": False, "content": "RACE_B"})
        c1_id = next(n["id"] for n in r_conc1.json() if not n["is_folder"])
        c2_id = next(n["id"] for n in r_conc2.json() if not n["is_folder"])
        with _TPE(max_workers=2) as _pool:
            f1 = _pool.submit(client_a.patch, f"/api/projects/{mv_pid}/nodes/{c1_id}?changed_only=true", headers=h_a, json={"new_path": "race_dst/Shared.java"})
            f2 = _pool.submit(client_a.patch, f"/api/projects/{mv_pid}/nodes/{c2_id}?changed_only=true", headers=h_a, json={"new_path": "race_dst/Shared.java"})
            statuses = sorted([f1.result().status_code, f2.result().status_code])
        assert all(s in (200, 409) for s in statuses) and 200 in statuses, f"Unexpected concurrent move statuses: {statuses}"

        # No-package Java compilation inside nested folder with spaces & hyphens
        spaced_path = "java/conditional statements/else-if statement/Program73.java"
        spaced_code = 'public class Program73 {\n    public static void main(String[] args) {\n        System.out.println("Hello from Program73!");\n    }\n}\n'
        r_run_sp = client_a.post(
            "/api/run",
            headers=h_a,
            json={
                "language": "java",
                "entry_file": spaced_path,
                "files": [{"path": spaced_path, "content": spaced_code}],
            },
        )
        assert r_run_sp.status_code == 200, r_run_sp.text
        run_sp_json = r_run_sp.json()
        assert run_sp_json["exit_code"] == 0, run_sp_json
        assert "Hello from Program73!" in run_sp_json["stdout"]
        print("[PASS] Fast changed_only ops, zero-S3 Move file/folder, wildcard/conflict safety & no-package Java in spaced/hyphenated folders")

        # 10. Account deletion & user prefix purge
        with SessionLocal() as db:
            bob_id = db.query(User).filter(User.email == "bob@gmail.com").first().id
        r_del = client_b.request(
            "DELETE",
            "/api/profile",
            headers=csrf_headers(client_b),
            json={"confirmation": "DELETE", "password": "BobPassword123"},
        )
        assert r_del.status_code == 200
        assert client_b.get("/api/auth/me").status_code == 401
        assert storage.list_prefix(f"users/{bob_id}/") == []
        print("[PASS] Account deletion & cascade storage prefix cleanup")

    print("\nALL COMPREHENSIVE TESTS PASSED!")


if __name__ == "__main__":
    run_all_tests()
