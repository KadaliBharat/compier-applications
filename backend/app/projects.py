import io
import logging
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import PurePosixPath

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from .auth import get_current_user
from .config import get_settings
from .database import get_db
from .docx_utils import (
    DOCX_MIME,
    decode_and_validate_docx_bytes,
    decode_docx_bytes,
    encode_docx_data_uri,
    is_docx_path,
    reject_unsupported_office_doc,
)
from .models import FileNode, Note, Project, ProjectFolder, User, new_uuid
from .schemas import (
    BulkCreateNodesRequest,
    CreateNodeRequest,
    CreateProjectRequest,
    FileNodeOut,
    ImportWorkspaceRequest,
    ProjectFolderCreateRequest,
    ProjectFolderOut,
    ProjectFolderUpdateRequest,
    ProjectOut,
    ProjectWithFilesOut,
    UpdateNodeRequest,
    UpdateProjectRequest,
)
from .security import log_activity, verify_csrf
from .storage import (
    StorageBackend,
    StorageError,
    StorageObjectNotFoundError,
    build_note_docx_object_key,
    build_note_object_key,
    build_object_key,
    build_project_prefix,
    get_storage_backend,
)
from .templates import JAVA_STARTER_FILES, PYTHON_STARTER_FILES

logger = logging.getLogger("codz.projects")
router = APIRouter(prefix="/api/projects", tags=["projects"])
settings = get_settings()


def _max_file_bytes() -> int:
    return max(1, settings.max_file_size_mb) * 1024 * 1024


def _guess_content_type(path: str) -> str:
    lower = (path or "").lower()
    if lower.endswith(".docx"):
        return DOCX_MIME
    if lower.endswith(".json"):
        return "application/json; charset=utf-8"
    return "text/plain; charset=utf-8"


def _assert_owned_object_key(user_id: str, project_id: str, object_key: str) -> None:
    expected_prefix = build_project_prefix(user_id, project_id)
    if not object_key.startswith(expected_prefix):
        logger.error(
            "Blocked cross-project object_key access: user_id=%s project_id=%s key=%s",
            user_id,
            project_id,
            object_key,
        )
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid storage key ownership")


def _upload_file_node(
    storage: StorageBackend,
    user_id: str,
    project_id: str,
    node: FileNode,
    content: str | bytes,
) -> tuple[str, bool, str]:
    """Upload content for a non-folder FileNode and update its storage metadata.
    Returns (object_key, is_newly_assigned_key, serialized_content_for_json).
    """
    reject_unsupported_office_doc(node.path)
    is_new_key = not bool(node.object_key)
    key = node.object_key or build_object_key(user_id, project_id, node.id)
    _assert_owned_object_key(user_id, project_id, key)

    if is_docx_path(node.path):
        raw_bytes = decode_and_validate_docx_bytes(content, max_bytes=_max_file_bytes())
        meta = storage.put_bytes(key, raw_bytes, content_type=DOCX_MIME)
        serialized = encode_docx_data_uri(raw_bytes)
    else:
        text_content = content if isinstance(content, str) else content.decode("utf-8", errors="replace")
        meta = storage.put_text(key, text_content, content_type=_guess_content_type(node.path))
        serialized = text_content

    node.object_key = meta.key
    node.content_sha256 = meta.sha256
    node.content_size_bytes = meta.size_bytes
    node.content = ""
    return meta.key, is_new_key, serialized


def _rollback_new_keys(storage: StorageBackend, keys: list[str]) -> None:
    for key in keys:
        try:
            storage.delete(key)
        except Exception as exc:
            logger.warning("Cleanup warning after failed transaction for key=%s: %s", key, type(exc).__name__)


def _read_node_raw_bytes(storage: StorageBackend, user_id: str, node: FileNode) -> bytes:
    if node.is_folder:
        return b""
    if node.object_key:
        _assert_owned_object_key(user_id, node.project_id, node.object_key)
        try:
            return storage.get_bytes(node.object_key)
        except StorageObjectNotFoundError as exc:
            logger.error("Missing stored object for node_id=%s key=%s", node.id, node.object_key)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"File content for '{node.path}' is missing from object storage.",
            ) from exc
        except StorageError as exc:
            logger.error("Storage read error for node_id=%s key=%s: %s", node.id, node.object_key, exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Failed to retrieve file content from object storage.",
            ) from exc
    if is_docx_path(node.path):
        return decode_docx_bytes(node.content or "")
    return (node.content or "").encode("utf-8")


def _read_node_content(storage: StorageBackend, user_id: str, node: FileNode) -> str:
    if node.is_folder:
        return ""
    if is_docx_path(node.path):
        raw = _read_node_raw_bytes(storage, user_id, node)
        return encode_docx_data_uri(raw)
    if node.object_key:
        _assert_owned_object_key(user_id, node.project_id, node.object_key)
        try:
            return storage.get_text(node.object_key)
        except StorageObjectNotFoundError as exc:
            logger.error("Missing stored object for node_id=%s key=%s", node.id, node.object_key)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"File content for '{node.path}' is missing from object storage.",
            ) from exc
        except StorageError as exc:
            logger.error("Storage read error for node_id=%s key=%s: %s", node.id, node.object_key, exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Failed to retrieve file content from object storage.",
            ) from exc
    # Backward-compatible read for pre-migration SQLite rows without an object_key
    return node.content or ""


def _serialize_nodes(
    storage: StorageBackend,
    user_id: str,
    nodes: list[FileNode],
    *,
    overrides: dict[str, str] | None = None,
    skip_storage_reads: bool = False,
) -> list[FileNodeOut]:
    ordered = sorted(nodes, key=lambda n: (not n.is_folder, n.path.lower()))
    overrides = overrides or {}
    to_fetch = (
        []
        if skip_storage_reads
        else [n for n in ordered if not n.is_folder and n.id not in overrides and n.object_key]
    )

    fetched: dict[str, str] = {}
    if len(to_fetch) == 1:
        n = to_fetch[0]
        fetched[n.id] = _read_node_content(storage, user_id, n)
    elif len(to_fetch) > 1:
        with ThreadPoolExecutor(max_workers=min(6, len(to_fetch))) as pool:
            futures = [(n.id, pool.submit(_read_node_content, storage, user_id, n)) for n in to_fetch]
            for nid, fut in futures:
                fetched[nid] = fut.result()

    out: list[FileNodeOut] = []
    for n in ordered:
        is_doc = not n.is_folder and is_docx_path(n.path)
        if n.is_folder:
            content = ""
        elif n.id in overrides:
            content = overrides[n.id]
        elif skip_storage_reads:
            content = ""
        elif n.object_key:
            content = fetched[n.id]
        elif is_doc:
            content = encode_docx_data_uri(decode_docx_bytes(n.content or ""))
        else:
            content = n.content or ""
        out.append(
            FileNodeOut(
                id=n.id,
                project_id=n.project_id,
                path=n.path,
                name=n.name,
                is_folder=n.is_folder,
                is_binary=is_doc,
                mime_type=DOCX_MIME if is_doc else None,
                content=content,
                updated_at=n.updated_at,
            )
        )
    return out


def _project_with_files_out(
    storage: StorageBackend,
    user_id: str,
    project: Project,
    nodes: list[FileNode] | None = None,
    *,
    overrides: dict[str, str] | None = None,
) -> ProjectWithFilesOut:
    raw_nodes = list(nodes if nodes is not None else project.nodes)
    return ProjectWithFilesOut(
        id=project.id,
        name=project.name,
        language=project.language,
        entry_file=project.entry_file,
        notes=project.notes,
        folder_id=getattr(project, "folder_id", None),
        deleted_at=getattr(project, "deleted_at", None),
        created_at=project.created_at,
        updated_at=project.updated_at,
        nodes=_serialize_nodes(storage, user_id, raw_nodes, overrides=overrides),
    )


def normalize_rel_path(raw: str) -> str:
    cleaned = raw.replace("\\", "/").strip().strip("/")
    if not cleaned:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Path cannot be empty")
    parts = [p for p in cleaned.split("/") if p]
    if not parts or any(p in (".", "..") for p in parts):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid path")
    if any("\x00" in p for p in parts):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid path character")
    return "/".join(parts)


def ensure_parent_folders(db: Session, project_id: str, path: str) -> list[FileNode]:
    """Create missing intermediate folder FileNodes for a nested path and return newly created nodes."""
    parts = path.split("/")
    created: list[FileNode] = []
    for i in range(1, len(parts)):
        folder_path = "/".join(parts[:i])
        existing = (
            db.query(FileNode)
            .filter(FileNode.project_id == project_id, FileNode.path == folder_path)
            .first()
        )
        if existing:
            if not existing.is_folder:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Cannot create inside file '{folder_path}'",
                )
        else:
            folder_node = FileNode(
                id=new_uuid(),
                project_id=project_id,
                path=folder_path,
                name=parts[i - 1],
                is_folder=True,
                content="",
            )
            db.add(folder_node)
            created.append(folder_node)
    return created


def get_owned_project(db: Session, project_id: str, user: User, *, include_deleted: bool = False) -> Project:
    q = db.query(Project).filter(Project.id == project_id, Project.user_id == user.id)
    if not include_deleted:
        q = q.filter(Project.deleted_at.is_(None))
    project = q.first()
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    return project


def _get_owned_folder(db: Session, folder_id: str, user: User) -> ProjectFolder:
    folder = (
        db.query(ProjectFolder)
        .filter(ProjectFolder.id == folder_id, ProjectFolder.user_id == user.id)
        .first()
    )
    if not folder:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project folder not found")
    return folder


def _build_folder_path_map(folders: list[ProjectFolder]) -> dict[str, str]:
    by_id = {f.id: f for f in folders}
    cache: dict[str, str] = {}

    def _resolve(fid: str, seen: set[str]) -> str:
        if fid in cache:
            return cache[fid]
        if fid in seen or fid not in by_id:
            return ""
        seen.add(fid)
        cur = by_id[fid]
        safe_name = "".join(c if c.isalnum() or c in ("-", "_", " ") else "_" for c in cur.name).strip() or "Folder"
        parent_path = _resolve(cur.parent_id, seen) if cur.parent_id else ""
        full = f"{parent_path}/{safe_name}" if parent_path else safe_name
        cache[fid] = full
        return full

    for f in folders:
        _resolve(f.id, set())
    return cache


@router.get("", response_model=list[ProjectOut])
def list_projects(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return (
        db.query(Project)
        .filter(Project.user_id == current_user.id, Project.deleted_at.is_(None))
        .order_by(Project.updated_at.desc())
        .all()
    )


@router.get("/bin", response_model=list[ProjectOut])
def list_bin_projects(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Return soft-deleted projects currently in the user's Bin."""
    return (
        db.query(Project)
        .filter(Project.user_id == current_user.id, Project.deleted_at.is_not(None))
        .order_by(Project.deleted_at.desc())
        .all()
    )


@router.get("/folders", response_model=list[ProjectFolderOut])
def list_project_folders(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return (
        db.query(ProjectFolder)
        .filter(ProjectFolder.user_id == current_user.id)
        .order_by(ProjectFolder.name.asc())
        .all()
    )


@router.post("/folders", response_model=ProjectFolderOut, status_code=status.HTTP_201_CREATED)
def create_project_folder(
    body: ProjectFolderCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    verify_csrf(request)
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Folder name cannot be empty")
    parent_id = body.parent_id or None
    if parent_id:
        _get_owned_folder(db, parent_id, current_user)
    folder = ProjectFolder(
        id=new_uuid(),
        user_id=current_user.id,
        name=name[:120],
        parent_id=parent_id,
    )
    db.add(folder)
    log_activity(db, current_user.id, "folder_created", f"Created project folder '{folder.name}'", None)
    db.commit()
    db.refresh(folder)
    return folder


@router.patch("/folders/{folder_id}", response_model=ProjectFolderOut)
def update_project_folder(
    folder_id: str,
    body: ProjectFolderUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    verify_csrf(request)
    folder = _get_owned_folder(db, folder_id, current_user)
    if body.name is not None:
        cleaned = body.name.strip()
        if not cleaned:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Folder name cannot be empty")
        folder.name = cleaned[:120]
    if "parent_id" in body.model_fields_set:
        new_parent = body.parent_id or None
        if new_parent == folder.id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot move a folder into itself")
        if new_parent:
            # Guard against circular nesting
            all_folders = {
                f.id: f
                for f in db.query(ProjectFolder).filter(ProjectFolder.user_id == current_user.id).all()
            }
            if new_parent not in all_folders:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Destination folder not found")
            cursor = all_folders.get(new_parent)
            while cursor is not None:
                if cursor.id == folder.id:
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot move a folder into its own subfolder")
                cursor = all_folders.get(cursor.parent_id) if cursor.parent_id else None
        folder.parent_id = new_parent
    folder.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(folder)
    return folder


@router.delete("/folders/{folder_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project_folder(
    folder_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Remove an organizational project folder. Projects and subfolders inside are moved safely to its parent/root (never deleted)."""
    verify_csrf(request)
    folder = _get_owned_folder(db, folder_id, current_user)
    parent_id = folder.parent_id
    db.query(Project).filter(
        Project.user_id == current_user.id,
        Project.folder_id == folder.id,
    ).update({"folder_id": parent_id}, synchronize_session=False)
    db.query(ProjectFolder).filter(
        ProjectFolder.user_id == current_user.id,
        ProjectFolder.parent_id == folder.id,
    ).update({"parent_id": parent_id}, synchronize_session=False)
    log_activity(db, current_user.id, "folder_deleted", f"Removed project folder '{folder.name}'", None)
    db.delete(folder)
    db.commit()


@router.get("/export-all")
def export_all_projects_zip(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Export all active cloud projects (organized by project folder) into a single ZIP archive."""
    projects = (
        db.query(Project)
        .filter(Project.user_id == current_user.id, Project.deleted_at.is_(None))
        .order_by(Project.name.asc())
        .all()
    )
    folders = db.query(ProjectFolder).filter(ProjectFolder.user_id == current_user.id).all()
    folder_paths = _build_folder_path_map(folders)
    storage = get_storage_backend()

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for project in projects:
            proj_dir = "".join(c if c.isalnum() or c in ("-", "_", " ") else "_" for c in project.name).strip() or project.id[:8]
            fprefix = folder_paths.get(project.folder_id, "") if project.folder_id else ""
            base = f"{fprefix}/{proj_dir}" if fprefix else proj_dir
            for node in sorted(project.nodes, key=lambda n: n.path.lower()):
                if node.is_folder:
                    continue
                arcname = f"{base}/{node.path}"
                if is_docx_path(node.path):
                    zf.writestr(arcname, _read_node_raw_bytes(storage, current_user.id, node))
                else:
                    zf.writestr(arcname, _read_node_content(storage, current_user.id, node))
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="codz_projects.zip"'},
    )


@router.post("", response_model=ProjectWithFilesOut, status_code=status.HTTP_201_CREATED)
def create_project(
    body: CreateProjectRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    folder_id = body.folder_id or None
    if folder_id:
        _get_owned_folder(db, folder_id, current_user)
    starter = JAVA_STARTER_FILES if body.language == "java" else PYTHON_STARTER_FILES
    entry = "src/Main.java" if body.language == "java" else "main.py"
    storage = get_storage_backend()

    project = Project(
        id=new_uuid(),
        user_id=current_user.id,
        folder_id=folder_id,
        name=body.name.strip(),
        language=body.language,
        entry_file=entry,
        notes="",
    )
    db.add(project)
    db.flush()

    new_keys: list[str] = []
    created_nodes: list[FileNode] = []
    content_map: dict[str, str] = {}
    try:
        for item in starter:
            node = FileNode(
                id=new_uuid(),
                project_id=project.id,
                path=item["path"],
                name=item["path"].rsplit("/", 1)[-1],
                is_folder=item["is_folder"],
                content="",
            )
            if not item["is_folder"]:
                key, _, ser = _upload_file_node(storage, current_user.id, project.id, node, item["content"])
                new_keys.append(key)
                content_map[node.id] = ser
            db.add(node)
            created_nodes.append(node)
        log_activity(db, current_user.id, "project_created", f"Created {body.language} project '{project.name}'", project.id)
        db.commit()
        db.refresh(project)
    except StorageError as exc:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=f"Storage error creating project: {exc}")
    except Exception:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise

    return _project_with_files_out(storage, current_user.id, project, created_nodes, overrides=content_map)


@router.post("/import", response_model=ProjectWithFilesOut, status_code=status.HTTP_201_CREATED)
def import_workspace(
    body: ImportWorkspaceRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Save a Guest/localStorage workspace into the authenticated user's account, deduplicating names safely."""
    base_name = (body.name or f"Imported {body.language.title()} Workspace").strip()
    existing_names = {
        p.name
        for p in db.query(Project).filter(Project.user_id == current_user.id).all()
    }
    proj_name = base_name
    counter = 2
    while proj_name in existing_names:
        proj_name = f"{base_name} ({counter})"
        counter += 1

    storage = get_storage_backend()
    project = Project(
        id=new_uuid(),
        user_id=current_user.id,
        name=proj_name[:120],
        language=body.language,
        entry_file=normalize_rel_path(body.entry_file),
        notes=body.notes or "",
    )
    db.add(project)
    db.flush()

    seen_paths: set[str] = set()
    new_keys: list[str] = []
    imported_nodes: list[FileNode] = []
    content_map: dict[str, str] = {}
    try:
        for item in body.nodes:
            norm_path = normalize_rel_path(item.path)
            if norm_path in seen_paths:
                continue
            seen_paths.add(norm_path)
            parts = norm_path.split("/")
            for i in range(1, len(parts)):
                parent_path = "/".join(parts[:i])
                if parent_path not in seen_paths:
                    seen_paths.add(parent_path)
                    folder_node = FileNode(
                        id=new_uuid(),
                        project_id=project.id,
                        path=parent_path,
                        name=parts[i - 1],
                        is_folder=True,
                        content="",
                    )
                    db.add(folder_node)
                    imported_nodes.append(folder_node)
            node = FileNode(
                id=new_uuid(),
                project_id=project.id,
                path=norm_path,
                name=parts[-1],
                is_folder=item.is_folder,
                content="",
            )
            if not item.is_folder:
                key, _, ser = _upload_file_node(storage, current_user.id, project.id, node, item.content)
                new_keys.append(key)
                content_map[node.id] = ser
            db.add(node)
            imported_nodes.append(node)

        log_activity(db, current_user.id, "guest_imported", f"Imported guest workspace '{project.name}'", project.id)
        db.commit()
        db.refresh(project)
    except StorageError as exc:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=f"Storage error importing workspace: {exc}")
    except Exception:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise

    return _project_with_files_out(storage, current_user.id, project, imported_nodes, overrides=content_map)


@router.get("/{project_id}", response_model=ProjectWithFilesOut)
def get_project(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, project_id, current_user)
    storage = get_storage_backend()
    return _project_with_files_out(storage, current_user.id, project)


@router.patch("/{project_id}", response_model=ProjectOut)
def update_project(
    project_id: str,
    body: UpdateProjectRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, project_id, current_user)
    changes: list[str] = []
    if body.name is not None and body.name.strip() != project.name:
        project.name = body.name.strip()
        changes.append(f"renamed to '{project.name}'")
    if body.language is not None and body.language != project.language:
        project.language = body.language
        changes.append(f"language={body.language}")
    if body.entry_file is not None:
        norm_entry = normalize_rel_path(body.entry_file)
        if is_docx_path(norm_entry):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Word documents (.docx) cannot be set as a runnable compiler entry file.",
            )
        if norm_entry != project.entry_file:
            project.entry_file = norm_entry
            changes.append(f"entry={norm_entry}")
    if body.notes is not None:
        project.notes = body.notes
    if "folder_id" in body.model_fields_set:
        new_folder_id = body.folder_id or None
        if new_folder_id:
            _get_owned_folder(db, new_folder_id, current_user)
        if new_folder_id != project.folder_id:
            project.folder_id = new_folder_id
            changes.append("moved folder")
    project.updated_at = datetime.now(timezone.utc)
    if changes:
        log_activity(db, current_user.id, "project_modified", f"Project '{project.name}': {', '.join(changes)}", project.id)
    db.commit()
    db.refresh(project)
    return project


@router.post("/{project_id}/duplicate", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def duplicate_project(
    project_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Duplicate an active project, copying all source files, binary .docx files, and Notes into fresh storage objects."""
    verify_csrf(request)
    src = get_owned_project(db, project_id, current_user)
    storage = get_storage_backend()
    now = datetime.now(timezone.utc)
    copy_name = f"{src.name} (Copy)"[:120]
    clone = Project(
        id=new_uuid(),
        user_id=current_user.id,
        folder_id=src.folder_id,
        name=copy_name,
        language=src.language,
        entry_file=src.entry_file,
        notes=src.notes or "",
        created_at=now,
        updated_at=now,
    )
    db.add(clone)
    db.flush()

    new_keys: list[str] = []
    try:
        for node in src.nodes:
            new_node = FileNode(
                id=new_uuid(),
                project_id=clone.id,
                path=node.path,
                name=node.name,
                is_folder=node.is_folder,
                content="",
                created_at=now,
                updated_at=now,
            )
            if not node.is_folder:
                if is_docx_path(node.path):
                    raw_bytes = _read_node_raw_bytes(storage, current_user.id, node)
                    new_key = build_object_key(current_user.id, clone.id, new_node.id)
                    meta = storage.put_bytes(new_key, raw_bytes, content_type=DOCX_MIME)
                    new_node.object_key = meta.key
                    new_node.content_size_bytes = meta.size_bytes
                    new_node.content_sha256 = meta.sha256
                    new_keys.append(meta.key)
                else:
                    text_content = _read_node_content(storage, current_user.id, node)
                    new_key, _, _ = _upload_file_node(storage, current_user.id, clone.id, new_node, text_content)
                    new_keys.append(new_key)
            db.add(new_node)

        for n in src.note_docs:
            new_note_id = new_uuid()
            fmt = getattr(n, "format", "docx") or "docx"
            new_note = Note(
                id=new_note_id,
                user_id=current_user.id,
                project_id=clone.id,
                title=n.title,
                format=fmt,
                mime_type=getattr(n, "mime_type", DOCX_MIME),
                created_at=now,
                updated_at=now,
            )
            if n.object_key:
                try:
                    raw_n = storage.get_bytes(n.object_key)
                    target_key = (
                        build_note_docx_object_key(current_user.id, clone.id, new_note_id)
                        if fmt == "docx"
                        else build_note_object_key(current_user.id, clone.id, new_note_id)
                    )
                    meta_n = storage.put_bytes(
                        target_key,
                        raw_n,
                        content_type=DOCX_MIME if fmt == "docx" else "application/json; charset=utf-8",
                    )
                    new_note.object_key = meta_n.key
                    new_note.content_size_bytes = meta_n.size_bytes
                    new_note.content_sha256 = meta_n.sha256
                    new_keys.append(meta_n.key)
                except StorageObjectNotFoundError:
                    pass
            db.add(new_note)

        log_activity(db, current_user.id, "project_created", f"Duplicated project '{src.name}' as '{clone.name}'", clone.id)
        db.commit()
        db.refresh(clone)
    except Exception:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise
    return clone


@router.post("/{project_id}/restore", response_model=ProjectOut)
def restore_project(
    project_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Restore a soft-deleted project from the Bin with all associated files, notes, and S3 objects intact."""
    verify_csrf(request)
    project = get_owned_project(db, project_id, current_user, include_deleted=True)
    if project.deleted_at is None:
        return project
    if project.folder_id:
        exists_folder = (
            db.query(ProjectFolder.id)
            .filter(ProjectFolder.id == project.folder_id, ProjectFolder.user_id == current_user.id)
            .first()
        )
        if not exists_folder:
            project.folder_id = None
    project.deleted_at = None
    project.updated_at = datetime.now(timezone.utc)
    log_activity(db, current_user.id, "project_restored", f"Restored project '{project.name}' from Bin", project.id)
    db.commit()
    db.refresh(project)
    return project


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: str,
    request: Request,
    permanent: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Move a project to the Bin (default) or permanently delete it and purge its S3 objects (?permanent=true)."""
    verify_csrf(request)
    project = get_owned_project(db, project_id, current_user, include_deleted=True)
    proj_name = project.name

    if not permanent:
        now = datetime.now(timezone.utc)
        project.deleted_at = now
        project.updated_at = now
        log_activity(db, current_user.id, "project_trashed", f"Moved project '{proj_name}' to Bin", project.id)
        db.commit()
        return

    prefix = build_project_prefix(current_user.id, project.id)
    log_activity(db, current_user.id, "project_deleted", f"Permanently deleted project '{proj_name}'", None)
    db.delete(project)
    db.commit()
    try:
        storage = get_storage_backend()
        storage.delete_prefix(prefix)
    except Exception as exc:
        logger.warning("Could not purge storage prefix=%s after project delete: %s", prefix, type(exc).__name__)


@router.post("/{project_id}/nodes", response_model=list[FileNodeOut], status_code=status.HTTP_201_CREATED)
def create_node(
    project_id: str,
    body: CreateNodeRequest,
    changed_only: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, project_id, current_user)
    norm_path = normalize_rel_path(body.path)

    existing = (
        db.query(FileNode)
        .filter(FileNode.project_id == project.id, FileNode.path == norm_path)
        .first()
    )
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"'{norm_path}' already exists")

    created_folders = ensure_parent_folders(db, project.id, norm_path)
    storage = get_storage_backend()

    node = FileNode(
        id=new_uuid(),
        project_id=project.id,
        path=norm_path,
        name=PurePosixPath(norm_path).name,
        is_folder=body.is_folder,
        content="",
    )
    new_keys: list[str] = []
    overrides: dict[str, str] = {}
    try:
        if not body.is_folder:
            key, _, ser = _upload_file_node(storage, current_user.id, project.id, node, body.content)
            new_keys.append(key)
            overrides[node.id] = ser
        db.add(node)
        project.updated_at = datetime.now(timezone.utc)
        log_activity(
            db,
            current_user.id,
            "folder_created" if body.is_folder else "file_created",
            f"{'Folder' if body.is_folder else 'File'} '{norm_path}' in {project.name}",
            project.id,
        )
        db.commit()
        if changed_only:
            db.refresh(node)
            for cf in created_folders:
                db.refresh(cf)
    except StorageError as exc:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=f"Storage upload failed: {exc}")
    except Exception:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise

    if changed_only:
        return _serialize_nodes(storage, current_user.id, [*created_folders, node], overrides=overrides, skip_storage_reads=True)

    all_nodes = db.query(FileNode).filter(FileNode.project_id == project.id).all()
    return _serialize_nodes(storage, current_user.id, all_nodes, overrides=overrides)


@router.post("/{project_id}/nodes/bulk", response_model=list[FileNodeOut], status_code=status.HTTP_201_CREATED)
def bulk_create_nodes(
    project_id: str,
    body: BulkCreateNodesRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Upload multiple files and nested folders in a single atomic transaction."""
    project = get_owned_project(db, project_id, current_user)
    existing_by_path = {
        n.path: n
        for n in db.query(FileNode).filter(FileNode.project_id == project.id).all()
    }
    now = datetime.now(timezone.utc)
    storage = get_storage_backend()

    # Validate conflicts before uploading any objects to storage
    for item in body.nodes:
        norm_path = normalize_rel_path(item.path)
        parts = norm_path.split("/")
        for i in range(1, len(parts)):
            folder_path = "/".join(parts[:i])
            if folder_path in existing_by_path and not existing_by_path[folder_path].is_folder:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Path conflict: '{folder_path}' is a file",
                )
        existing = existing_by_path.get(norm_path)
        if existing and existing.is_folder != item.is_folder:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Type conflict at '{norm_path}'",
            )

    new_keys: list[str] = []
    overrides: dict[str, str] = {}
    try:
        for item in body.nodes:
            norm_path = normalize_rel_path(item.path)
            parts = norm_path.split("/")
            for i in range(1, len(parts)):
                folder_path = "/".join(parts[:i])
                if folder_path not in existing_by_path:
                    folder_node = FileNode(
                        id=new_uuid(),
                        project_id=project.id,
                        path=folder_path,
                        name=parts[i - 1],
                        is_folder=True,
                        content="",
                    )
                    db.add(folder_node)
                    existing_by_path[folder_path] = folder_node

            existing = existing_by_path.get(norm_path)
            if existing:
                if body.overwrite and not existing.is_folder and not item.is_folder:
                    key, is_new, ser = _upload_file_node(storage, current_user.id, project.id, existing, item.content)
                    if is_new:
                        new_keys.append(key)
                    existing.updated_at = now
                    overrides[existing.id] = ser
            else:
                new_node = FileNode(
                    id=new_uuid(),
                    project_id=project.id,
                    path=norm_path,
                    name=parts[-1],
                    is_folder=item.is_folder,
                    content="",
                )
                if not item.is_folder:
                    key, _, ser = _upload_file_node(storage, current_user.id, project.id, new_node, item.content)
                    new_keys.append(key)
                    overrides[new_node.id] = ser
                db.add(new_node)
                existing_by_path[norm_path] = new_node

        project.updated_at = now
        file_count = sum(1 for i in body.nodes if not i.is_folder)
        log_activity(db, current_user.id, "bulk_upload", f"Uploaded {file_count} files into {project.name}", project.id)
        db.commit()
    except StorageError as exc:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=f"Bulk storage upload failed: {exc}")
    except Exception:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise

    all_nodes = db.query(FileNode).filter(FileNode.project_id == project.id).all()
    return _serialize_nodes(storage, current_user.id, all_nodes, overrides=overrides)


@router.patch("/{project_id}/nodes/{node_id}", response_model=list[FileNodeOut])
def update_node(
    project_id: str,
    node_id: str,
    body: UpdateNodeRequest,
    changed_only: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, project_id, current_user)
    node = db.query(FileNode).filter(FileNode.id == node_id, FileNode.project_id == project.id).first()
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File or folder not found")

    now = datetime.now(timezone.utc)
    changed_nodes: list[FileNode] = [node]
    overwritten_keys_to_delete: list[str] = []

    if body.new_path is not None:
        new_path = normalize_rel_path(body.new_path)
        if new_path != node.path:
            if node.is_folder and new_path.startswith(node.path + "/"):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot move a folder into itself or its subfolder",
                )

            conflict = (
                db.query(FileNode)
                .filter(FileNode.project_id == project.id, FileNode.path == new_path)
                .first()
            )
            if conflict:
                if body.overwrite and not node.is_folder and not conflict.is_folder:
                    # Confirmed file overwrite: keep moved file's id, content, and S3 object key intact.
                    if conflict.object_key:
                        overwritten_keys_to_delete.append(conflict.object_key)
                    if project.entry_file == conflict.path:
                        project.entry_file = new_path
                    db.delete(conflict)
                    db.flush()
                else:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=f"'{new_path}' already exists",
                    )

            descendants: list[FileNode] = []
            if node.is_folder:
                old_prefix = node.path
                like_pattern = f"{_escape_like_prefix(old_prefix)}/%"
                descendants = (
                    db.query(FileNode)
                    .filter(
                        FileNode.project_id == project.id,
                        FileNode.path.like(like_pattern, escape="\\"),
                    )
                    .all()
                )
                proposed = {new_path + d.path[len(old_prefix):] for d in descendants}
                existing_paths = {
                    n.path
                    for n in db.query(FileNode).filter(FileNode.project_id == project.id).all()
                    if n.path != old_prefix and not n.path.startswith(old_prefix + "/")
                }
                if proposed & existing_paths:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Destination folder has conflicting paths",
                    )

            created_folders = ensure_parent_folders(db, project.id, new_path)
            changed_nodes.extend(created_folders)
            old_path = node.path

            if node.is_folder:
                for desc in descendants:
                    desc.path = new_path + desc.path[len(old_path):]
                    desc.updated_at = now
                changed_nodes.extend(descendants)
                if project.entry_file.startswith(old_path + "/"):
                    project.entry_file = new_path + project.entry_file[len(old_path):]
            else:
                if project.entry_file == old_path:
                    project.entry_file = new_path

            node.path = new_path
            node.name = PurePosixPath(new_path).name
            node.updated_at = now
            log_activity(db, current_user.id, "node_renamed", f"Moved/renamed '{old_path}' -> '{new_path}'", project.id)

    storage = get_storage_backend()
    overrides: dict[str, str] = {}
    new_keys: list[str] = []

    if body.content is not None and not node.is_folder:
        try:
            key, is_new, ser = _upload_file_node(storage, current_user.id, project.id, node, body.content)
            if is_new:
                new_keys.append(key)
        except StorageError as exc:
            db.rollback()
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=f"Could not save file to storage: {exc}")
        node.updated_at = now
        overrides[node.id] = ser
        log_activity(db, current_user.id, "file_saved", f"Saved '{node.path}' in {project.name}", project.id)

    project.updated_at = now
    try:
        db.commit()
    except (IntegrityError, OperationalError) as exc:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A concurrent file or folder change conflicted with this move. Please refresh and try again.",
        ) from exc
    except Exception:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise

    # Purge overwritten target objects only AFTER SQLite commit succeeds (never lose the moved file)
    for old_key in overwritten_keys_to_delete:
        try:
            _assert_owned_object_key(current_user.id, project.id, old_key)
            storage.delete(old_key)
        except Exception as exc:
            logger.warning("Failed deleting overwritten object key=%s: %s", old_key, type(exc).__name__)

    if changed_only:
        unique_changed = list({n.id: n for n in changed_nodes}.values())
        return _serialize_nodes(
            storage,
            current_user.id,
            unique_changed,
            overrides=overrides,
            skip_storage_reads=True,
        )

    all_nodes = db.query(FileNode).filter(FileNode.project_id == project.id).all()
    return _serialize_nodes(storage, current_user.id, all_nodes, overrides=overrides)


def _escape_like_prefix(prefix: str) -> str:
    return (
        prefix.replace("\\", "\\\\")
        .replace("%", "\\%")
        .replace("_", "\\_")
    )


@router.delete("/{project_id}/nodes/{node_id}", response_model=list[FileNodeOut])
def delete_node(
    project_id: str,
    node_id: str,
    request: Request,
    changed_only: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    verify_csrf(request)
    project = get_owned_project(db, project_id, current_user)
    if node_id == project.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file ID (matches project ID). Use the Delete Project action to delete a project.",
        )

    node = db.query(FileNode).filter(FileNode.id == node_id, FileNode.project_id == project.id).first()
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File or folder not found")

    target_path = node.path
    is_folder = bool(node.is_folder)
    keys_to_delete: list[str] = []
    if is_folder:
        like_pattern = f"{_escape_like_prefix(target_path)}/%"
        descendants = (
            db.query(FileNode)
            .filter(
                FileNode.project_id == project.id,
                FileNode.path.like(like_pattern, escape="\\"),
            )
            .all()
        )
        keys_to_delete.extend([d.object_key for d in descendants if not d.is_folder and d.object_key])
        db.query(FileNode).filter(
            FileNode.project_id == project.id,
            FileNode.path.like(like_pattern, escape="\\"),
        ).delete(synchronize_session=False)
    else:
        if node.object_key:
            keys_to_delete.append(node.object_key)

    db.delete(node)
    db.flush()

    remaining_nodes = db.query(FileNode).filter(FileNode.project_id == project.id).all()
    if project.entry_file == target_path or (is_folder and project.entry_file.startswith(f"{target_path}/")):
        fallback_runnable = next(
            (n.path for n in remaining_nodes if not n.is_folder and n.path.lower().endswith((".java", ".py"))),
            "",
        )
        project.entry_file = fallback_runnable

    project.updated_at = datetime.now(timezone.utc)
    log_activity(
        db,
        current_user.id,
        "node_deleted",
        f"Deleted {'folder' if is_folder else 'file'} '{target_path}' from {project.name}",
        project.id,
    )
    db.commit()

    storage = get_storage_backend()
    for obj_key in keys_to_delete:
        try:
            _assert_owned_object_key(current_user.id, project.id, obj_key)
            storage.delete(obj_key)
        except Exception as exc:
            logger.warning("Failed deleting object key=%s after node removal: %s", obj_key, type(exc).__name__)

    if changed_only:
        return []
    return _serialize_nodes(storage, current_user.id, remaining_nodes)


@router.post("/{project_id}/nodes/upload-binary", response_model=list[FileNodeOut], status_code=status.HTTP_201_CREATED)
async def upload_binary_node(
    project_id: str,
    request: Request,
    file: UploadFile = File(...),
    path: str | None = Form(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Upload a real binary .docx Word document via multipart form-data and store it safely in S3/storage."""
    verify_csrf(request)
    project = get_owned_project(db, project_id, current_user)
    raw_name = (path or file.filename or "").strip()
    norm_path = normalize_rel_path(raw_name)
    reject_unsupported_office_doc(norm_path)
    if not is_docx_path(norm_path):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Binary upload only accepts .docx Microsoft Word documents.",
        )

    raw_bytes = await file.read(_max_file_bytes() + 1)
    if len(raw_bytes) > _max_file_bytes():
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Word document exceeds the {settings.max_file_size_mb} MB size limit.",
        )

    ensure_parent_folders(db, project.id, norm_path)
    existing = (
        db.query(FileNode)
        .filter(FileNode.project_id == project.id, FileNode.path == norm_path)
        .first()
    )
    if existing and existing.is_folder:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"'{norm_path}' is a folder")

    storage = get_storage_backend()
    now = datetime.now(timezone.utc)
    new_keys: list[str] = []
    overrides: dict[str, str] = {}

    if existing:
        node = existing
        action_name = "file_saved"
    else:
        node = FileNode(
            id=new_uuid(),
            project_id=project.id,
            path=norm_path,
            name=PurePosixPath(norm_path).name,
            is_folder=False,
            content="",
        )
        db.add(node)
        action_name = "file_created"

    try:
        key, is_new, ser = _upload_file_node(storage, current_user.id, project.id, node, raw_bytes)
        if is_new:
            new_keys.append(key)
        node.updated_at = now
        project.updated_at = now
        overrides[node.id] = ser
        log_activity(db, current_user.id, action_name, f"Uploaded Word document '{norm_path}' in {project.name}", project.id)
        db.commit()
    except HTTPException:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise
    except StorageError as exc:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=f"Storage upload failed: {exc}")
    except Exception:
        db.rollback()
        _rollback_new_keys(storage, new_keys)
        raise

    all_nodes = db.query(FileNode).filter(FileNode.project_id == project.id).all()
    return _serialize_nodes(storage, current_user.id, all_nodes, overrides=overrides)


@router.get("/{project_id}/nodes/{node_id}/download")
def download_node_file(
    project_id: str,
    node_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Download an individual project file (streams raw binary .docx bytes cleanly without exposing S3 URLs)."""
    project = get_owned_project(db, project_id, current_user)
    node = (
        db.query(FileNode)
        .filter(FileNode.id == node_id, FileNode.project_id == project.id, FileNode.is_folder.is_(False))
        .first()
    )
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    storage = get_storage_backend()
    raw_bytes = _read_node_raw_bytes(storage, current_user.id, node)
    media_type = _guess_content_type(node.path)
    safe_filename = "".join(c if c.isalnum() or c in ("-", "_", ".", " ") else "_" for c in node.name).strip() or "document.docx"
    return StreamingResponse(
        io.BytesIO(raw_bytes),
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{safe_filename}"',
            "Content-Length": str(len(raw_bytes)),
        },
    )


@router.get("/{project_id}/export")
def export_project_zip(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, project_id, current_user)
    storage = get_storage_backend()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for node in sorted(project.nodes, key=lambda n: n.path.lower()):
            if not node.is_folder:
                if is_docx_path(node.path):
                    zf.writestr(node.path, _read_node_raw_bytes(storage, current_user.id, node))
                else:
                    zf.writestr(node.path, _read_node_content(storage, current_user.id, node))
    buf.seek(0)
    safe_name = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in project.name) or "project"
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}.zip"'},
    )
