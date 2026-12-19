"""Cloud-neutral object storage abstraction layer for Codz."""

from .base import (
    StorageBackend,
    StorageConfigurationError,
    StorageError,
    StorageObjectNotFoundError,
    StoredObjectMetadata,
    build_backup_key,
    build_note_docx_object_key,
    build_note_object_key,
    build_object_key,
    build_project_prefix,
    build_user_prefix,
    compute_sha256_and_size,
)
from .factory import get_storage_backend, reset_storage_backend_cache
from .local import LocalStorageBackend
from .aws_s3 import S3StorageBackend

__all__ = [
    "StorageBackend",
    "StoredObjectMetadata",
    "StorageError",
    "StorageObjectNotFoundError",
    "StorageConfigurationError",
    "LocalStorageBackend",
    "S3StorageBackend",
    "build_note_docx_object_key",
    "build_note_object_key",
    "build_object_key",
    "build_project_prefix",
    "build_user_prefix",
    "build_backup_key",
    "compute_sha256_and_size",
    "get_storage_backend",
    "reset_storage_backend_cache",
]
