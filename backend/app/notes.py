import io
import json
import logging
import re
from datetime import datetime, timezone
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from .auth import get_current_user
from .config import get_settings
from .database import get_db
from .docx_utils import (
    DOCX_MIME,
    blocknote_blocks_to_docx_bytes,
    create_blank_docx_bytes,
    is_docx_path,
    reject_unsupported_office_doc,
    validate_docx_bytes,
)
from .models import FileNode, Note, Project, User, new_uuid
from .projects import _read_node_raw_bytes
from .schemas import CreateNoteRequest, NoteDetailOut, NoteSummaryOut, UpdateNoteRequest
from .security import log_activity, verify_csrf
from .storage import (
    StorageBackend,
    StorageError,
    StorageObjectNotFoundError,
    build_note_docx_object_key,
    build_note_object_key,
    build_project_prefix,
    get_storage_backend,
)

logger = logging.getLogger("codz.notes")
router = APIRouter(prefix="/api/projects/{project_id}/notes", tags=["notes"])
settings = get_settings()

NOTE_JSON_MIME = "application/json; charset=utf-8"
DEFAULT_NOTE_BLOCKS = [{"type": "paragraph", "content": [], "children": []}]
MAX_NOTE_JSON_BYTES = 5 * 1024 * 1024  # 5 MB structured BlockNote JSON


def _max_docx_bytes() -> int:
    return max(5, settings.max_file_size_mb) * 1024 * 1024


def _get_owned_project(db: Session, user: User, project_id: str) -> Project:
    project = (
        db.query(Project)
        .filter(Project.id == project_id, Project.user_id == user.id, Project.deleted_at.is_(None))
        .first()
    )
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    return project


def _get_owned_note(db: Session, user: User, project_id: str, note_id: str) -> Note:
    note = (
        db.query(Note)
        .filter(Note.id == note_id, Note.project_id == project_id, Note.user_id == user.id)
        .first()
    )
    if not note:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found")
    return note


def _clean_title(raw: str) -> str:
    cleaned = (raw or "").strip().replace("\r", " ").replace("\n", " ")
    # Strip trailing path segments if a filename was passed
    cleaned = cleaned.replace("\\", "/").split("/")[-1].strip()
    if cleaned.lower().endswith(".docx"):
        cleaned = cleaned[:-5].strip()
    if not cleaned:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Document title cannot be empty")
    return cleaned[:200]


def _docx_filename(title: str) -> str:
    safe = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", (title or "Document").strip()).strip(" .")
    if not safe:
        safe = "Document"
    return safe if safe.lower().endswith(".docx") else f"{safe}.docx"


def _assert_owned_note_key(user_id: str, project_id: str, object_key: str) -> None:
    expected_prefix = build_project_prefix(user_id, project_id)
    if not object_key.startswith(expected_prefix):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid note storage ownership")


def _note_format(note: Note) -> str:
    fmt = (getattr(note, "format", None) or "").strip().lower()
    if fmt in ("docx", "blocknote"):
        return fmt
    if note.object_key and note.object_key.lower().endswith(".json"):
        return "blocknote"
    return "docx"


def _upload_note_docx(
    storage: StorageBackend,
    user_id: str,
    project_id: str,
    note_id: str,
    raw_bytes: bytes,
    target_key: str | None = None,
) -> tuple[str, int, str]:
    validated = validate_docx_bytes(raw_bytes, max_bytes=_max_docx_bytes())
    key = target_key or build_note_docx_object_key(user_id, project_id, note_id)
    _assert_owned_note_key(user_id, project_id, key)
    try:
        meta = storage.put_bytes(key, validated, content_type=DOCX_MIME)
    except StorageError as exc:
        logger.error("Failed to save DOCX note to storage: note_id=%s err=%s", note_id, type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to save document to cloud storage. Please try again.",
        ) from exc
    return meta.key, meta.size_bytes, meta.sha256


def _upload_note_json(
    storage: StorageBackend,
    user_id: str,
    project_id: str,
    note: Note,
    blocks: list[dict] | None,
) -> tuple[str, int, str]:
    key = note.object_key if (note.object_key and note.object_key.endswith(".json")) else build_note_object_key(user_id, project_id, note.id)
    _assert_owned_note_key(user_id, project_id, key)
    payload = blocks if isinstance(blocks, list) and len(blocks) > 0 else DEFAULT_NOTE_BLOCKS
    encoded = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if len(encoded) > MAX_NOTE_JSON_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Note content exceeds the 5 MB maximum size.",
        )
    try:
        meta = storage.put_bytes(key, encoded, content_type=NOTE_JSON_MIME)
    except StorageError as exc:
        logger.error("Failed to save JSON note to storage: note_id=%s err=%s", note.id, type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to save note content to cloud storage. Please try again.",
        ) from exc
    return meta.key, meta.size_bytes, meta.sha256


def _read_note_blocks(storage: StorageBackend, user_id: str, note: Note, key_override: str | None = None) -> list[dict]:
    key = key_override or note.object_key
    if not key:
        return list(DEFAULT_NOTE_BLOCKS)
    _assert_owned_note_key(user_id, note.project_id, key)
    try:
        raw = storage.get_bytes(key)
        parsed = json.loads(raw.decode("utf-8"))
        return parsed if isinstance(parsed, list) else list(DEFAULT_NOTE_BLOCKS)
    except StorageObjectNotFoundError:
        logger.warning("Missing note object for note_id=%s", note.id)
        return list(DEFAULT_NOTE_BLOCKS)
    except (StorageError, ValueError, UnicodeDecodeError) as exc:
        logger.error("Failed to read note content: note_id=%s err=%s", note.id, type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to read note content from cloud storage.",
        ) from exc


def _read_note_docx_bytes(storage: StorageBackend, user_id: str, note: Note) -> bytes:
    if not note.object_key:
        return create_blank_docx_bytes()
    _assert_owned_note_key(user_id, note.project_id, note.object_key)
    try:
        return storage.get_bytes(note.object_key)
    except StorageObjectNotFoundError:
        logger.warning("Missing DOCX note object for note_id=%s", note.id)
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stored document bytes not found.")
    except StorageError as exc:
        logger.error("Failed to read DOCX note: note_id=%s err=%s", note.id, type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to read document from cloud storage.",
        ) from exc


def _to_summary(note: Note) -> NoteSummaryOut:
    fmt = _note_format(note)
    return NoteSummaryOut(
        id=note.id,
        user_id=note.user_id,
        project_id=note.project_id,
        title=note.title,
        filename=_docx_filename(note.title) if fmt == "docx" else f"{note.title}.json",
        format=fmt,  # type: ignore[arg-type]
        mime_type=getattr(note, "mime_type", None) or (DOCX_MIME if fmt == "docx" else NOTE_JSON_MIME),
        has_backup=bool(getattr(note, "backup_object_key", None)),
        content_sha256=note.content_sha256,
        content_size_bytes=note.content_size_bytes,
        created_at=note.created_at,
        updated_at=note.updated_at,
    )


def _to_detail(note: Note, blocks: list[dict] | None = None, warnings: list[str] | None = None) -> NoteDetailOut:
    summary = _to_summary(note)
    return NoteDetailOut(
        **summary.model_dump(),
        content=blocks or [],
        migration_warnings=warnings or [],
    )


@router.get("", response_model=list[NoteSummaryOut])
def list_notes(
    project_id: str,
    q: str = Query(default="", max_length=200),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _get_owned_project(db, user, project_id)
    query = db.query(Note).filter(Note.project_id == project_id, Note.user_id == user.id)
    term = (q or "").strip()
    if term:
        query = query.filter(Note.title.ilike(f"%{term}%"))
    rows = query.order_by(Note.updated_at.desc(), Note.created_at.desc()).all()
    return [_to_summary(r) for r in rows]


@router.post("", response_model=NoteDetailOut, status_code=status.HTTP_201_CREATED)
def create_note(
    project_id: str,
    body: CreateNoteRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    verify_csrf(request)
    project = _get_owned_project(db, user, project_id)
    title = _clean_title(body.title)
    storage = get_storage_backend()
    now = datetime.now(timezone.utc)
    note = Note(
        id=new_uuid(),
        user_id=user.id,
        project_id=project.id,
        title=title,
        format=body.format,
        mime_type=DOCX_MIME if body.format == "docx" else NOTE_JSON_MIME,
        created_at=now,
        updated_at=now,
    )

    blocks_out: list[dict] = []
    warnings: list[str] = []
    if body.format == "blocknote":
        blocks_out = body.content if isinstance(body.content, list) and len(body.content) > 0 else list(DEFAULT_NOTE_BLOCKS)
        key, size_bytes, sha256 = _upload_note_json(storage, user.id, project.id, note, blocks_out)
    else:
        if isinstance(body.content, list) and len(body.content) > 0:
            raw_docx, warnings = blocknote_blocks_to_docx_bytes(title, body.content)
        else:
            raw_docx = create_blank_docx_bytes()
        key, size_bytes, sha256 = _upload_note_docx(storage, user.id, project.id, note.id, raw_docx)

    note.object_key = key
    note.content_size_bytes = size_bytes
    note.content_sha256 = sha256
    project.updated_at = now
    db.add(note)
    log_activity(db, user.id, "note_created", f"Created document '{_docx_filename(title) if body.format == 'docx' else title}' in {project.name}", project.id)
    db.commit()
    db.refresh(note)
    return _to_detail(note, blocks_out, warnings)


@router.post("/import-docx-file", response_model=NoteSummaryOut, status_code=status.HTTP_201_CREATED)
async def upload_docx_note_file(
    project_id: str,
    request: Request,
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    verify_csrf(request)
    project = _get_owned_project(db, user, project_id)
    raw_name = (file.filename or "Imported.docx").strip()
    reject_unsupported_office_doc(raw_name)
    if ".." in raw_name.replace("\\", "/").split("/"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid filename.")
    if not is_docx_path(raw_name):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only .docx Word documents are allowed.")

    raw_bytes = await file.read()
    clean_title = _clean_title(title or raw_name)
    storage = get_storage_backend()
    now = datetime.now(timezone.utc)
    note = Note(
        id=new_uuid(),
        user_id=user.id,
        project_id=project.id,
        title=clean_title,
        format="docx",
        mime_type=DOCX_MIME,
        created_at=now,
        updated_at=now,
    )
    key, size_bytes, sha256 = _upload_note_docx(storage, user.id, project.id, note.id, raw_bytes)
    note.object_key = key
    note.content_size_bytes = size_bytes
    note.content_sha256 = sha256
    project.updated_at = now
    db.add(note)
    log_activity(db, user.id, "note_created", f"Imported Word document '{_docx_filename(clean_title)}' into {project.name}", project.id)
    db.commit()
    db.refresh(note)
    return _to_summary(note)


@router.get("/{note_id}", response_model=NoteDetailOut)
def get_note(
    project_id: str,
    note_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _get_owned_project(db, user, project_id)
    note = _get_owned_note(db, user, project_id, note_id)
    if _note_format(note) == "blocknote":
        storage = get_storage_backend()
        blocks = _read_note_blocks(storage, user.id, note)
        return _to_detail(note, blocks)
    return _to_detail(note, [])


@router.get("/{note_id}/download")
def download_note_docx(
    project_id: str,
    note_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _get_owned_project(db, user, project_id)
    note = _get_owned_note(db, user, project_id, note_id)
    if _note_format(note) != "docx":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This legacy note is still in BlockNote JSON format. Migrate it to DOCX first or download its JSON backup.",
        )
    storage = get_storage_backend()
    raw_bytes = _read_note_docx_bytes(storage, user.id, note)
    filename = _docx_filename(note.title)
    encoded_name = quote(filename)
    return StreamingResponse(
        io.BytesIO(raw_bytes),
        media_type=DOCX_MIME,
        headers={
            "Content-Disposition": f"attachment; filename=\"{filename}\"; filename*=UTF-8''{encoded_name}",
            "Cache-Control": "no-store",
        },
    )


@router.put("/{note_id}/content", response_model=NoteSummaryOut)
async def save_note_docx_content(
    project_id: str,
    note_id: str,
    request: Request,
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    verify_csrf(request)
    project = _get_owned_project(db, user, project_id)
    note = _get_owned_note(db, user, project_id, note_id)
    if _note_format(note) != "docx":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Legacy BlockNote note must be migrated to DOCX before saving binary DOCX content.",
        )
    raw_bytes = await file.read()
    if title is not None and title.strip():
        note.title = _clean_title(title)

    storage = get_storage_backend()
    target_key = note.object_key if (note.object_key and note.object_key.endswith(".docx")) else build_note_docx_object_key(user.id, project.id, note.id)
    key, size_bytes, sha256 = _upload_note_docx(storage, user.id, project.id, note.id, raw_bytes, target_key=target_key)
    now = datetime.now(timezone.utc)
    note.object_key = key
    note.mime_type = DOCX_MIME
    note.content_size_bytes = size_bytes
    note.content_sha256 = sha256
    note.updated_at = now
    project.updated_at = now
    log_activity(db, user.id, "note_saved", f"Saved document '{_docx_filename(note.title)}' in {project.name}", project.id)
    db.commit()
    db.refresh(note)
    return _to_summary(note)


@router.get("/{note_id}/backup")
def download_note_backup(
    project_id: str,
    note_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Download preserved original BlockNote JSON backup for a legacy or migrated note."""
    _get_owned_project(db, user, project_id)
    note = _get_owned_note(db, user, project_id, note_id)
    backup_key = getattr(note, "backup_object_key", None) or (
        note.object_key if _note_format(note) == "blocknote" else None
    )
    if not backup_key:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No original JSON backup exists for this document.")
    _assert_owned_note_key(user.id, project_id, backup_key)
    storage = get_storage_backend()
    try:
        raw = storage.get_bytes(backup_key)
    except StorageObjectNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup file not found in storage.") from exc
    safe_base = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", note.title).strip(" .") or "note"
    filename = f"{safe_base}.backup.json"
    return StreamingResponse(
        io.BytesIO(raw),
        media_type=NOTE_JSON_MIME,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@router.post("/{note_id}/migrate-to-docx", response_model=NoteDetailOut)
def migrate_blocknote_note_to_docx(
    project_id: str,
    note_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Non-destructively migrate a legacy BlockNote JSON note to native DOCX while keeping the original JSON backup."""
    verify_csrf(request)
    project = _get_owned_project(db, user, project_id)
    note = _get_owned_note(db, user, project_id, note_id)
    if _note_format(note) == "docx":
        return _to_detail(note, [], [])

    storage = get_storage_backend()
    original_json_key = note.object_key
    blocks = _read_note_blocks(storage, user.id, note, key_override=original_json_key)
    docx_bytes, warnings = blocknote_blocks_to_docx_bytes(note.title, blocks)

    new_docx_key = build_note_docx_object_key(user.id, project.id, note.id)
    key, size_bytes, sha256 = _upload_note_docx(storage, user.id, project.id, note.id, docx_bytes, target_key=new_docx_key)

    now = datetime.now(timezone.utc)
    note.backup_object_key = original_json_key
    note.object_key = key
    note.format = "docx"
    note.mime_type = DOCX_MIME
    note.content_size_bytes = size_bytes
    note.content_sha256 = sha256
    note.updated_at = now
    project.updated_at = now
    log_activity(
        db,
        user.id,
        "note_saved",
        f"Migrated legacy note '{note.title}' to DOCX (original JSON backup preserved)",
        project.id,
    )
    db.commit()
    db.refresh(note)
    return _to_detail(note, [], warnings)


@router.patch("/{note_id}", response_model=NoteDetailOut)
def update_note(
    project_id: str,
    note_id: str,
    body: UpdateNoteRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    verify_csrf(request)
    project = _get_owned_project(db, user, project_id)
    note = _get_owned_note(db, user, project_id, note_id)
    storage = get_storage_backend()
    now = datetime.now(timezone.utc)
    changed_title = False

    if body.title is not None:
        new_title = _clean_title(body.title)
        if new_title != note.title:
            note.title = new_title
            changed_title = True

    blocks: list[dict] = []
    if _note_format(note) == "blocknote":
        if body.content is not None:
            blocks = body.content if isinstance(body.content, list) and len(body.content) > 0 else list(DEFAULT_NOTE_BLOCKS)
            key, size_bytes, sha256 = _upload_note_json(storage, user.id, project.id, note, blocks)
            note.object_key = key
            note.content_size_bytes = size_bytes
            note.content_sha256 = sha256
        else:
            blocks = _read_note_blocks(storage, user.id, note)

    note.updated_at = now
    project.updated_at = now
    if changed_title:
        log_activity(db, user.id, "note_renamed", f"Renamed document to '{_docx_filename(note.title) if _note_format(note) == 'docx' else note.title}' in {project.name}", project.id)
    elif body.content is not None:
        log_activity(db, user.id, "note_saved", f"Saved note '{note.title}' in {project.name}", project.id)
    db.commit()
    db.refresh(note)
    return _to_detail(note, blocks)


@router.post("/{note_id}/duplicate", response_model=NoteSummaryOut, status_code=status.HTTP_201_CREATED)
def duplicate_note(
    project_id: str,
    note_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    verify_csrf(request)
    project = _get_owned_project(db, user, project_id)
    src = _get_owned_note(db, user, project_id, note_id)
    storage = get_storage_backend()
    fmt = _note_format(src)
    copy_title = f"{src.title} (Copy)"[:200]
    now = datetime.now(timezone.utc)
    clone = Note(
        id=new_uuid(),
        user_id=user.id,
        project_id=project.id,
        title=copy_title,
        format=fmt,
        mime_type=DOCX_MIME if fmt == "docx" else NOTE_JSON_MIME,
        created_at=now,
        updated_at=now,
    )
    if fmt == "docx":
        raw_bytes = _read_note_docx_bytes(storage, user.id, src)
        key, size_bytes, sha256 = _upload_note_docx(storage, user.id, project.id, clone.id, raw_bytes)
    else:
        blocks = _read_note_blocks(storage, user.id, src)
        key, size_bytes, sha256 = _upload_note_json(storage, user.id, project.id, clone, blocks)

    clone.object_key = key
    clone.content_size_bytes = size_bytes
    clone.content_sha256 = sha256
    project.updated_at = now
    db.add(clone)
    log_activity(db, user.id, "note_created", f"Duplicated document '{src.title}' as '{copy_title}'", project.id)
    db.commit()
    db.refresh(clone)
    return _to_summary(clone)


@router.delete("/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_note(
    project_id: str,
    note_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    verify_csrf(request)
    project = _get_owned_project(db, user, project_id)
    note = _get_owned_note(db, user, project_id, note_id)
    keys_to_delete = [k for k in (note.object_key, getattr(note, "backup_object_key", None)) if k]
    title = note.title

    db.delete(note)
    project.updated_at = datetime.now(timezone.utc)
    log_activity(db, user.id, "note_deleted", f"Deleted document '{title}' from {project.name}", project.id)
    db.commit()

    storage = get_storage_backend()
    for key in keys_to_delete:
        try:
            _assert_owned_note_key(user.id, project.id, key)
            storage.delete(key)
        except Exception as exc:
            logger.warning("Note storage cleanup skipped for note_id=%s err=%s", note_id, type(exc).__name__)
    return None


@router.post("/import-docx/{node_id}", response_model=NoteSummaryOut, status_code=status.HTTP_201_CREATED)
def convert_docx_to_note(
    project_id: str,
    node_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Non-destructively copy an existing legacy .docx FileNode into the Notes workspace (preserving full DOCX formatting)."""
    verify_csrf(request)
    project = _get_owned_project(db, user, project_id)
    node = (
        db.query(FileNode)
        .filter(
            FileNode.id == node_id,
            FileNode.project_id == project.id,
            FileNode.is_folder.is_(False),
        )
        .first()
    )
    if not node or not is_docx_path(node.path):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Word document (.docx) not found")

    storage = get_storage_backend()
    raw_bytes = _read_node_raw_bytes(storage, user.id, node)
    title = _clean_title(node.name or "Imported Word Document")
    now = datetime.now(timezone.utc)
    note = Note(
        id=new_uuid(),
        user_id=user.id,
        project_id=project.id,
        title=title,
        format="docx",
        mime_type=DOCX_MIME,
        created_at=now,
        updated_at=now,
    )
    key, size_bytes, sha256 = _upload_note_docx(storage, user.id, project.id, note.id, raw_bytes)
    note.object_key = key
    note.content_size_bytes = size_bytes
    note.content_sha256 = sha256
    project.updated_at = now
    db.add(note)
    log_activity(db, user.id, "note_created", f"Opened '{node.name}' in Rebodocs Notes as '{_docx_filename(title)}'", project.id)
    db.commit()
    db.refresh(note)
    return _to_summary(note)
