"""End-to-end verification tests for Codz backend APIs, file/folder CRUD, and Java/Python WebSocket runner."""
import io
import os
import tempfile
import zipfile
from pathlib import Path

# Use an isolated temporary SQLite database for tests
_tmp_db = Path(tempfile.mkdtemp(prefix="codz_test_db_")) / "test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp_db.as_posix()}"
os.environ["SECRET_KEY"] = "test-secret-key"

from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402
from app.templates import JAVA_STARTER_FILES, PYTHON_STARTER_FILES  # noqa: E402


def run_tests():
    with TestClient(app) as client:
        # 1. Health & Runtime info
        r = client.get("/api/health")
        assert r.status_code == 200 and r.json()["status"] == "ok", r.text

        r = client.get("/api/runtime/info")
        assert r.status_code == 200
        info = r.json()
        print("Runtime info:", info)
        assert info["python_available"] is True, "Python runtime not detected"
        assert info["java_available"] is True, "Java JDK not detected"

        # 2. Email + Password registration & login
        r = client.post(
            "/api/auth/register",
            json={
                "name": "Bharat Test",
                "email": "bharat@gmail.com",
                "password": "password123",
                "profession": "CS Student",
            },
        )
        assert r.status_code == 201, r.text
        email_token = r.json()["access_token"]
        assert r.json()["user"]["auth_provider"] == "email"

        r = client.post(
            "/api/auth/login",
            json={"email": "bharat@gmail.com", "password": "password123"},
        )
        assert r.status_code == 200, r.text

        # 3. Quick Account WITHOUT email or password
        r = client.post(
            "/api/auth/quick-register",
            json={"name": "Quick Learner", "username": "quick_coder", "profession": "Beginner"},
        )
        assert r.status_code == 201, r.text
        quick_data = r.json()
        assert quick_data["user"]["email"] is None
        assert quick_data["user"]["auth_provider"] == "quick"

        r = client.post("/api/auth/quick-login", json={"username": "quick_coder"})
        assert r.status_code == 200, r.text
        quick_token = r.json()["access_token"]

        # Verify quick account can later upgrade with email + password
        r = client.post(
            "/api/auth/upgrade",
            headers={"Authorization": f"Bearer {quick_token}"},
            json={"email": "upgraded@gmail.com", "password": "newpassword123"},
        )
        assert r.status_code == 200 and r.json()["email"] == "upgraded@gmail.com", r.text

        # 4. Projects & Nested Files/Folders CRUD
        headers = {"Authorization": f"Bearer {email_token}"}
        r = client.get("/api/projects", headers=headers)
        assert r.status_code == 200
        projects = r.json()
        assert len(projects) == 2
        java_proj = next(p for p in projects if p["language"] == "java")
        py_proj = next(p for p in projects if p["language"] == "python")

        # Create nested file -> auto-creates intermediate folders
        r = client.post(
            f"/api/projects/{java_proj['id']}/nodes",
            headers=headers,
            json={"path": "algorithms/sorting/QuickSort.java", "is_folder": False, "content": "class QuickSort {}"},
        )
        assert r.status_code == 201, r.text
        paths = {n["path"]: n for n in r.json()}
        assert "algorithms" in paths and paths["algorithms"]["is_folder"] is True
        assert "algorithms/sorting" in paths and paths["algorithms/sorting"]["is_folder"] is True
        assert "algorithms/sorting/QuickSort.java" in paths

        # Rename folder 'algorithms' -> 'dsa'
        algo_id = paths["algorithms"]["id"]
        r = client.patch(
            f"/api/projects/{java_proj['id']}/nodes/{algo_id}",
            headers=headers,
            json={"new_path": "dsa"},
        )
        assert r.status_code == 200, r.text
        renamed_paths = {n["path"] for n in r.json()}
        assert "dsa/sorting/QuickSort.java" in renamed_paths
        assert "algorithms/sorting/QuickSort.java" not in renamed_paths

        # Delete folder 'dsa' -> deletes descendants
        dsa_id = next(n["id"] for n in r.json() if n["path"] == "dsa")
        r = client.delete(f"/api/projects/{java_proj['id']}/nodes/{dsa_id}", headers=headers)
        assert r.status_code == 200, r.text
        assert all(not n["path"].startswith("dsa") for n in r.json())

        # ZIP export
        r = client.get(f"/api/projects/{py_proj['id']}/export", headers=headers)
        assert r.status_code == 200
        with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
            assert "main.py" in zf.namelist()
            assert "utils/math_helpers.py" in zf.namelist()

        # 5. WebSocket Python multi-folder execution + interactive stdin
        with client.websocket_connect("/ws/run") as ws:
            ws.send_json(
                {
                    "type": "start",
                    "language": "python",
                    "entry_file": "main.py",
                    "files": [f for f in PYTHON_STARTER_FILES if not f["is_folder"]],
                    "stdin": "",
                }
            )
            output = []
            sent_input = False
            while True:
                msg = ws.receive_json()
                if msg["type"] in ("stdout", "stderr", "system"):
                    output.append(msg["data"])
                    if not sent_input and "What is your name?" in "".join(output):
                        ws.send_json({"type": "stdin", "data": "Bharat\n"})
                        sent_input = True
                elif msg["type"] == "exit":
                    assert msg["code"] == 0, f"Python exited with {msg['code']}: {''.join(output)}"
                    break
            full_py_out = "".join(output)
            assert "Hello, Bharat!" in full_py_out, full_py_out
            assert "[0, 1, 1, 2, 3, 5, 8, 13]" in full_py_out, full_py_out
            print("Python WebSocket test PASSED!")

        # 6. WebSocket Java multi-file compilation & execution + interactive stdin
        with client.websocket_connect("/ws/run") as ws:
            ws.send_json(
                {
                    "type": "start",
                    "language": "java",
                    "entry_file": "src/Main.java",
                    "files": [f for f in JAVA_STARTER_FILES if not f["is_folder"]],
                    "stdin": "",
                }
            )
            output = []
            sent_input = False
            while True:
                msg = ws.receive_json()
                if msg["type"] in ("stdout", "stderr", "system"):
                    output.append(msg["data"])
                    if not sent_input and "factorial:" in "".join(output):
                        ws.send_json({"type": "stdin", "data": "6\n"})
                        sent_input = True
                elif msg["type"] == "exit":
                    assert msg["code"] == 0, f"Java exited with {msg['code']}: {''.join(output)}"
                    break
            full_java_out = "".join(output)
            assert "Hello, Codz Learner!" in full_java_out, full_java_out
            assert "6! = 720" in full_java_out, full_java_out
            print("Java WebSocket test PASSED!")

        # 7. SPA serving check (since frontend/dist was built)
        r = client.get("/")
        assert r.status_code == 200 and "Codz" in r.text, "Frontend SPA index.html not served"
        print("SPA serving test PASSED!")

    print("\nALL E2E TESTS PASSED!")


if __name__ == "__main__":
    run_tests()
