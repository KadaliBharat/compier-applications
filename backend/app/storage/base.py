"""Cloud-neutral storage interface, key helpers, and error types.

Adding another cloud provider (for example, Azure Blob Storage) later:
1. Create ``backend/app/storage/azure_blob.py`` implementing ``StorageBackend``
   using ``azure.storage.blob.BlobServiceClient`` (via ``DefaultAzureCredential``
   or Managed Identity — never hardcoded secrets).
2. Add ``AZURE_STORAGE_ACCOUNT_URL`` / ``AZURE_STORAGE_CONTAINER`` settings in
   ``backend/app/config.py``.
3. Register ``STORAGE_PROVIDER=azure`` inside ``backend/app/storage/factory.py``.
No changes to ``projects.py``, ``models.py``, or frontend code are needed because
database ``object_key`` values are cloud-neutral paths without provider URLs.
"""

from __future__ import annotations

import hashlib
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime
from typing import Optional

_SAFE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9._-]+$")


class StorageError(RuntimeError):
    """Base error for object storage failures."""


class StorageObjectNotFoundError(StorageError):
    """Raised when a requested object key does not exist in storage."""


class StorageConfigurationError(StorageError):
    """Raised when the configured storage provider is invalid or incomplete."""


@dataclass(frozen=True)
class StoredObjectMetadata:
    key: str
    size_bytes: int
    sha256: str
    etag: Optional[str] = None
    content_type: str = "text/plain; charset=utf-8"
    last_modified: Optional[datetime] = None
    server_side_encryption: Optional[str] = None


def _validate_key_segment(value: str, label: str) -> str:
    cleaned = (value or "").strip()
    if not cleaned or not _SAFE_SEGMENT_RE.match(cleaned) or cleaned in (".", ".."):
        raise StorageError(f"Invalid storage key {label}")
    return cleaned


def build_object_key(user_id: str, project_id: str, node_id: str) -> str:
    """Build immutable, cloud-neutral key: users/{user_id}/projects/{project_id}/files/{node_id}."""
    uid = _validate_key_segment(user_id, "user_id")
    pid = _validate_key_segment(project_id, "project_id")
    nid = _validate_key_segment(node_id, "node_id")
    return f"users/{uid}/projects/{pid}/files/{nid}"


def build_note_object_key(user_id: str, project_id: str, note_id: str) -> str:
    """Build immutable, cloud-neutral key: users/{user_id}/projects/{project_id}/notes/{note_id}.json."""
    uid = _validate_key_segment(user_id, "user_id")
    pid = _validate_key_segment(project_id, "project_id")
    nid = _validate_key_segment(note_id, "note_id")
    return f"users/{uid}/projects/{pid}/notes/{nid}.json"


def build_note_docx_object_key(user_id: str, project_id: str, note_id: str) -> str:
    """Build immutable, cloud-neutral key: users/{user_id}/projects/{project_id}/notes/{note_id}.docx."""
    uid = _validate_key_segment(user_id, "user_id")
    pid = _validate_key_segment(project_id, "project_id")
    nid = _validate_key_segment(note_id, "note_id")
    return f"users/{uid}/projects/{pid}/notes/{nid}.docx"


def build_project_prefix(user_id: str, project_id: str) -> str:
    """Prefix covering all stored file objects belonging to one project."""
    uid = _validate_key_segment(user_id, "user_id")
    pid = _validate_key_segment(project_id, "project_id")
    return f"users/{uid}/projects/{pid}/"


def build_user_prefix(user_id: str) -> str:
    """Prefix covering all stored file objects belonging to one user."""
    uid = _validate_key_segment(user_id, "user_id")
    return f"users/{uid}/"


def build_backup_key(filename: str) -> str:
    """Build S3/object key under the dedicated backups/ prefix."""
    cleaned = _validate_key_segment(filename, "backup filename")
    return f"backups/{cleaned}"


def compute_sha256_and_size(content: str | bytes) -> tuple[str, int]:
    data = content.encode("utf-8") if isinstance(content, str) else content
    return hashlib.sha256(data).hexdigest(), len(data)


class StorageBackend(ABC):
    """Cloud-neutral interface implemented by AWS S3, Local FS, and future adapters."""

    provider_name: str = "base"

    @abstractmethod
    def put_bytes(
        self,
        key: str,
        data: bytes,
        content_type: str = "application/octet-stream",
    ) -> StoredObjectMetadata:
        """Upload raw bytes to ``key`` and return stored metadata."""

    def put_text(
        self,
        key: str,
        content: str,
        content_type: str = "text/plain; charset=utf-8",
    ) -> StoredObjectMetadata:
        """Upload UTF-8 text to ``key`` and return stored metadata."""
        return self.put_bytes(key, (content or "").encode("utf-8"), content_type=content_type)

    @abstractmethod
    def get_bytes(self, key: str) -> bytes:
        """Download raw bytes from ``key`` or raise StorageObjectNotFoundError."""

    def get_text(self, key: str) -> str:
        """Download UTF-8 text from ``key`` or raise StorageObjectNotFoundError."""
        return self.get_bytes(key).decode("utf-8", errors="replace")

    @abstractmethod
    def exists(self, key: str) -> bool:
        """Return True if ``key`` exists in storage."""

    @abstractmethod
    def head(self, key: str) -> StoredObjectMetadata:
        """Return metadata for ``key`` or raise StorageObjectNotFoundError."""

    @abstractmethod
    def delete(self, key: str) -> None:
        """Delete object at ``key`` (no-op if already absent)."""

    @abstractmethod
    def delete_prefix(self, prefix: str) -> int:
        """Delete all objects whose key starts with ``prefix``. Return deleted count."""

    @abstractmethod
    def list_prefix(self, prefix: str) -> list[str]:
        """List object keys starting with ``prefix``."""
