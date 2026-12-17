from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Codz Online Compiler"
    app_env: str = "development"  # development | production
    secret_key: str = "dev-only-insecure-secret-key-change-before-production-32bytes"
    algorithm: str = "HS256"
    access_token_expire_minutes: int = 60 * 24 * 7  # 7 days

    # Cookie & CSRF settings
    cookie_name: str = "codz_session"
    csrf_cookie_name: str = "codz_csrf"
    cookie_secure: bool = False  # Set true when serving over HTTPS
    cookie_samesite: str = "lax"

    database_url: str = "sqlite:///./data/codz.db"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000"

    # Execution sandbox settings
    exec_timeout_sec: int = 12
    compile_timeout_sec: int = 15
    max_output_bytes: int = 262144  # 256 KB
    max_memory_mb: int = 256
    max_processes: int = 24
    max_file_size_mb: int = 8
    max_concurrent_jobs: int = 3
    max_concurrent_guest_jobs: int = 1
    max_payload_bytes: int = 2 * 1024 * 1024  # 2 MB workspace payload
    exec_rate_limit_per_min: int = 30
    guest_exec_rate_limit_per_min: int = 12
    allow_guest_execution: bool = True
    require_auth_for_execution: bool = False
    strict_sandbox: bool = False  # Set true on Linux production EC2 (enforces bwrap + unprivileged runner)
    sandbox_mode: str = "auto"  # auto | bwrap | rlimit
    sandbox_runner_user: str = "codzrunner"

    # Optional SMTP for Email Verification & Password Reset
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = "noreply@codz.local"
    smtp_use_tls: bool = True

    # Google OAuth 2.0 (optional)
    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = "http://localhost:8000/api/auth/google/callback"
    frontend_url: str = "http://localhost:5173"

    # Object Storage (AWS S3 in production via EC2 IAM role; local FS in dev/test)
    storage_provider: str = "local"  # local | s3
    storage_local_root: str = "./data/object-storage"
    aws_region: str = "ap-south-1"
    s3_bucket: str = ""
    s3_sse_algorithm: str = "AES256"
    s3_kms_key_id: str = ""

    # Server-Side Admin Bootstrap (idempotent on startup; never exposed via API)
    bootstrap_admin_email: str = ""
    bootstrap_admin_password: str = ""
    bootstrap_admin_name: str = "Platform Admin"

    model_config = SettingsConfigDict(
        env_file=str(Path(__file__).resolve().parent.parent / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def guest_execution_enabled(self) -> bool:
        return bool(self.allow_guest_execution and not self.require_auth_for_execution)

    @property
    def google_oauth_enabled(self) -> bool:
        return bool(
            self.google_client_id.strip()
            and self.google_client_secret.strip()
            and self.google_redirect_uri.strip()
        )

    @property
    def smtp_enabled(self) -> bool:
        return bool(self.smtp_host.strip() and self.smtp_from.strip())

    def validate_production_security(self) -> None:
        placeholder_tokens = (
            "replace_with",
            "your_bucket",
            "your_private_codz",
            "your_ec2_public_ip",
            "your_domain",
            "yourdomain.com",
            "your_client_id",
            "your_client_secret",
            "changeme",
            "<your_",
        )

        def _has_placeholder(val: str) -> bool:
            low = (val or "").strip().lower()
            return any(tok in low for tok in placeholder_tokens)

        provider = (self.storage_provider or "").strip().lower()
        if provider == "s3":
            if (
                not self.s3_bucket.strip()
                or not self.aws_region.strip()
                or _has_placeholder(self.s3_bucket)
                or _has_placeholder(self.aws_region)
            ):
                raise RuntimeError(
                    "FATAL: Valid non-placeholder S3_BUCKET and AWS_REGION must be configured when STORAGE_PROVIDER=s3."
                )
        elif provider == "local":
            if not self.storage_local_root.strip():
                raise RuntimeError("FATAL: STORAGE_LOCAL_ROOT cannot be empty when STORAGE_PROVIDER=local.")
        else:
            raise RuntimeError(f"FATAL: Unsupported STORAGE_PROVIDER='{self.storage_provider}'.")

        if self.app_env.lower() == "production":
            if (
                not self.secret_key
                or len(self.secret_key.strip()) < 32
                or "change" in self.secret_key.lower()
                or "dev-only" in self.secret_key.lower()
                or _has_placeholder(self.secret_key)
            ):
                raise RuntimeError(
                    "FATAL: SECRET_KEY must be at least 32 random characters with no placeholders in production."
                )
            for field_name, field_val in (
                ("CORS_ORIGINS", self.cors_origins),
                ("FRONTEND_URL", self.frontend_url),
                ("GOOGLE_REDIRECT_URI", self.google_redirect_uri),
                ("GOOGLE_CLIENT_ID", self.google_client_id),
                ("GOOGLE_CLIENT_SECRET", self.google_client_secret),
                ("SMTP_FROM", self.smtp_from),
            ):
                if field_val and _has_placeholder(field_val):
                    raise RuntimeError(
                        f"FATAL: {field_name} contains an example/placeholder value in production."
                    )


@lru_cache
def get_settings() -> Settings:
    return Settings()
