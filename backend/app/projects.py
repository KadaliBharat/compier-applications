import io
import zipfile
from datetime import datetime, timezone
from pathlib import PurePosixPath

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from .auth import get_current_user
from .database import get_db
from .models import FileNode, Project, User
from .schemas import (
    BulkCreateNodesRequest,
    CreateNodeRequest,
    CreateProjectRequest,
    FileNodeOut,
    ImportWorkspaceRequest,
    ProjectOut,
    ProjectWithFilesOut,
    UpdateNodeRequest,
    UpdateProjectRequest,
)
from .security import log_activity
from .templates import JAVA_STARTER_FILES, PYTHON_STARTER_FILES

router = APIRouter(prefix="/api/projects", tags=["projects"])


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


def ensure_parent_folders(db: Session, project_id: str, path: str) -> None:
    """Create missing intermediate folder FileNodes for a nested path."""
    parts = path.split("/")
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
            db.add(
                FileNode(
                    project_id=project_id,
                    path=folder_path,
                    name=parts[i - 1],
                    is_folder=True,
                    content="",
                )
            )


def get_owned_project(db: Session, project_id: str, user: User) -> Project:
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == user.id).first()
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    return project


@router.get("", response_model=list[ProjectOut])
def list_projects(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return (
        db.query(Project)
        .filter(Project.user_id == current_user.id)
        .order_by(Project.updated_at.desc())
        .all()
    )


@router.post("", response_model=ProjectWithFilesOut, status_code=status.HTTP_201_CREATED)
def create_project(
    body: CreateProjectRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    starter = JAVA_STARTER_FILES if body.language == "java" else PYTHON_STARTER_FILES
    entry = "src/Main.java" if body.language == "java" else "main.py"

    project = Project(
        user_id=current_user.id,
        name=body.name.strip(),
        language=body.language,
        entry_file=entry,
        notes="",
    )
    db.add(project)
    db.flush()

    for item in starter:
        db.add(
            FileNode(
                project_id=project.id,
                path=item["path"],
                name=item["path"].rsplit("/", 1)[-1],
                is_folder=item["is_folder"],
                content=item["content"],
            )
        )
    log_activity(db, current_user.id, "project_created", f"Created {body.language} project '{project.name}'", project.id)
    db.commit()
    db.refresh(project)
    return project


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

    project = Project(
        user_id=current_user.id,
        name=proj_name[:120],
        language=body.language,
        entry_file=normalize_rel_path(body.entry_file),
        notes=body.notes or "",
    )
    db.add(project)
    db.flush()

    seen_paths: set[str] = set()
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
                db.add(
                    FileNode(
                        project_id=project.id,
                        path=parent_path,
                        name=parts[i - 1],
                        is_folder=True,
                        content="",
                    )
                )
        db.add(
            FileNode(
                project_id=project.id,
                path=norm_path,
                name=parts[-1],
                is_folder=item.is_folder,
                content="" if item.is_folder else item.content,
            )
        )

    log_activity(db, current_user.id, "guest_imported", f"Imported guest workspace '{project.name}'", project.id)
    db.commit()
    db.refresh(project)
    return project


@router.get("/{project_id}", response_model=ProjectWithFilesOut)
def get_project(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, project_id, current_user)
    project.nodes.sort(key=lambda n: (not n.is_folder, n.path.lower()))
    return project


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
        if norm_entry != project.entry_file:
            project.entry_file = norm_entry
            changes.append(f"entry={norm_entry}")
    if body.notes is not None:
        project.notes = body.notes
    project.updated_at = datetime.now(timezone.utc)
    if changes:
        log_activity(db, current_user.id, "project_modified", f"Project '{project.name}': {', '.join(changes)}", project.id)
    db.commit()
    db.refresh(project)
    return project


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, project_id, current_user)
    proj_name = project.name
    log_activity(db, current_user.id, "project_deleted", f"Deleted project '{proj_name}'", None)
    db.delete(project)
    db.commit()


@router.post("/{project_id}/nodes", response_model=list[FileNodeOut], status_code=status.HTTP_201_CREATED)
def create_node(
    project_id: str,
    body: CreateNodeRequest,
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

    ensure_parent_folders(db, project.id, norm_path)

    node = FileNode(
        project_id=project.id,
        path=norm_path,
        name=PurePosixPath(norm_path).name,
        is_folder=body.is_folder,
        content="" if body.is_folder else body.content,
    )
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

    return (
        db.query(FileNode)
        .filter(FileNode.project_id == project.id)
        .order_by(FileNode.is_folder.desc(), FileNode.path.asc())
        .all()
    )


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

    for item in body.nodes:
        norm_path = normalize_rel_path(item.path)
        parts = norm_path.split("/")
        for i in range(1, len(parts)):
            folder_path = "/".join(parts[:i])
            if folder_path in existing_by_path:
                if not existing_by_path[folder_path].is_folder:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=f"Path conflict: '{folder_path}' is a file",
                    )
            else:
                folder_node = FileNode(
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
            if existing.is_folder != item.is_folder:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Type conflict at '{norm_path}'",
                )
            if body.overwrite and not existing.is_folder and not item.is_folder:
                existing.content = item.content
                existing.updated_at = now
        else:
            new_node = FileNode(
                project_id=project.id,
                path=norm_path,
                name=parts[-1],
                is_folder=item.is_folder,
                content="" if item.is_folder else item.content,
            )
            db.add(new_node)
            existing_by_path[norm_path] = new_node

    project.updated_at = now
    file_count = sum(1 for i in body.nodes if not i.is_folder)
    log_activity(db, current_user.id, "bulk_upload", f"Uploaded {file_count} files into {project.name}", project.id)
    db.commit()

    return (
        db.query(FileNode)
        .filter(FileNode.project_id == project.id)
        .order_by(FileNode.is_folder.desc(), FileNode.path.asc())
        .all()
    )


@router.patch("/{project_id}/nodes/{node_id}", response_model=list[FileNodeOut])
def update_node(
    project_id: str,
    node_id: str,
    body: UpdateNodeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, project_id, current_user)
    node = db.query(FileNode).filter(FileNode.id == node_id, FileNode.project_id == project.id).first()
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File or folder not found")

    now = datetime.now(timezone.utc)

    if body.new_path is not None:
        new_path = normalize_rel_path(body.new_path)
        if new_path != node.path:
            if node.is_folder and new_path.startswith(node.path + "/"):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot move a folder into itself")

            conflict = (
                db.query(FileNode)
                .filter(FileNode.project_id == project.id, FileNode.path == new_path)
                .first()
            )
            if conflict:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"'{new_path}' already exists")

            if node.is_folder:
                # Check if any descendant path would collide after moving
                descendants = (
                    db.query(FileNode)
                    .filter(FileNode.project_id == project.id, FileNode.path.like(f"{node.path}/%"))
                    .all()
                )
                old_prefix = node.path
                proposed = {new_path + d.path[len(old_prefix):] for d in descendants}
                existing_paths = {
                    n.path
                    for n in db.query(FileNode).filter(FileNode.project_id == project.id).all()
                    if n.path != old_prefix and not n.path.startswith(old_prefix + "/")
                }
                if proposed & existing_paths:
                    raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Destination folder has conflicting paths")

            ensure_parent_folders(db, project.id, new_path)
            old_path = node.path

            if node.is_folder:
                descendants = (
                    db.query(FileNode)
                    .filter(FileNode.project_id == project.id, FileNode.path.like(f"{old_path}/%"))
                    .all()
                )
                for desc in descendants:
                    desc.path = new_path + desc.path[len(old_path):]
                    desc.updated_at = now
                if project.entry_file.startswith(old_path + "/"):
                    project.entry_file = new_path + project.entry_file[len(old_path):]
            else:
                if project.entry_file == old_path:
                    project.entry_file = new_path

            node.path = new_path
            node.name = PurePosixPath(new_path).name
            node.updated_at = now
            log_activity(db, current_user.id, "node_renamed", f"Renamed '{old_path}' -> '{new_path}'", project.id)

    if body.content is not None and not node.is_folder:
        node.content = body.content
        node.updated_at = now
        # Avoid flooding activity log on every autosave keystroke; log at most once per 60s per file or rely on recent activity
        log_activity(db, current_user.id, "file_saved", f"Saved '{node.path}' in {project.name}", project.id)

    project.updated_at = now
    db.commit()

    return (
        db.query(FileNode)
        .filter(FileNode.project_id == project.id)
        .order_by(FileNode.is_folder.desc(), FileNode.path.asc())
        .all()
    )


@router.delete("/{project_id}/nodes/{node_id}", response_model=list[FileNodeOut])
def delete_node(
    project_id: str,
    node_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, project_id, current_user)
    node = db.query(FileNode).filter(FileNode.id == node_id, FileNode.project_id == project.id).first()
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File or folder not found")

    target_path = node.path
    if node.is_folder:
        db.query(FileNode).filter(
            FileNode.project_id == project.id,
            FileNode.path.like(f"{target_path}/%"),
        ).delete(synchronize_session=False)
    db.delete(node)
    project.updated_at = datetime.now(timezone.utc)
    log_activity(db, current_user.id, "node_deleted", f"Deleted '{target_path}' from {project.name}", project.id)
    db.commit()

    return (
        db.query(FileNode)
        .filter(FileNode.project_id == project.id)
        .order_by(FileNode.is_folder.desc(), FileNode.path.asc())
        .all()
    )


@router.get("/{project_id}/export")
def export_project_zip(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, project_id, current_user)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for node in project.nodes:
            if not node.is_folder:
                zf.writestr(node.path, node.content or "")
    buf.seek(0)
    safe_name = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in project.name) or "project"
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}.zip"'},
    )
