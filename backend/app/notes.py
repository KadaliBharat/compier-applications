import json
import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from .auth import get_current_user
from .config import get_settings
from .database import get_db
from .docx_utils import docx_bytes_to_blocknote_blocks, is_docx_path
from .models import FileNode, Note, Project, User, new_uuid
from .projects import _read_node_raw_bytes
from .schemas import CreateNoteRequest, NoteDetailOut, NoteSummaryOut, UpdateNoteRequest
from .security import log_activity, verify_csrf
from .storage import (
    StorageBackend,
    StorageError,
    StorageObjectNotFoundError,
    build_note_object_key,
    build_project_prefix,
    get_storage_backend,
)

logger = logging.getLogger("codz.notes")
router = APIRouter(prefix="/api/projects/{project_id}/notes", tags=["notes"])
settings = get_settings()

NOTE_JSON_MIME = "application/json; charset=utf-8"
DEFAULT_NOTE_BLOCKS = [{"type": "paragraph", "content": [], "children": []}]
MAX_NOTE_BYTES = 5 * 1024 * 1024  # 5 MB structured BlockNote JSON


def _get_owned_project(db: Session, user: User, project_id: str) -> Project:
    project = (
        db.query(Project)
        .filter(Project.id == project_id, Project.user_id == user.id)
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
    if not cleaned:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Note title cannot be empty")
    return cleaned[:200]


def _assert_owned_note_key(user_id: str, project_id: str, object_key: str) -> None:
    expected_prefix = build_project_prefix(user_id, project_id)
    if not object_key.startswith(expected_prefix):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid note storage ownership")


def _serialize_note_blocks(blocks: list[dict] | None) -> bytes:
    payload = blocks if isinstance(blocks, list) and len(blocks) > 0 else DEFAULT_NOTE_BLOCKS
    encoded = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if len(encoded) > MAX_NOTE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Note content exceeds the 5 MB maximum size.",
        )
    return encoded


def _upload_note_json(
    storage: StorageBackend,
    user_id: str,
    project_id: str,
    note: Note,
    blocks: list[dict] | None,
) -> tuple[str, int, str]:
    key = note.object_key or build_note_object_key(user_id, project_id, note.id)
    _assert_owned_note_key(user_id, project_id, key)
    raw = _serialize_note_blocks(blocks)
    try:
        meta = storage.put_bytes(key, raw, content_type=NOTE_JSON_MIME)
    except StorageError as exc:
        logger.error("Failed to save note to storage: note_id=%s err=%s", note.id, type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to save note content to cloud storage. Please try again.",
        ) from exc
    return meta.key, meta.size_bytes, meta.sha256


def _read_note_blocks(storage: StorageBackend, user_id: str, note: Note) -> list[dict]:
    if not note.object_key:
        return list(DEFAULT_NOTE_BLOCKS)
    _assert_owned_note_key(user_id, note.project_id, note.object_key)
    try:
        raw = storage.get_bytes(note.object_key)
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


def _to_summary(note: Note) -> NoteSummaryOut:
    return NoteSummaryOut(
        id=note.id,
        user_id=note.user_id,
        project_id=note.project_id,
        title=note.title,
        content_sha256=note.content_sha256,
        content_size_bytes=note.content_size_bytes,
        created_at=note.created_at,
        updated_at=note.updated_at,
    )


def _to_detail(note: Note, blocks: list[dict]) -> NoteDetailOut:
    return NoteDetailOut(
        id=note.id,
        user_id=note.user_id,
        project_id=note.project_id,
        title=note.title,
        content_sha256=note.content_sha256,
        content_size_bytes=note.content_size_bytes,
        created_at=note.created_at,
        updated_at=note.updated_at,
        content=blocks,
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
    blocks = body.content if isinstance(body.content, list) and len(body.content) > 0 else list(DEFAULT_NOTE_BLOCKS)

    storage = get_storage_backend()
    now = datetime.now(timezone.utc)
    note = Note(
        id=new_uuid(),
        user_id=user.id,
        project_id=project.id,
        title=title,
        created_at=now,
        updated_at=now,
    )
    key, size_bytes, sha256 = _upload_note_json(storage, user.id, project.id, note, blocks)
    note.object_key = key
    note.content_size_bytes = size_bytes
    note.content_sha256 = sha256
    project.updated_at = now
    db.add(note)
    log_activity(db, user.id, "note_created", f"Created note '{title}' in {project.name}", project.id)
    db.commit()
    db.refresh(note)
    return _to_detail(note, blocks)


@router.get("/{note_id}", response_model=NoteDetailOut)
def get_note(
    project_id: str,
    note_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _get_owned_project(db, user, project_id)
    note = _get_owned_note(db, user, project_id, note_id)
    storage = get_storage_backend()
    blocks = _read_note_blocks(storage, user.id, note)
    return _to_detail(note, blocks)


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

    blocks: list[dict]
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
        log_activity(db, user.id, "note_renamed", f"Renamed note to '{note.title}' in {project.name}", project.id)
    elif body.content is not None:
        log_activity(db, user.id, "note_saved", f"Saved note '{note.title}' in {project.name}", project.id)
    db.commit()
    db.refresh(note)
    return _to_detail(note, blocks)


@router.post("/{note_id}/duplicate", response_model=NoteDetailOut, status_code=status.HTTP_201_CREATED)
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
    blocks = _read_note_blocks(storage, user.id, src)

    copy_title = f"{src.title} (Copy)"[:200]
    now = datetime.now(timezone.utc)
    clone = Note(
        id=new_uuid(),
        user_id=user.id,
        project_id=project.id,
        title=copy_title,
        created_at=now,
        updated_at=now,
    )
    key, size_bytes, sha256 = _upload_note_json(storage, user.id, project.id, clone, blocks)
    clone.object_key = key
    clone.content_size_bytes = size_bytes
    clone.content_sha256 = sha256
    project.updated_at = now
    db.add(clone)
    log_activity(db, user.id, "note_created", f"Duplicated note '{src.title}' as '{copy_title}'", project.id)
    db.commit()
    db.refresh(clone)
    return _to_detail(clone, blocks)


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
    key = note.object_key
    title = note.title

    db.delete(note)
    project.updated_at = datetime.now(timezone.utc)
    log_activity(db, user.id, "note_deleted", f"Deleted note '{title}' from {project.name}", project.id)
    db.commit()

    if key:
        storage = get_storage_backend()
        try:
            _assert_owned_note_key(user.id, project.id, key)
            storage.delete(key)
        except Exception as exc:
            logger.warning("Note storage cleanup skipped for note_id=%s err=%s", note_id, type(exc).__name__)
    return None


@router.post("/import-docx/{node_id}", response_model=NoteDetailOut, status_code=status.HTTP_201_CREATED)
def convert_docx_to_note(
    project_id: str,
    node_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Non-destructively convert an existing legacy .docx FileNode into a new BlockNote Note."""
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
    try:
        blocks = docx_bytes_to_blocknote_blocks(raw_bytes)
    except Exception as exc:
        logger.warning("Failed to convert docx node_id=%s err=%s", node_id, type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Could not convert this Word document into a Note.",
        ) from exc

    base_name = node.name[:-5] if node.name.lower().endswith(".docx") else node.name
    title = _clean_title(base_name or "Imported Word Note")
    now = datetime.now(timezone.utc)
    note = Note(
        id=new_uuid(),
        user_id=user.id,
        project_id=project.id,
        title=title,
        created_at=now,
        updated_at=now,
    )
    key, size_bytes, sha256 = _upload_note_json(storage, user.id, project.id, note, blocks)
    note.object_key = key
    note.content_size_bytes = size_bytes
    note.content_sha256 = sha256
    project.updated_at = now
    db.add(note)
    log_activity(db, user.id, "note_created", f"Converted '{node.name}' to Note '{title}'", project.id)
    db.commit()
    db.refresh(note)
    return _to_detail(note, blocks)
