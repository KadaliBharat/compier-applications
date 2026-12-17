import asyncio
import os
import re
import shutil
import signal
import sys
import tempfile
import time
from pathlib import Path, PurePosixPath
from typing import Optional

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect, status

from .config import get_settings
from .schemas import SyncRunRequest

router = APIRouter(tags=["runner"])
settings = get_settings()

PACKAGE_RE = re.compile(r"^\s*package\s+([a-zA-Z_][\w.]*)\s*;", re.MULTILINE)
PUBLIC_CLASS_RE = re.compile(r"\bpublic\s+(?:final\s+|abstract\s+)?class\s+([A-Za-z_]\w*)")
ANY_CLASS_RE = re.compile(r"\bclass\s+([A-Za-z_]\w*)")
MAIN_METHOD_RE = re.compile(r"\bpublic\s+static\s+void\s+main\s*\(")


def _posix_preexec(max_cpu_sec: int, max_mem_mb: int, apply_as_limit: bool = True):
    """Apply OS-level resource limits on Linux (Azure Ubuntu VM) in a new process group."""
    def _preexec():
        os.setsid()
        if os.name != "posix":
            return
        try:
            import resource

            resource.setrlimit(resource.RLIMIT_CPU, (max_cpu_sec, max_cpu_sec))
            # Limit single file creation size to 16 MB
            resource.setrlimit(resource.RLIMIT_FSIZE, (16 * 1024 * 1024, 16 * 1024 * 1024))
            # Note: JVM reserves large virtual address space, so only cap RLIMIT_AS for Python
            if apply_as_limit:
                mem_bytes = max_mem_mb * 1024 * 1024
                resource.setrlimit(resource.RLIMIT_AS, (mem_bytes, mem_bytes))
        except Exception:
            pass

    return _preexec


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
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(item.get("content") or "", encoding="utf-8")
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

    # Fallback: prefer Main.java if it has main(), otherwise first file with main()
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
    py_exe = sys.executable or shutil.which("python3") or shutil.which("python")
    javac_exe = shutil.which("javac")
    java_exe = shutil.which("java")
    return py_exe, javac_exe, java_exe


@router.get("/api/runtime/info")
def runtime_info():
    py_exe, javac_exe, java_exe = _resolve_toolchain()
    return {
        "python_available": bool(py_exe),
        "java_available": bool(javac_exe and java_exe),
        "exec_timeout_sec": settings.exec_timeout_sec,
        "max_memory_mb": settings.max_memory_mb,
    }


@router.post("/api/run")
async def run_sync(body: SyncRunRequest):
    """REST fallback to compile and run code with pre-supplied stdin."""
    if not settings.allow_guest_execution:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Execution disabled")

    workdir = Path(tempfile.mkdtemp(prefix="codz_sync_"))
    started = time.perf_counter()
    try:
        _safe_write_files(workdir, [f.model_dump() for f in body.files])
        py_exe, javac_exe, java_exe = _resolve_toolchain()

        if body.language == "java":
            if not javac_exe or not java_exe:
                raise HTTPException(status_code=503, detail="Java JDK (javac/java) is not installed on this server")
            java_files = list(workdir.rglob("*.java"))
            if not java_files:
                return {"stdout": "", "stderr": "No .java files found in project.", "exit_code": 1, "duration_ms": 0}
            out_dir = workdir / "_out"
            out_dir.mkdir(exist_ok=True)
            targets, entry_path = _select_java_compile_targets(workdir, body.entry_file, java_files)
            rel_files = [jf.relative_to(workdir).as_posix() for jf in targets]
            comp = await asyncio.create_subprocess_exec(
                javac_exe, "-encoding", "UTF-8", "-d", "_out", *rel_files,
                cwd=str(workdir),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                preexec_fn=_posix_preexec(settings.compile_timeout_sec, 512, apply_as_limit=False) if os.name == "posix" else None,
            )
            try:
                c_out, c_err = await asyncio.wait_for(comp.communicate(), timeout=settings.compile_timeout_sec)
            except asyncio.TimeoutError:
                _kill_process_tree(comp)
                return {"stdout": "", "stderr": "Compilation timed out.", "exit_code": 124, "duration_ms": int((time.perf_counter() - started) * 1000)}

            if comp.returncode != 0 and entry_path and len(targets) > 1:
                # Fallback: compile only the active file if sibling practice files in the same folder conflict
                single_rel = entry_path.relative_to(workdir).as_posix()
                comp2 = await asyncio.create_subprocess_exec(
                    javac_exe, "-encoding", "UTF-8", "-d", "_out", single_rel,
                    cwd=str(workdir),
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    preexec_fn=_posix_preexec(settings.compile_timeout_sec, 512, apply_as_limit=False) if os.name == "posix" else None,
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

            cmd = [java_exe, f"-Xmx{settings.max_memory_mb}m", "-cp", "_out", main_cls]
            apply_as = False
        else:
            entry_rel = body.entry_file.replace("\\", "/").strip().strip("/")
            if not (workdir / entry_rel).exists():
                py_files = sorted(workdir.rglob("*.py"))
                if not py_files:
                    return {"stdout": "", "stderr": "No .py files found in project.", "exit_code": 1, "duration_ms": 0}
                entry_rel = py_files[0].relative_to(workdir).as_posix()
            cmd = [py_exe, "-u", entry_rel]
            apply_as = True

        env = os.environ.copy()
        env["PYTHONPATH"] = str(workdir)
        env["PYTHONIOENCODING"] = "utf-8"

        proc = await asyncio.create_subprocess_exec(
            *cmd,
            cwd=str(workdir),
            env=env,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            preexec_fn=_posix_preexec(settings.exec_timeout_sec, settings.max_memory_mb, apply_as_limit=apply_as) if os.name == "posix" else None,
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
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


@router.websocket("/ws/run")
async def ws_run(websocket: WebSocket):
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

        workdir = Path(tempfile.mkdtemp(prefix="codz_ws_"))
        try:
            _safe_write_files(workdir, files)
        except ValueError as exc:
            await send_evt("stderr", data=f"{exc}\n")
            await send_evt("exit", code=1, duration_ms=0)
            return

        py_exe, javac_exe, java_exe = _resolve_toolchain()
        started = time.perf_counter()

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

            comp = await asyncio.create_subprocess_exec(
                javac_exe, "-encoding", "UTF-8", "-d", "_out", *rel_files,
                cwd=str(workdir),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                preexec_fn=_posix_preexec(settings.compile_timeout_sec, 512, apply_as_limit=False) if os.name == "posix" else None,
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
                comp2 = await asyncio.create_subprocess_exec(
                    javac_exe, "-encoding", "UTF-8", "-d", "_out", single_rel,
                    cwd=str(workdir),
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    preexec_fn=_posix_preexec(settings.compile_timeout_sec, 512, apply_as_limit=False) if os.name == "posix" else None,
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

            main_cls, resolved_rel = _detect_java_main_class(workdir, entry_file, targets)
            if not main_cls:
                await send_evt("stderr", data="No Java class with public static void main(String[] args) found.\n")
                await send_evt("exit", code=1, duration_ms=int((time.perf_counter() - started) * 1000))
                return

            cmd = [java_exe, f"-Xmx{settings.max_memory_mb}m", "-cp", "_out", main_cls]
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

            cmd = [py_exe, "-u", entry_file]
            apply_as = True

        env = os.environ.copy()
        env["PYTHONPATH"] = str(workdir)
        env["PYTHONIOENCODING"] = "utf-8"

        await send_evt("status", state="running")
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            cwd=str(workdir),
            env=env,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            preexec_fn=_posix_preexec(settings.exec_timeout_sec, settings.max_memory_mb, apply_as_limit=apply_as) if os.name == "posix" else None,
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
