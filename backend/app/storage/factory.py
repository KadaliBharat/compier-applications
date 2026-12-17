"""Factory returning the configured StorageBackend."""

from __future__ import annotations

import threading
from typing import Optional

from ..config import get_settings
from .aws_s3 import S3StorageBackend
from .base import StorageBackend, StorageConfigurationError
from .local import LocalStorageBackend

_lock = threading.Lock()
_cached_signature: Optional[tuple] = None
_cached_backend: Optional[StorageBackend] = None


def reset_storage_backend_cache() -> None:
    """Reset cached storage instance (used by tests or after settings change)."""
    global _cached_signature, _cached_backend
    with _lock:
        _cached_signature = None
        _cached_backend = None


def get_storage_backend() -> StorageBackend:
    """Return configured StorageBackend; fails loudly if configuration is incomplete."""
    global _cached_signature, _cached_backend
    settings = get_settings()
    provider = (settings.storage_provider or "").strip().lower()
    signature = (
        provider,
        settings.storage_local_root.strip(),
        settings.aws_region.strip(),
        settings.s3_bucket.strip(),
        settings.s3_sse_algorithm.strip(),
        settings.s3_kms_key_id.strip(),
    )

    with _lock:
        if _cached_backend is not None and _cached_signature == signature:
            return _cached_backend

        if provider == "local":
            root = settings.storage_local_root.strip()
            if not root:
                raise StorageConfigurationError("STORAGE_LOCAL_ROOT cannot be empty when STORAGE_PROVIDER=local.")
            backend: StorageBackend = LocalStorageBackend(root)
        elif provider == "s3":
            backend = S3StorageBackend(
                bucket=settings.s3_bucket.strip(),
                region=settings.aws_region.strip(),
                sse_algorithm=settings.s3_sse_algorithm.strip() or "AES256",
                kms_key_id=settings.s3_kms_key_id.strip(),
            )
        else:
            raise StorageConfigurationError(
                f"Unsupported STORAGE_PROVIDER='{settings.storage_provider}'. "
                "Supported providers: 's3', 'local'. (To add 'azure', implement StorageBackend in storage/azure_blob.py.)"
            )

        _cached_signature = signature
        _cached_backend = backend
        return backend
