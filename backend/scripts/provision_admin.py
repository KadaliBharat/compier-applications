"""One-time / idempotent server-side administrator provisioning script for Codz.

Usage (on EC2 inside /opt/codz-compiler/backend as www-data):
  # Provision or promote admin cleanly without touching existing password:
  .venv/bin/python -m scripts.provision_admin --email bharat.sai.ram.kadali01@gmail.com

  # Provision or promote AND set/rotate a new password interactively (hidden prompt):
  .venv/bin/python -m scripts.provision_admin --email bharat.sai.ram.kadali01@gmail.com --reset-password

Never hardcode passwords or pass them on the shell command line where shell history records them.
"""

import argparse
import getpass
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

# Allow running either via `python -m scripts.provision_admin` or `python scripts/provision_admin.py`
_BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from sqlalchemy import func  # noqa: E402

from app.auth import (  # noqa: E402
    hash_password,
    record_admin_audit,
    seed_starter_projects,
    unique_username,
)
from app.config import get_settings  # noqa: E402
from app.database import Base, SessionLocal, engine, run_safe_migrations  # noqa: E402
from app.models import User, UserSession  # noqa: E402
from app.security import log_activity  # noqa: E402


def _prompt_password() -> str:
    pw1 = getpass.getpass("Enter new Codz administrator password (min 8 chars): ")
    if len(pw1) < 8:
        raise ValueError("Administrator password must be at least 8 characters.")
    pw2 = getpass.getpass("Confirm administrator password: ")
    if pw1 != pw2:
        raise ValueError("Passwords do not match.")
    return pw1


def provision_admin_account(
    *,
    email: str,
    name: str = "Platform Admin",
    password: str | None = None,
    reset_password: bool = False,
) -> dict[str, object]:
    """Idempotently provision or promote a single verified administrator account.

    - Never creates duplicate accounts for an email.
    - Never overwrites an existing admin password unless reset_password=True or password_hash is empty.
    - Never returns or logs raw passwords or hashes.
    """
    normalized_email = (email or "").strip().lower()
    if not normalized_email or "@" not in normalized_email:
        raise ValueError("A valid administrator email address is required.")

    Base.metadata.create_all(bind=engine)
    run_safe_migrations(engine)

    now = datetime.now(timezone.utc)
    sess = SessionLocal()
    try:
        matches = (
            sess.query(User)
            .filter(func.lower(User.email) == normalized_email)
            .order_by(User.created_at.asc())
            .all()
        )
        if matches:
            target = next((u for u in matches if (u.role or "user") == "admin"), matches[0])
            action_taken = "unchanged"
            changes: list[str] = []

            if (target.email or "") != normalized_email and not any(
                u.id != target.id and u.email == normalized_email for u in matches
            ):
                target.email = normalized_email
                changes.append("normalized_email")
            if (target.role or "user") != "admin":
                target.role = "admin"
                changes.append("promoted_to_admin")
            if not target.is_active:
                target.is_active = True
                changes.append("activated")
            if not target.email_verified:
                target.email_verified = True
                changes.append("verified_email")

            needs_password = not target.password_hash or reset_password
            if needs_password:
                if not password or len(password) < 8:
                    raise ValueError(
                        "A valid password (>= 8 characters) is required when setting or resetting the admin password."
                    )
                target.password_hash = hash_password(password)
                target.password_changed_at = now
                target.must_change_password = False
                if target.auth_provider == "google":
                    target.auth_provider = "email"
                sess.query(UserSession).filter(
                    UserSession.user_id == target.id,
                    UserSession.revoked_at.is_(None),
                ).update({"revoked_at": now}, synchronize_session=False)
                changes.append("password_set")

            if changes:
                target.updated_at = now
                log_activity(sess, target.id, "admin_bootstrapped", f"Admin provisioned ({', '.join(changes)})")
                record_admin_audit(
                    sess,
                    admin_user=None,
                    action="admin_provisioned",
                    target_user=target,
                    details=f"Provisioned admin @{target.username}: {', '.join(changes)}",
                    ip_address="localhost-cli",
                )
                sess.commit()
                action_taken = "updated"

            return {
                "status": action_taken,
                "user_id": target.id,
                "username": target.username,
                "email": target.email,
                "role": target.role,
                "is_active": bool(target.is_active),
                "duplicate_count": max(0, len(matches) - 1),
            }

        if not password or len(password) < 8:
            raise ValueError("A password (>= 8 characters) is required when creating a new admin account.")

        clean_name = (name or "Platform Admin").strip()[:120] or "Platform Admin"
        admin_user = User(
            name=clean_name,
            username=unique_username(sess, normalized_email.split("@")[0]),
            email=normalized_email,
            password_hash=hash_password(password),
            password_changed_at=now,
            must_change_password=False,
            email_verified=True,
            role="admin",
            is_active=True,
            profession="Administrator",
            auth_provider="email",
        )
        sess.add(admin_user)
        sess.flush()
        record_admin_audit(
            sess,
            admin_user=None,
            action="admin_provisioned",
            target_user=admin_user,
            details=f"Created admin account @{admin_user.username}",
            ip_address="localhost-cli",
        )
        sess.commit()
        sess.refresh(admin_user)
        try:
            seed_starter_projects(sess, admin_user)
        except Exception:
            sess.rollback()

        return {
            "status": "created",
            "user_id": admin_user.id,
            "username": admin_user.username,
            "email": admin_user.email,
            "role": admin_user.role,
            "is_active": bool(admin_user.is_active),
            "duplicate_count": 0,
        }
    finally:
        sess.close()


def main() -> int:
    settings = get_settings()
    parser = argparse.ArgumentParser(description="Provision or promote a Codz administrator account safely.")
    parser.add_argument(
        "--email",
        default=settings.bootstrap_admin_email or "",
        help="Administrator email address (defaults to BOOTSTRAP_ADMIN_EMAIL).",
    )
    parser.add_argument(
        "--name",
        default=settings.bootstrap_admin_name or "Platform Admin",
        help="Display name if creating a new administrator account.",
    )
    parser.add_argument(
        "--reset-password",
        action="store_true",
        help="Prompt to set a new password even if the administrator already has one.",
    )
    parser.add_argument(
        "--password-stdin",
        action="store_true",
        help="Read the new password from standard input instead of interactive prompt.",
    )
    args = parser.parse_args()

    email = (args.email or "").strip().lower()
    if not email:
        print("ERROR: Provide --email or configure BOOTSTRAP_ADMIN_EMAIL in .env.", file=sys.stderr)
        return 1

    # Check whether password input is required
    sess = SessionLocal()
    try:
        existing = sess.query(User).filter(func.lower(User.email) == email).first()
        needs_pw = existing is None or not existing.password_hash or args.reset_password
    finally:
        sess.close()

    pwd: str | None = None
    if needs_pw:
        if args.password_stdin:
            pwd = sys.stdin.readline().rstrip("\r\n")
        elif os.environ.get("PROVISION_ADMIN_PASSWORD"):
            pwd = os.environ["PROVISION_ADMIN_PASSWORD"]
        else:
            try:
                pwd = _prompt_password()
            except ValueError as exc:
                print(f"ERROR: {exc}", file=sys.stderr)
                return 1

    try:
        res = provision_admin_account(
            email=email,
            name=args.name,
            password=pwd,
            reset_password=args.reset_password,
        )
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    print(
        f"[OK] Admin provisioning status={res['status']} username=@{res['username']} "
        f"email={res['email']} role={res['role']} active={res['is_active']}"
    )
    if res["duplicate_count"]:
        print(f"WARNING: Found {res['duplicate_count']} additional mixed-case duplicate row(s) for this email.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
