"""Amazon S3 StorageBackend using boto3's default AWS credential provider chain."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Optional

from .base import (
    StorageBackend,
    StorageConfigurationError,
    StorageError,
    StorageObjectNotFoundError,
    StoredObjectMetadata,
    compute_sha256_and_size,
)

logger = logging.getLogger("codz.storage.s3")


def _is_not_found_error(exc: Exception) -> bool:
    response = getattr(exc, "response", None) or {}
    err = response.get("Error") or {}
    code = str(err.get("Code", ""))
    status = (response.get("ResponseMetadata") or {}).get("HTTPStatusCode")
    return code in ("404", "NoSuchKey", "NotFound") or status == 404


class S3StorageBackend(StorageBackend):
    """Stores project files and backups in a private Amazon S3 bucket."""

    provider_name = "s3"

    def __init__(
        self,
        bucket: str,
        region: str,
        *,
        sse_algorithm: str = "AES256",
        kms_key_id: str = "",
        client: Any = None,
    ):
        self.bucket = (bucket or "").strip()
        self.region = (region or "").strip()
        self.sse_algorithm = (sse_algorithm or "AES256").strip()
        self.kms_key_id = (kms_key_id or "").strip()

        if not self.bucket:
            raise StorageConfigurationError("S3_BUCKET is required when STORAGE_PROVIDER=s3.")
        if not self.region:
            raise StorageConfigurationError("AWS_REGION is required when STORAGE_PROVIDER=s3.")

        if client is not None:
            self._client = client
            return

        try:
            import boto3
            from botocore.config import Config
        except ImportError as exc:
            raise StorageConfigurationError(
                "boto3 is required when STORAGE_PROVIDER=s3. Install backend dependencies via pip install -r requirements.txt."
            ) from exc

        cfg = Config(
            region_name=self.region,
            connect_timeout=5,
            read_timeout=15,
            retries={"max_attempts": 3, "mode": "standard"},
        )
        # Uses boto3 default credential chain (EC2 IAM instance role / env / profile).
        self._client = boto3.client("s3", region_name=self.region, config=cfg)

    def _put_sse_kwargs(self) -> dict[str, str]:
        kwargs: dict[str, str] = {}
        if self.sse_algorithm:
            kwargs["ServerSideEncryption"] = self.sse_algorithm
        if self.sse_algorithm == "aws:kms" and self.kms_key_id:
            kwargs["SSEKMSKeyId"] = self.kms_key_id
        return kwargs

    def put_bytes(
        self,
        key: str,
        data: bytes,
        content_type: str = "application/octet-stream",
    ) -> StoredObjectMetadata:
        clean_key = (key or "").lstrip("/")
        if not clean_key:
            raise StorageError("Object key cannot be empty")
        sha256_hex, size_bytes = compute_sha256_and_size(data)

        try:
            resp = self._client.put_object(
                Bucket=self.bucket,
                Key=clean_key,
                Body=data,
                ContentType=content_type,
                Metadata={"sha256": sha256_hex},
                **self._put_sse_kwargs(),
            )
        except Exception as exc:
            logger.error("S3 put_object failed for key=%s error=%s", clean_key, type(exc).__name__)
            raise StorageError(f"S3 upload failed ({type(exc).__name__}).") from exc

        etag = (resp.get("ETag") or "").strip('"') or None
        return StoredObjectMetadata(
            key=clean_key,
            size_bytes=size_bytes,
            sha256=sha256_hex,
            etag=etag,
            content_type=content_type,
            last_modified=datetime.now(timezone.utc),
            server_side_encryption=resp.get("ServerSideEncryption") or self.sse_algorithm,
        )

    def get_bytes(self, key: str) -> bytes:
        clean_key = (key or "").lstrip("/")
        try:
            resp = self._client.get_object(Bucket=self.bucket, Key=clean_key)
            body = resp["Body"]
            try:
                return body.read()
            finally:
                close_fn = getattr(body, "close", None)
                if callable(close_fn):
                    close_fn()
        except Exception as exc:
            if _is_not_found_error(exc):
                raise StorageObjectNotFoundError(f"Object not found in storage: {clean_key}") from exc
            logger.error("S3 get_object failed for key=%s error=%s", clean_key, type(exc).__name__)
            raise StorageError(f"S3 download failed ({type(exc).__name__}).") from exc

    def exists(self, key: str) -> bool:
        try:
            self.head(key)
            return True
        except StorageObjectNotFoundError:
            return False

    def head(self, key: str) -> StoredObjectMetadata:
        clean_key = (key or "").lstrip("/")
        try:
            resp = self._client.head_object(Bucket=self.bucket, Key=clean_key)
        except Exception as exc:
            if _is_not_found_error(exc):
                raise StorageObjectNotFoundError(f"Object not found in storage: {clean_key}") from exc
            logger.error("S3 head_object failed for key=%s error=%s", clean_key, type(exc).__name__)
            raise StorageError(f"S3 metadata lookup failed ({type(exc).__name__}).") from exc

        meta = resp.get("Metadata") or {}
        return StoredObjectMetadata(
            key=clean_key,
            size_bytes=int(resp.get("ContentLength") or 0),
            sha256=str(meta.get("sha256") or ""),
            etag=(resp.get("ETag") or "").strip('"') or None,
            content_type=str(resp.get("ContentType") or "application/octet-stream"),
            last_modified=resp.get("LastModified"),
            server_side_encryption=resp.get("ServerSideEncryption"),
        )

    def delete(self, key: str) -> None:
        clean_key = (key or "").lstrip("/")
        if not clean_key:
            return
        try:
            self._client.delete_object(Bucket=self.bucket, Key=clean_key)
        except Exception as exc:
            if _is_not_found_error(exc):
                return
            logger.error("S3 delete_object failed for key=%s error=%s", clean_key, type(exc).__name__)
            raise StorageError(f"S3 delete failed ({type(exc).__name__}).") from exc

    def delete_prefix(self, prefix: str) -> int:
        clean_prefix = (prefix or "").lstrip("/")
        if not clean_prefix:
            raise StorageError("Refusing to delete empty prefix")

        keys = self.list_prefix(clean_prefix)
        if not keys:
            return 0

        deleted_total = 0
        for i in range(0, len(keys), 1000):
            batch = keys[i : i + 1000]
            try:
                resp = self._client.delete_objects(
                    Bucket=self.bucket,
                    Delete={"Objects": [{"Key": k} for k in batch], "Quiet": False},
                )
                errors = resp.get("Errors") or []
                if errors:
                    raise StorageError(f"Failed deleting {len(errors)} S3 objects under prefix '{clean_prefix}'")
                deleted_total += len(resp.get("Deleted") or batch)
            except StorageError:
                raise
            except Exception as exc:
                logger.error("S3 delete_objects failed for prefix=%s error=%s", clean_prefix, type(exc).__name__)
                raise StorageError(f"S3 prefix delete failed ({type(exc).__name__}).") from exc
        return deleted_total

    def list_prefix(self, prefix: str) -> list[str]:
        clean_prefix = (prefix or "").lstrip("/")
        keys: list[str] = []
        continuation: Optional[str] = None
        try:
            while True:
                kwargs: dict[str, Any] = {"Bucket": self.bucket, "Prefix": clean_prefix}
                if continuation:
                    kwargs["ContinuationToken"] = continuation
                resp = self._client.list_objects_v2(**kwargs)
                for obj in resp.get("Contents") or []:
                    if obj.get("Key"):
                        keys.append(obj["Key"])
                if not resp.get("IsTruncated"):
                    break
                continuation = resp.get("NextContinuationToken")
            return keys
        except Exception as exc:
            logger.error("S3 list_objects_v2 failed for prefix=%s error=%s", clean_prefix, type(exc).__name__)
            raise StorageError(f"S3 list failed ({type(exc).__name__}).") from exc
