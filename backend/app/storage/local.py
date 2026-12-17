"""Local filesystem StorageBackend for development and automated tests."""

from __future__ import annotations

import os
import shutil
import tempfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

from .base import (
    StorageBackend,
    StorageError,
    StorageObjectNotFoundError,
    StoredObjectMetadata,
    compute_sha256_and_size,
)


class LocalStorageBackend(StorageBackend):
    """Stores objects atomically beneath a local root directory."""

    provider_name = "local"

    def __init__(self, root_dir: str | Path):
        self.root_dir = Path(root_dir).resolve()
        self.root_dir.mkdir(parents=True, exist_ok=True)

    def _resolve_safe_path(self, key: str) -> Path:
        norm = (key or "").replace("\\", "/").strip().lstrip("/")
        if not norm:
            raise StorageError("Object key cannot be empty")
        parts = [p for p in PurePosixPath(norm).parts if p]
        if not parts or any(p in (".", "..", "/") for p in parts):
            raise StorageError(f"Unsafe object key: {key}")
        target = (self.root_dir / Path(*parts)).resolve()
        if not target.is_relative_to(self.root_dir):
            raise StorageError(f"Path traversal blocked for key: {key}")
        return target

    def put_bytes(
        self,
        key: str,
        data: bytes,
        content_type: str = "application/octet-stream",
    ) -> StoredObjectMetadata:
        dest = self._resolve_safe_path(key)
        dest.parent.mkdir(parents=True, exist_ok=True)
        sha256_hex, size_bytes = compute_sha256_and_size(data)

        fd, tmp_name = tempfile.mkstemp(prefix=".codz_obj_", dir=str(dest.parent))
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp_name, dest)
        except Exception as exc:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise StorageError(f"Failed writing local object '{key}': {exc}") from exc

        return StoredObjectMetadata(
            key=key,
            size_bytes=size_bytes,
            sha256=sha256_hex,
            etag=sha256_hex,
            content_type=content_type,
            last_modified=datetime.now(timezone.utc),
        )

    def get_bytes(self, key: str) -> bytes:
        path = self._resolve_safe_path(key)
        if not path.is_file():
            raise StorageObjectNotFoundError(f"Object not found: {key}")
        try:
            return path.read_bytes()
        except OSError as exc:
            raise StorageError(f"Failed reading local object '{key}': {exc}") from exc

    def exists(self, key: str) -> bool:
        path = self._resolve_safe_path(key)
        return path.is_file()

    def head(self, key: str) -> StoredObjectMetadata:
        path = self._resolve_safe_path(key)
        if not path.is_file():
            raise StorageObjectNotFoundError(f"Object not found: {key}")
        data = path.read_bytes()
        sha256_hex, size_bytes = compute_sha256_and_size(data)
        st = path.stat()
        return StoredObjectMetadata(
            key=key,
            size_bytes=size_bytes,
            sha256=sha256_hex,
            etag=sha256_hex,
            last_modified=datetime.fromtimestamp(st.st_mtime, tz=timezone.utc),
        )

    def delete(self, key: str) -> None:
        path = self._resolve_safe_path(key)
        if path.is_file():
            path.unlink()
            self._prune_empty_parents(path.parent)

    def _prune_empty_parents(self, directory: Path) -> None:
        cur = directory
        while cur != self.root_dir and cur.is_relative_to(self.root_dir):
            try:
                cur.rmdir()
                cur = cur.parent
            except OSError:
                break

    def delete_prefix(self, prefix: str) -> int:
        norm = (prefix or "").replace("\\", "/").strip().strip("/")
        if not norm:
            raise StorageError("Refusing to delete empty prefix")
        target = self._resolve_safe_path(norm)
        deleted = 0
        if target.is_file():
            target.unlink()
            deleted = 1
        elif target.is_dir():
            for child in target.rglob("*"):
                if child.is_file():
                    deleted += 1
            shutil.rmtree(target, ignore_errors=False)
        else:
            # Handle partial filename prefixes inside a parent directory
            parent = target.parent
            if parent.is_dir():
                for child in list(parent.iterdir()):
                    rel = child.relative_to(self.root_dir).as_posix()
                    if rel.startswith(norm):
                        if child.is_dir():
                            deleted += sum(1 for c in child.rglob("*") if c.is_file())
                            shutil.rmtree(child, ignore_errors=False)
                        elif child.is_file():
                            child.unlink()
                            deleted += 1
        self._prune_empty_parents(target.parent)
        return deleted

    def list_prefix(self, prefix: str) -> list[str]:
        norm = (prefix or "").replace("\\", "/").strip().lstrip("/")
        if not norm:
            base = self.root_dir
            results = [p.relative_to(self.root_dir).as_posix() for p in base.rglob("*") if p.is_file()]
            return sorted(results)

        target = self._resolve_safe_path(norm.rstrip("/") or norm)
        results: list[str] = []
        if target.is_file():
            rel = target.relative_to(self.root_dir).as_posix()
            if rel.startswith(norm):
                results.append(rel)
        elif target.is_dir():
            for p in target.rglob("*"):
                if p.is_file():
                    rel = p.relative_to(self.root_dir).as_posix()
                    if rel.startswith(norm):
                        results.append(rel)
        elif target.parent.is_dir():
            for p in target.parent.rglob("*"):
                if p.is_file():
                    rel = p.relative_to(self.root_dir).as_posix()
                    if rel.startswith(norm):
                        results.append(rel)
        return sorted(results)
