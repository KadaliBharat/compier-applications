import asyncio
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path, PurePosixPath
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect, status
from sqlalchemy.orm import Session

from .auth import _resolve_user_from_token, get_user_from_websocket
from .config import get_settings
from .database import SessionLocal
from .models import User
from .schemas import SyncRunRequest
from .security import check_rate_limit, verify_csrf

router = APIRouter(tags=["runner"])
settings = get_settings()

PACKAGE_RE = re.compile(r"^\s*package\s+([a-zA-Z_][\w.]*)\s*;", re.MULTILINE)
PUBLIC_CLASS_RE = re.compile(r"\bpublic\s+(?:final\s+|abstract\s+)?class\s+([A-Za-z_]\w*)")
ANY_CLASS_RE = re.compile(r"\bclass\s+([A-Za-z_]\w*)")
MAIN_METHOD_RE = re.compile(r"\bpublic\s+static\s+void\s+main\s*\(")

_CONCURRENCY_SEMAPHORE = asyncio.Semaphore(max(1, settings.max_concurrent_jobs))


class SandboxUnavailableError(RuntimeError):
    """Raised when required Linux execution isolation cannot be established."""


def _detect_sandbox_capability() -> dict:
    """Probe available Linux isolation mechanisms (bubblewrap, unprivileged runner user)."""
    bwrap_path = shutil.which("bwrap")
    prlimit_path = shutil.which("prlimit")
    runner_user_exists = False
    sudo_bwrap_ok = False

    if os.name == "posix":
        try:
            import pwd

            pwd.getpwnam(settings.sandbox_runner_user)
            runner_user_exists = True
        except KeyError:
            runner_user_exists = False

        if bwrap_path and runner_user_exists:
            sudo_exe = shutil.which("sudo")
            if sudo_exe:
                probe = subprocess.run(
                    [sudo_exe, "-n", "-u", settings.sandbox_runner_user, bwrap_path, "--version"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    timeout=3,
                )
                sudo_bwrap_ok = probe.returncode == 0

    return {
        "os": os.name,
        "bwrap_installed": bool(bwrap_path),
        "bwrap_path": bwrap_path,
        "prlimit_installed": bool(prlimit_path),
        "runner_user": settings.sandbox_runner_user,
        "runner_user_exists": runner_user_exists,
        "sudo_bwrap_ready": sudo_bwrap_ok,
        "strict_sandbox": settings.strict_sandbox,
    }


def _wrap_command_in_sandbox(
    inner_cmd: list[str],
    workdir: Path,
    timeout_sec: int,
    apply_as_limit: bool,
) -> tuple[list[str], dict[str, str], Optional[callable]]:
    """Build an isolated command line. Fails closed if strict_sandbox=True and isolation is missing."""
    if os.name != "posix":
        if settings.strict_sandbox:
            raise SandboxUnavailableError(
                "Strict Linux sandbox isolation is enabled, which requires a Linux host."
            )
        env = os.environ.copy()
        env["PYTHONPATH"] = str(workdir)
        env["PYTHONIOENCODING"] = "utf-8"
        return inner_cmd, env, None

    caps = _detect_sandbox_capability()
    use_bwrap = settings.sandbox_mode in ("auto", "bwrap") and caps["bwrap_installed"]

    if settings.strict_sandbox and not use_bwrap:
        raise SandboxUnavailableError(
            "Execution rejected: Linux bubblewrap (bwrap) sandbox is required but not installed."
        )

    if use_bwrap:
        bwrap = caps["bwrap_path"]
        # Map virtual workspace inside isolated filesystem
        ws_mount = "/workspace"
        mapped_cmd = [
            ws_mount if arg == str(workdir) else arg
            for arg in inner_cmd
        ]

        # Apply prlimit inside the sandbox so bwrap itself isn't constrained during setup
        prlimit_prefix: list[str] = []
        if caps["prlimit_installed"]:
            prlimit_prefix = [
                "prlimit",
                f"--cpu={timeout_sec}",
                f"--fsize={settings.max_file_size_mb * 1024 * 1024}",
                "--nofile=64",
            ]
            if apply_as_limit:
                prlimit_prefix.append(f"--as={settings.max_memory_mb * 1024 * 1024}")

        bwrap_cmd = [
            bwrap,
            "--unshare-all",
            "--die-with-parent",
            "--new-session",
            "--ro-bind", "/usr", "/usr",
            "--ro-bind", "/bin", "/bin",
            "--ro-bind", "/lib", "/lib",
            "--ro-bind-try", "/lib64", "/lib64",
            "--ro-bind-try", "/etc/alternatives", "/etc/alternatives",
            "--ro-bind-try", "/etc/java-21-openjdk", "/etc/java-21-openjdk",
            "--ro-bind-try", "/etc/ld.so.cache", "/etc/ld.so.cache",
            "--ro-bind-try", "/etc/ssl/certs", "/etc/ssl/certs",
            "--proc", "/proc",
            "--dev", "/dev",
            "--tmpfs", "/tmp",
            "--bind", str(workdir), ws_mount,
            "--chdir", ws_mount,
            "--clearenv",
            "--setenv", "PATH", "/usr/local/bin:/usr/bin:/bin",
            "--setenv", "HOME", ws_mount,
            "--setenv", "PYTHONPATH", ws_mount,
            "--setenv", "PYTHONIOENCODING", "utf-8",
            *prlimit_prefix,
            *mapped_cmd,
        ]

        if caps["sudo_bwrap_ready"]:
            # Ensure unprivileged sandbox user can read workspace files and write compiled .class outputs to _out
            os.chmod(workdir, 0o777)
            for item in workdir.rglob("*"):
                if item.is_dir():
                    os.chmod(item, 0o777)
                elif item.is_file():
                    os.chmod(item, 0o644)
            full_cmd = ["sudo", "-n", "-u", settings.sandbox_runner_user, *bwrap_cmd]
        else:
            if settings.strict_sandbox and caps["runner_user_exists"]:
                raise SandboxUnavailableError(
                    f"Execution rejected: cannot switch to unprivileged user '{settings.sandbox_runner_user}' for bwrap."
                )
            full_cmd = bwrap_cmd

        def _preexec():
            os.setsid()

        return full_cmd, os.environ.copy(), _preexec

    # Non-bwrap POSIX rlimit fallback (only allowed when strict_sandbox=False)
    def _rlimit_preexec():
        os.setsid()
        try:
            import resource

            resource.setrlimit(resource.RLIMIT_CPU, (timeout_sec, timeout_sec))
            fsize = settings.max_file_size_mb * 1024 * 1024
            resource.setrlimit(resource.RLIMIT_FSIZE, (fsize, fsize))
            resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))
            if apply_as_limit:
                mem_bytes = settings.max_memory_mb * 1024 * 1024
                resource.setrlimit(resource.RLIMIT_AS, (mem_bytes, mem_bytes))
        except Exception:
            pass

    env = {
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "HOME": str(workdir),
        "PYTHONPATH": str(workdir),
        "PYTHONIOENCODING": "utf-8",
    }
    return inner_cmd, env, _rlimit_preexec


def _kill_process_tree(proc: asyncio.subprocess.Process) -> None:
    if proc.returncode is not None:
        return
    try:
        if os.name == "posix":
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        else:
            proc.kill()
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def _safe_write_files(workdir: Path, files: list[dict]) -> list[Path]:
    total_size = 0
    written: list[Path] = []
    root = workdir.resolve()
    for item in files:
        raw_path = (item.get("path") or "").replace("\\", "/").strip().strip("/")
        if not raw_path:
            continue
        parts = [p for p in raw_path.split("/") if p]
        if not parts or any(p in (".", "..") for p in parts):
            raise ValueError(f"Unsafe file path: {raw_path}")
        dest = (root / PurePosixPath(*parts)).resolve()
        if not dest.is_relative_to(root):
            raise ValueError(f"Path traversal blocked: {raw_path}")
        content = item.get("content") or ""
        total_size += len(content.encode("utf-8", errors="replace"))
        if total_size > settings.max_payload_bytes:
            raise ValueError("Workspace payload exceeds 2 MB execution limit")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(content, encoding="utf-8")
        written.append(dest)
    return written


def _detect_java_main_class(workdir: Path, entry_file: str, java_files: list[Path]) -> tuple[Optional[str], Optional[str]]:
    """Determine the fully-qualified Java main class name and its relative path."""
    root = workdir.resolve()

    def _extract_fqn(path: Path) -> Optional[str]:
        try:
            src = path.read_text(encoding="utf-8", errors="replace")
        except Exception:
            return None
        pkg_match = PACKAGE_RE.search(src)
        cls_match = PUBLIC_CLASS_RE.search(src) or ANY_CLASS_RE.search(src)
        cls_name = cls_match.group(1) if cls_match else path.stem
        if pkg_match:
            return f"{pkg_match.group(1)}.{cls_name}"
        return cls_name

    def _has_main(path: Path) -> bool:
        try:
            return bool(MAIN_METHOD_RE.search(path.read_text(encoding="utf-8", errors="replace")))
        except Exception:
            return False

    norm_entry = entry_file.replace("\\", "/").strip().strip("/")
    entry_path = (root / norm_entry).resolve() if norm_entry else None
    if entry_path and entry_path.exists() and entry_path.suffix == ".java" and _has_main(entry_path):
        return _extract_fqn(entry_path), entry_path.relative_to(root).as_posix()

    sorted_java = sorted(java_files, key=lambda p: (0 if p.name == "Main.java" else 1, p.as_posix()))
    for jf in sorted_java:
        if _has_main(jf):
            return _extract_fqn(jf), jf.relative_to(root).as_posix()

    if entry_path and entry_path.exists() and entry_path.suffix == ".java":
        return _extract_fqn(entry_path), entry_path.relative_to(root).as_posix()
    if sorted_java:
        return _extract_fqn(sorted_java[0]), sorted_java[0].relative_to(root).as_posix()
    return None, None


def _select_java_compile_targets(workdir: Path, entry_file: str, all_java: list[Path]) -> tuple[list[Path], Optional[Path]]:
    """Scope javac targets so unrelated practice folders don't collide while preserving multi-file & packaged projects."""
    root = workdir.resolve()
    norm_entry = entry_file.replace("\\", "/").strip().strip("/")
    entry_path = (root / norm_entry).resolve() if norm_entry else None
    if entry_path and entry_path.exists() and entry_path.suffix == ".java":
        try:
            src = entry_path.read_text(encoding="utf-8", errors="replace")
        except Exception:
            src = ""
        if PACKAGE_RE.search(src):
            return all_java, entry_path
        same_dir = sorted(p for p in all_java if p.parent.resolve() == entry_path.parent)
        return (same_dir or [entry_path]), entry_path
    return all_java, None


def _resolve_toolchain() -> tuple[str, Optional[str], Optional[str]]:
    py_exe = shutil.which("python3") or sys.executable or shutil.which("python")
    javac_exe = shutil.which("javac")
    java_exe = shutil.which("java")
    return py_exe, javac_exe, java_exe


@router.get("/api/runtime/info")
def runtime_info():
    py_exe, javac_exe, java_exe = _resolve_toolchain()
    caps = _detect_sandbox_capability()
    return {
        "python_available": bool(py_exe),
        "java_available": bool(javac_exe and java_exe),
        "exec_timeout_sec": settings.exec_timeout_sec,
        "max_memory_mb": settings.max_memory_mb,
        "require_auth_for_execution": settings.require_auth_for_execution,
        "sandbox": {
            "os": caps["os"],
            "bwrap_installed": caps["bwrap_installed"],
            "sudo_bwrap_ready": caps["sudo_bwrap_ready"],
            "strict_sandbox": caps["strict_sandbox"],
        },
    }


@router.post("/api/run")
async def run_sync(
    body: SyncRunRequest,
    request: Request,
    _: None = Depends(verify_csrf),
):
    """REST execution endpoint (requires authenticated user when require_auth_for_execution=True)."""
    user_id: Optional[str] = None
    if settings.require_auth_for_execution:
        db = SessionLocal()
        try:
            auth_header = request.headers.get("authorization", "")
            token = request.cookies.get(settings.cookie_name)
            if not token and auth_header.lower().startswith("bearer "):
                token = auth_header[7:].strip()
            if not token:
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sign in to run code")
            user, _ = _resolve_user_from_token(token, db)
            user_id = user.id
        finally:
            db.close()
        check_rate_limit(f"exec:{user_id}", max_requests=30, window_seconds=60)

    workdir = Path(tempfile.mkdtemp(prefix="codz_sync_"))
    started = time.perf_counter()
    try:
        try:
            _safe_write_files(workdir, [f.model_dump() for f in body.files])
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        py_exe, javac_exe, java_exe = _resolve_toolchain()

        async with _CONCURRENCY_SEMAPHORE:
            if body.language == "java":
                if not javac_exe or not java_exe:
                    raise HTTPException(status_code=503, detail="Java JDK (javac/java) is not installed")
                java_files = list(workdir.rglob("*.java"))
                if not java_files:
                    return {"stdout": "", "stderr": "No .java files found in project.", "exit_code": 1, "duration_ms": 0}
                out_dir = workdir / "_out"
                out_dir.mkdir(exist_ok=True)
                targets, entry_path = _select_java_compile_targets(workdir, body.entry_file, java_files)
                rel_files = [jf.relative_to(workdir).as_posix() for jf in targets]

                comp_cmd, comp_env, comp_preexec = _wrap_command_in_sandbox(
                    [javac_exe, "-encoding", "UTF-8", "-d", "_out", *rel_files],
                    workdir,
                    settings.compile_timeout_sec,
                    apply_as_limit=False,
                )
                comp = await asyncio.create_subprocess_exec(
                    *comp_cmd,
                    cwd=str(workdir),
                    env=comp_env,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    preexec_fn=comp_preexec,
                )
                try:
                    c_out, c_err = await asyncio.wait_for(comp.communicate(), timeout=settings.compile_timeout_sec)
                except asyncio.TimeoutError:
                    _kill_process_tree(comp)
                    return {"stdout": "", "stderr": "Compilation timed out.", "exit_code": 124, "duration_ms": int((time.perf_counter() - started) * 1000)}

                if comp.returncode != 0 and entry_path and len(targets) > 1:
                    single_rel = entry_path.relative_to(workdir).as_posix()
                    comp2_cmd, comp2_env, comp2_preexec = _wrap_command_in_sandbox(
                        [javac_exe, "-encoding", "UTF-8", "-d", "_out", single_rel],
                        workdir,
                        settings.compile_timeout_sec,
                        apply_as_limit=False,
                    )
                    comp2 = await asyncio.create_subprocess_exec(
                        *comp2_cmd,
                        cwd=str(workdir),
                        env=comp2_env,
                        stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE,
                        preexec_fn=comp2_preexec,
                    )
                    c_out2, c_err2 = await asyncio.wait_for(comp2.communicate(), timeout=settings.compile_timeout_sec)
                    if comp2.returncode == 0:
                        comp, c_out, c_err = comp2, c_out2, c_err2
                        targets = [entry_path]

                if comp.returncode != 0:
                    return {
                        "stdout": c_out.decode("utf-8", errors="replace"),
                        "stderr": c_err.decode("utf-8", errors="replace"),
                        "exit_code": comp.returncode,
                        "duration_ms": int((time.perf_counter() - started) * 1000),
                    }

                main_cls, _ = _detect_java_main_class(workdir, body.entry_file, targets)
                if not main_cls:
                    return {"stdout": "", "stderr": "Could not find a Java class with main(String[] args).", "exit_code": 1, "duration_ms": 0}

                inner_cmd = [java_exe, f"-Xmx{settings.max_memory_mb}m", "-cp", "_out", main_cls]
                apply_as = False
            else:
                entry_rel = body.entry_file.replace("\\", "/").strip().strip("/")
                if not (workdir / entry_rel).exists():
                    py_files = sorted(workdir.rglob("*.py"))
                    if not py_files:
                        return {"stdout": "", "stderr": "No .py files found in project.", "exit_code": 1, "duration_ms": 0}
                    entry_rel = py_files[0].relative_to(workdir).as_posix()
                inner_cmd = [py_exe, "-u", entry_rel]
                apply_as = True

            run_cmd, run_env, run_preexec = _wrap_command_in_sandbox(
                inner_cmd, workdir, settings.exec_timeout_sec, apply_as_limit=apply_as
            )
            proc = await asyncio.create_subprocess_exec(
                *run_cmd,
                cwd=str(workdir),
                env=run_env,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                preexec_fn=run_preexec,
            )
            try:
                out_b, err_b = await asyncio.wait_for(
                    proc.communicate(input=(body.stdin or "").encode("utf-8")),
                    timeout=settings.exec_timeout_sec,
                )
            except asyncio.TimeoutError:
                _kill_process_tree(proc)
                return {
                    "stdout": "",
                    "stderr": f"Execution timed out after {settings.exec_timeout_sec}s.",
                    "exit_code": 124,
                    "duration_ms": int((time.perf_counter() - started) * 1000),
                }

            return {
                "stdout": out_b[: settings.max_output_bytes].decode("utf-8", errors="replace"),
                "stderr": err_b[: settings.max_output_bytes].decode("utf-8", errors="replace"),
                "exit_code": proc.returncode,
                "duration_ms": int((time.perf_counter() - started) * 1000),
            }
    except SandboxUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


@router.websocket("/ws/run")
async def ws_run(websocket: WebSocket):
    # Authenticate WebSocket before accepting execution requests
    user_id: Optional[str] = None
    if settings.require_auth_for_execution:
        db: Session = SessionLocal()
        try:
            user = get_user_from_websocket(websocket, db)
            user_id = user.id if user else None
        finally:
            db.close()
        if not user_id:
            await websocket.close(code=1008, reason="Authentication required to run code")
            return
        try:
            check_rate_limit(f"exec:{user_id}", max_requests=30, window_seconds=60)
        except HTTPException:
            await websocket.close(code=1008, reason="Execution rate limit exceeded")
            return

    await websocket.accept()
    workdir: Optional[Path] = None
    active_proc: Optional[asyncio.subprocess.Process] = None

    async def send_evt(evt_type: str, **payload):
        try:
            await websocket.send_json({"type": evt_type, **payload})
        except Exception:
            pass

    try:
        init_msg = await websocket.receive_json()
        if init_msg.get("type") != "start":
            await send_evt("stderr", data="Expected 'start' message.\n")
            await send_evt("exit", code=1, duration_ms=0)
            return

        language = init_msg.get("language", "python")
        entry_file = (init_msg.get("entry_file") or "").replace("\\", "/").strip().strip("/")
        files = init_msg.get("files") or []
        initial_stdin = init_msg.get("stdin") or ""

        if len(files) > 200:
            await send_evt("stderr", data="Too many files in workspace (max 200).\n")
            await send_evt("exit", code=1, duration_ms=0)
            return

        workdir = Path(tempfile.mkdtemp(prefix="codz_ws_"))
        try:
            _safe_write_files(workdir, files)
        except ValueError as exc:
            await send_evt("stderr", data=f"{exc}\n")
            await send_evt("exit", code=1, duration_ms=0)
            return

        py_exe, javac_exe, java_exe = _resolve_toolchain()
        started = time.perf_counter()

        async with _CONCURRENCY_SEMAPHORE:
            if language == "java":
                if not javac_exe or not java_exe:
                    await send_evt("stderr", data="Java JDK (javac/java) is not installed on this server.\n")
                    await send_evt("exit", code=1, duration_ms=0)
                    return

                java_files = sorted(workdir.rglob("*.java"))
                if not java_files:
                    await send_evt("stderr", data="No .java files found in workspace.\n")
                    await send_evt("exit", code=1, duration_ms=0)
                    return

                out_dir = workdir / "_out"
                out_dir.mkdir(exist_ok=True)
                targets, entry_path = _select_java_compile_targets(workdir, entry_file, java_files)
                rel_files = [jf.relative_to(workdir).as_posix() for jf in targets]

                await send_evt("status", state="compiling")

                comp_cmd, comp_env, comp_preexec = _wrap_command_in_sandbox(
                    [javac_exe, "-encoding", "UTF-8", "-d", "_out", *rel_files],
                    workdir,
                    settings.compile_timeout_sec,
                    apply_as_limit=False,
                )
                comp = await asyncio.create_subprocess_exec(
                    *comp_cmd,
                    cwd=str(workdir),
                    env=comp_env,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    preexec_fn=comp_preexec,
                )
                active_proc = comp
                try:
                    c_out, c_err = await asyncio.wait_for(comp.communicate(), timeout=settings.compile_timeout_sec)
                except asyncio.TimeoutError:
                    _kill_process_tree(comp)
                    await send_evt("stderr", data=f"\nCompilation timed out after {settings.compile_timeout_sec}s.\n")
                    await send_evt("exit", code=124, duration_ms=int((time.perf_counter() - started) * 1000))
                    return

                if comp.returncode != 0 and entry_path and len(targets) > 1:
                    single_rel = entry_path.relative_to(workdir).as_posix()
                    comp2_cmd, comp2_env, comp2_preexec = _wrap_command_in_sandbox(
                        [javac_exe, "-encoding", "UTF-8", "-d", "_out", single_rel],
                        workdir,
                        settings.compile_timeout_sec,
                        apply_as_limit=False,
                    )
                    comp2 = await asyncio.create_subprocess_exec(
                        *comp2_cmd,
                        cwd=str(workdir),
                        env=comp2_env,
                        stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE,
                        preexec_fn=comp2_preexec,
                    )
                    active_proc = comp2
                    c_out2, c_err2 = await asyncio.wait_for(comp2.communicate(), timeout=settings.compile_timeout_sec)
                    if comp2.returncode == 0:
                        comp, c_out, c_err = comp2, c_out2, c_err2
                        targets = [entry_path]

                if c_out:
                    await send_evt("stdout", data=c_out.decode("utf-8", errors="replace"))
                if c_err:
                    await send_evt("stderr", data=c_err.decode("utf-8", errors="replace"))

                if comp.returncode != 0:
                    await send_evt("exit", code=comp.returncode, duration_ms=int((time.perf_counter() - started) * 1000))
                    return

                main_cls, _ = _detect_java_main_class(workdir, entry_file, targets)
                if not main_cls:
                    await send_evt("stderr", data="No Java class with public static void main(String[] args) found.\n")
                    await send_evt("exit", code=1, duration_ms=int((time.perf_counter() - started) * 1000))
                    return

                inner_cmd = [java_exe, f"-Xmx{settings.max_memory_mb}m", "-cp", "_out", main_cls]
                apply_as = False
            else:
                if not py_exe:
                    await send_evt("stderr", data="Python 3 is not installed on this server.\n")
                    await send_evt("exit", code=1, duration_ms=0)
                    return

                target_path = workdir / entry_file if entry_file else None
                if not target_path or not target_path.exists() or target_path.suffix != ".py":
                    py_files = sorted(workdir.rglob("*.py"))
                    if not py_files:
                        await send_evt("stderr", data="No .py files found in workspace.\n")
                        await send_evt("exit", code=1, duration_ms=0)
                        return
                    entry_file = py_files[0].relative_to(workdir).as_posix()

                inner_cmd = [py_exe, "-u", entry_file]
                apply_as = True

            run_cmd, run_env, run_preexec = _wrap_command_in_sandbox(
                inner_cmd, workdir, settings.exec_timeout_sec, apply_as_limit=apply_as
            )

            await send_evt("status", state="running")
            proc = await asyncio.create_subprocess_exec(
                *run_cmd,
                cwd=str(workdir),
                env=run_env,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                preexec_fn=run_preexec,
            )
            active_proc = proc

            if initial_stdin and proc.stdin:
                data_str = initial_stdin if initial_stdin.endswith("\n") else initial_stdin + "\n"
                proc.stdin.write(data_str.encode("utf-8"))
                await proc.stdin.drain()

            total_bytes = 0
            output_truncated = False

            async def pump_stream(stream: Optional[asyncio.StreamReader], evt_name: str):
                nonlocal total_bytes, output_truncated
                if not stream:
                    return
                while True:
                    chunk = await stream.read(2048)
                    if not chunk:
                        break
                    if total_bytes < settings.max_output_bytes:
                        allowed = chunk[: settings.max_output_bytes - total_bytes]
                        total_bytes += len(allowed)
                        await send_evt(evt_name, data=allowed.decode("utf-8", errors="replace"))
                        if total_bytes >= settings.max_output_bytes and not output_truncated:
                            output_truncated = True
                            await send_evt("stderr", data="\n[Output truncated: 256 KB limit reached]\n")
                            _kill_process_tree(proc)
                            break

            async def listen_client():
                while proc.returncode is None:
                    try:
                        msg = await websocket.receive_json()
                    except WebSocketDisconnect:
                        _kill_process_tree(proc)
                        break
                    except Exception:
                        break

                    mtype = msg.get("type")
                    if mtype == "stdin" and proc.stdin and not proc.stdin.is_closing():
                        text = str(msg.get("data", ""))
                        proc.stdin.write(text.encode("utf-8"))
                        await proc.stdin.drain()
                    elif mtype == "eof" and proc.stdin and not proc.stdin.is_closing():
                        proc.stdin.close()
                    elif mtype == "kill":
                        await send_evt("system", data="\n[Process stopped by user]\n")
                        _kill_process_tree(proc)
                        break

            stdout_task = asyncio.create_task(pump_stream(proc.stdout, "stdout"))
            stderr_task = asyncio.create_task(pump_stream(proc.stderr, "stderr"))
            client_task = asyncio.create_task(listen_client())
            wait_task = asyncio.create_task(proc.wait())

            timed_out = False
            try:
                await asyncio.wait_for(wait_task, timeout=settings.exec_timeout_sec)
            except asyncio.TimeoutError:
                timed_out = True
                _kill_process_tree(proc)
                await proc.wait()
                await send_evt("stderr", data=f"\n[Execution timed out after {settings.exec_timeout_sec}s]\n")

            await asyncio.gather(stdout_task, stderr_task, return_exceptions=True)
            client_task.cancel()

            duration_ms = int((time.perf_counter() - started) * 1000)
            exit_code = 124 if timed_out else (proc.returncode if proc.returncode is not None else 0)
            await send_evt("exit", code=exit_code, duration_ms=duration_ms)

    except SandboxUnavailableError as exc:
        await send_evt("stderr", data=f"{exc}\n")
        await send_evt("exit", code=1, duration_ms=0)
    except WebSocketDisconnect:
        if active_proc:
            _kill_process_tree(active_proc)
    except Exception as exc:
        await send_evt("stderr", data=f"Runner error: {exc}\n")
        await send_evt("exit", code=1, duration_ms=0)
    finally:
        if active_proc and active_proc.returncode is None:
            _kill_process_tree(active_proc)
        if workdir:
            shutil.rmtree(workdir, ignore_errors=True)
