import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FilePlus,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Loader2,
  Pencil,
  PlayCircle,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { FileNode, NoteSummary } from "../types";
import { ModalShell } from "./ui/Primitives";
import { loadExplorerState, saveExplorerState } from "../utils/editorViewState";
import {
  buildTree,
  BulkUploadItem,
  fileToBulkUploadItems,
  readEntryRecursive,
  TreeItem,
} from "./fileTreeUtils";

export type { BulkUploadItem } from "./fileTreeUtils";

type CreateKind = "java" | "python" | "docx" | "folder";

interface FileTreeProps {
  userId?: string;
  projectId?: string;
  projectName?: string;
  nodes: FileNode[];
  activePath: string | null;
  entryFile: string;
  onSelectFile: (path: string) => void;
  onCreateNode: (path: string, isFolder: boolean, content?: string) => Promise<void>;
  onBulkUpload: (items: BulkUploadItem[]) => Promise<void>;
  onRenameNode: (node: FileNode, newPath: string, overwrite?: boolean) => Promise<void>;
  onMoveNode: (node: FileNode, destFolderPath: string, overwrite?: boolean) => Promise<void>;
  onDeleteNode: (node: FileNode) => Promise<void>;
  onSetEntryFile: (path: string) => void;
  onDownloadZip: () => void;
  onDownloadNode?: (node: FileNode) => void;
  notes?: NoteSummary[];
  noteSearch?: string;
  onNoteSearchChange?: (q: string) => void;
  onSelectNote?: (noteId: string) => void;
  onCreateNote?: (title?: string) => Promise<void>;
  onRenameNote?: (noteId: string, newTitle: string) => Promise<void>;
  onDuplicateNote?: (noteId: string) => Promise<void>;
  onDeleteNote?: (noteId: string) => Promise<void>;
  onDownloadNoteDocx?: (noteId: string) => Promise<void> | void;
  onImportDocxNote?: (file: File) => Promise<void>;
  isDark: boolean;
}

function getFileBadge(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".docx")) {
    return (
      <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-blue-600 text-[9px] font-bold text-white shrink-0">
        W
      </span>
    );
  }
  if (lower.endsWith(".java")) {
    return (
      <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-warning/15 text-[9px] font-bold text-warning shrink-0">
        J
      </span>
    );
  }
  if (lower.endsWith(".py")) {
    return (
      <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-info/15 text-[9px] font-bold text-info shrink-0">
        Py
      </span>
    );
  }
  if (lower.endsWith(".json")) {
    return <FileJson className="h-3.5 w-3.5 text-warning shrink-0" />;
  }
  if (lower.endsWith(".md")) {
    return <FileCode2 className="h-3.5 w-3.5 text-primary shrink-0" />;
  }
  return <FileText className="h-3.5 w-3.5 text-muted-foreground shrink-0" />;
}

export const FileTree: React.FC<FileTreeProps> = ({
  userId,
  projectId,
  projectName,
  nodes,
  activePath,
  entryFile,
  onSelectFile,
  onCreateNode,
  onBulkUpload,
  onRenameNode,
  onMoveNode,
  onDeleteNode,
  onSetEntryFile,
  onDownloadZip,
  onDownloadNode,
  notes = [],
  noteSearch = "",
  onNoteSearchChange,
  onSelectNote,
  onCreateNote,
  onRenameNote,
  onDuplicateNote,
  onDeleteNote,
  onDownloadNoteDocx,
  onImportDocxNote,
  isDark,
}) => {
  const noteImportInputRef = useRef<HTMLInputElement | null>(null);
  const submittingCreateRef = useRef(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() =>
    loadExplorerState(userId, projectId).expanded
  );
  const [notesExpanded, setNotesExpanded] = useState<boolean>(() =>
    loadExplorerState(userId, projectId).notesExpanded
  );
  const hydratedScopeRef = useRef<string>(`${userId || "guest"}:${projectId || ""}`);
  const [showNoteSearch, setShowNoteSearch] = useState(false);
  const [creatingNote, setCreatingNote] = useState(false);
  const [newNoteTitle, setNewNoteTitle] = useState("");
  const [renamingNoteId, setRenamingNoteId] = useState<string | null>(null);
  const [renameNoteValue, setRenameNoteValue] = useState("");
  const [confirmDeleteNote, setConfirmDeleteNote] = useState<NoteSummary | null>(null);
  const [creating, setCreating] = useState<{ parentPath: string; isFolder: boolean; kind: CreateKind } | null>(null);
  const [createValue, setCreateValue] = useState("");
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [isDragOver, setIsDragOver] = useState(false);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [dropTargetFolder, setDropTargetFolder] = useState<string | null>(null);
  const [moveTargetNode, setMoveTargetNode] = useState<FileNode | null>(null);
  const [moveDestFolder, setMoveDestFolder] = useState<string>("");
  const [movingBusy, setMovingBusy] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [conflictPrompt, setConflictPrompt] = useState<{
    node: FileNode;
    destFolder: string;
    targetPath: string;
  } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; node: FileNode } | null>(null);
  const [confirmDeleteNode, setConfirmDeleteNode] = useState<FileNode | null>(null);
  const [deletingNode, setDeletingNode] = useState(false);
  const [deleteNodeError, setDeleteNodeError] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const tree = useMemo(() => buildTree(nodes), [nodes]);
  const allFolderPaths = useMemo(
    () => nodes.filter((n) => n.is_folder).map((n) => n.path).sort((a, b) => a.localeCompare(b)),
    [nodes]
  );

  // Restore saved folder expansion state per user & project (defaults to collapsed only for unseen projects)
  useEffect(() => {
    const scope = `${userId || "guest"}:${projectId || ""}`;
    if (hydratedScopeRef.current === scope) return;
    hydratedScopeRef.current = scope;
    const saved = loadExplorerState(userId, projectId);
    setExpanded(saved.expanded);
    setNotesExpanded(saved.notesExpanded);
  }, [userId, projectId]);

  // Persist expansion state locally per user & project whenever the user toggles folders
  useEffect(() => {
    const scope = `${userId || "guest"}:${projectId || ""}`;
    if (hydratedScopeRef.current !== scope) return;
    saveExplorerState(userId, projectId, { expanded, notesExpanded });
  }, [userId, projectId, expanded, notesExpanded]);

  const handleCollapseAll = () => {
    setExpanded({});
    setNotesExpanded(false);
  };

  const handleExpandAll = () => {
    const next: Record<string, boolean> = {};
    for (const p of allFolderPaths) next[p] = true;
    setExpanded(next);
    if (onCreateNote) setNotesExpanded(true);
  };

  const isInvalidMoveTarget = (node: FileNode, destFolder: string) => {
    if (!node.is_folder) return false;
    return destFolder === node.path || destFolder.startsWith(`${node.path}/`);
  };

  const getParentFolder = (path: string) => {
    const idx = path.lastIndexOf("/");
    return idx === -1 ? "" : path.slice(0, idx);
  };

  const attemptMove = async (node: FileNode, destFolder: string, overwrite = false) => {
    const cleanDest = destFolder.replace(/\\/g, "/").trim().replace(/^\/+|\/+$/g, "");
    const targetPath = cleanDest ? `${cleanDest}/${node.name}` : node.name;
    if (targetPath === node.path) {
      setMoveTargetNode(null);
      return;
    }
    if (isInvalidMoveTarget(node, cleanDest)) {
      setMoveError("Cannot move a folder into itself or one of its subfolders.");
      return;
    }
    const existing = nodes.find((n) => n.path === targetPath && n.id !== node.id);
    if (existing && !overwrite) {
      if (node.is_folder || existing.is_folder) {
        setMoveError(`Cannot move "${node.name}": '${targetPath}' already exists as a ${existing.is_folder ? "folder" : "file"}.`);
        return;
      }
      setConflictPrompt({ node, destFolder: cleanDest, targetPath });
      return;
    }
    if (node.is_folder) {
      const existingPaths = new Set(
        nodes
          .filter((n) => n.path !== node.path && !n.path.startsWith(`${node.path}/`))
          .map((n) => n.path)
      );
      const hasSubConflict = nodes
        .filter((n) => n.path.startsWith(`${node.path}/`))
        .some((d) => existingPaths.has(targetPath + d.path.slice(node.path.length)));
      if (hasSubConflict) {
        setMoveError("Destination folder has conflicting nested paths.");
        return;
      }
    }
    setMovingBusy(true);
    setMoveError(null);
    try {
      await onMoveNode(node, cleanDest, overwrite);
      if (cleanDest) {
        setExpanded((prev) => ({ ...prev, [cleanDest]: true }));
      }
      setMoveTargetNode(null);
      setConflictPrompt(null);
    } catch (err) {
      setMoveError(err instanceof Error ? err.message : "Failed to move item.");
    } finally {
      setMovingBusy(false);
    }
  };

  const openMoveDialog = (node: FileNode) => {
    setMoveError(null);
    setMoveDestFolder(getParentFolder(node.path));
    setMoveTargetNode(node);
  };

  const toolButtonClass = `p-1.5 rounded-lg transition ${
    isDark
      ? "text-muted-foreground hover:bg-card/[0.08] hover:text-foreground"
      : "text-muted-foreground hover:bg-secondary"
  }`;

  useEffect(() => {
    folderInputRef.current?.setAttribute("webkitdirectory", "");
    folderInputRef.current?.setAttribute("directory", "");
  }, []);

  const toggleFolder = (path: string) => {
    setExpanded((prev) => ({ ...prev, [path]: !(prev[path] === true) }));
  };

  const startCreate = (parentPath: string, isFolder: boolean, kind: CreateKind = isFolder ? "folder" : "java") => {
    if (parentPath) {
      setExpanded((prev) => ({ ...prev, [parentPath]: true }));
    }
    submittingCreateRef.current = false;
    setShowNewMenu(false);
    setCreating({ parentPath, isFolder, kind });
    setCreateValue("");
  };

  const submitCreate = async () => {
    if (!creating || submittingCreateRef.current) return;
    submittingCreateRef.current = true;
    let raw = createValue.trim().replace(/^\/+|\/+$/g, "");
    const { parentPath, isFolder, kind } = creating;
    setCreating(null);
    setCreateValue("");
    if (!raw) {
      submittingCreateRef.current = false;
      return;
    }
    if (!isFolder && !raw.includes(".")) {
      if (kind === "docx") raw = `${raw}.docx`;
      else if (kind === "java") raw = `${raw}.java`;
      else if (kind === "python") raw = `${raw}.py`;
    }
    const fullPath = parentPath ? `${parentPath}/${raw}` : raw;
    try {
      await onCreateNode(fullPath, isFolder);
    } finally {
      submittingCreateRef.current = false;
    }
  };

  const startRename = (node: FileNode) => {
    setRenamingId(node.id);
    setRenameValue(node.name);
  };

  const submitRename = async (node: FileNode) => {
    const newName = renameValue.trim().replace(/\//g, "");
    setRenamingId(null);
    if (!newName || newName === node.name) return;
    const idx = node.path.lastIndexOf("/");
    const newPath = idx === -1 ? newName : `${node.path.slice(0, idx)}/${newName}`;
    await onRenameNode(node, newPath);
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploadError(null);
    const items: BulkUploadItem[] = [];
    try {
      for (const file of Array.from(files)) {
        items.push(...(await fileToBulkUploadItems(file)));
      }
      if (items.length > 0) {
        await onBulkUpload(items);
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Failed to upload selected file.");
    } finally {
      e.target.value = "";
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    setDropTargetFolder(null);
    setUploadError(null);
    // Internal node drag to project root
    const internalNodeId = e.dataTransfer.getData("application/x-codz-node") || draggingNodeId;
    if (internalNodeId) {
      setDraggingNodeId(null);
      const dragged = nodes.find((n) => n.id === internalNodeId);
      if (dragged && getParentFolder(dragged.path) !== "") {
        await attemptMove(dragged, "");
      }
      return;
    }
    const dtItems = e.dataTransfer.items;
    const collected: BulkUploadItem[] = [];
    try {
      if (dtItems && dtItems.length > 0) {
        for (const item of Array.from(dtItems)) {
          const entry = item.webkitGetAsEntry?.();
          if (entry) {
            collected.push(...(await readEntryRecursive(entry)));
          }
        }
      } else if (e.dataTransfer.files.length > 0) {
        for (const f of Array.from(e.dataTransfer.files)) {
          collected.push(...(await fileToBulkUploadItems(f)));
        }
      }
      if (collected.length > 0) {
        await onBulkUpload(collected);
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Failed to upload dropped file.");
    }
  };

  const renderInlineCreate = (parentPath: string, depth: number) => {
    if (!creating || creating.parentPath !== parentPath) return null;
    const placeholder =
      creating.kind === "folder"
        ? "folder_name"
        : creating.kind === "docx"
        ? "Notes.docx"
        : creating.kind === "python"
        ? "script.py"
        : "Main.java / app.py";
    return (
      <div
        style={{ paddingLeft: `${depth * 13 + 12}px` }}
        className="flex items-center gap-1.5 py-1 pr-2"
      >
        {creating.isFolder ? (
          <Folder className="h-3.5 w-3.5 text-primary shrink-0" />
        ) : creating.kind === "docx" ? (
          <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-blue-600 text-[9px] font-bold text-white shrink-0">
            W
          </span>
        ) : (
          <FileCode2 className="h-3.5 w-3.5 text-info shrink-0" />
        )}
        <input
          autoFocus
          value={createValue}
          onChange={(e) => setCreateValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submitCreate();
            if (e.key === "Escape") setCreating(null);
          }}
          onBlur={submitCreate}
          placeholder={placeholder}
          className={`w-full rounded-md px-2 py-0.5 text-xs border focus:outline-none ${
            isDark
              ? "bg-editor border-primary text-primary-foreground"
              : "bg-card border-primary text-foreground"
          }`}
        />
      </div>
    );
  };

  const renderItems = (items: TreeItem[], depth: number) => {
    return items.map(({ node, children }) => {
      const isOpen = expanded[node.path] === true;
      const isActive = !node.is_folder && activePath === node.path;
      const isEntry = !node.is_folder && entryFile === node.path;
      const isRunnable = node.path.endsWith(".py") || node.path.endsWith(".java");
      const isTemp = node.id.startsWith("temp-");
      const draggingNode = draggingNodeId ? nodes.find((n) => n.id === draggingNodeId) : undefined;
      const isDropHere = node.is_folder && dropTargetFolder === node.path;
      const isDropInvalid = Boolean(
        draggingNode && node.is_folder && (draggingNode.id === node.id || isInvalidMoveTarget(draggingNode, node.path))
      );

      return (
        <div key={node.id}>
          <div
            role="treeitem"
            tabIndex={0}
            draggable={renamingId !== node.id && !isTemp}
            aria-selected={isActive}
            aria-expanded={node.is_folder ? isOpen : undefined}
            style={{ paddingLeft: `${depth * 13 + 10}px` }}
            onDragStart={(e) => {
              if (renamingId === node.id || isTemp) {
                e.preventDefault();
                return;
              }
              e.stopPropagation();
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("application/x-codz-node", node.id);
              e.dataTransfer.setData("text/plain", node.path);
              setDraggingNodeId(node.id);
            }}
            onDragEnd={() => {
              setDraggingNodeId(null);
              setDropTargetFolder(null);
              setIsDragOver(false);
            }}
            onDragOver={(e) => {
              if (!node.is_folder) return;
              const isInternal =
                Boolean(draggingNodeId) || Array.from(e.dataTransfer.types || []).includes("application/x-codz-node");
              if (!isInternal) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = isDropInvalid ? "none" : "move";
              if (dropTargetFolder !== node.path) setDropTargetFolder(node.path);
            }}
            onDragLeave={(e) => {
              if (!node.is_folder) return;
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
              if (dropTargetFolder === node.path) setDropTargetFolder(null);
            }}
            onDrop={async (e) => {
              if (!node.is_folder) return;
              const internalId = e.dataTransfer.getData("application/x-codz-node") || draggingNodeId;
              if (!internalId) return;
              e.preventDefault();
              e.stopPropagation();
              setDropTargetFolder(null);
              setDraggingNodeId(null);
              setIsDragOver(false);
              const dragged = nodes.find((n) => n.id === internalId);
              if (!dragged) return;
              if (isInvalidMoveTarget(dragged, node.path) || dragged.id === node.id) {
                setMoveError("Cannot move a folder into itself or one of its subfolders.");
                return;
              }
              await attemptMove(dragged, node.path);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setCtxMenu({ x: e.clientX, y: e.clientY, node });
            }}
            onClick={() => {
              setCtxMenu(null);
              if (renamingId === node.id) return;
              if (node.is_folder) toggleFolder(node.path);
              else onSelectFile(node.path);
            }}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget || renamingId === node.id) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                if (node.is_folder) toggleFolder(node.path);
                else onSelectFile(node.path);
              }
            }}
            className={`group flex items-center justify-between pr-2 py-1.5 text-xs cursor-pointer rounded-lg mx-1.5 transition-all duration-100 ${
              isDropHere
                ? isDropInvalid
                  ? "bg-destructive/15 ring-1 ring-destructive/60 border-l-2 border-destructive"
                  : "bg-primary/25 ring-1 ring-primary border-l-2 border-primary"
                : isActive
                ? isDark
                  ? "bg-primary/15 text-primary font-medium border-l-2 border-primary"
                  : "bg-primary text-primary-foreground font-medium border-l-2 border-primary"
                : isDark
                ? "text-foreground hover:bg-card/[0.05] hover:text-foreground border-l-2 border-transparent"
                : "text-foreground hover:bg-secondary/70 border-l-2 border-transparent"
            } ${draggingNodeId === node.id ? "opacity-50" : ""}`}
          >
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              {node.is_folder ? (
                <>
                  {isOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0 transition-transform" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0 transition-transform" />
                  )}
                  {isOpen ? (
                    <FolderOpen className="h-3.5 w-3.5 text-primary shrink-0" />
                  ) : (
                    <Folder className="h-3.5 w-3.5 text-primary/80 shrink-0" />
                  )}
                </>
              ) : (
                <>
                  <span className="w-3 shrink-0" />
                  {getFileBadge(node.name)}
                </>
              )}

              {renamingId === node.id ? (
                <input
                  autoFocus
                  value={renameValue}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void submitRename(node);
                    if (e.key === "Escape") setRenamingId(null);
                  }}
                  onBlur={() => submitRename(node)}
                  className={`w-full rounded px-1.5 py-0.5 text-xs border focus:outline-none ${
                    isDark
                      ? "bg-editor border-primary text-primary-foreground"
                      : "bg-card border-primary text-foreground"
                  }`}
                />
              ) : (
                <span className="truncate">{node.name}</span>
              )}

              {isTemp && (
                <span className="ml-1 inline-flex items-center gap-0.5 text-[9px] font-medium text-warning shrink-0">
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  Creating
                </span>
              )}
              {isEntry && !isTemp && (
                <span
                  title="Default entry file"
                  className={`ml-1 rounded-full border px-1.5 py-0 text-[9px] font-semibold uppercase shrink-0 ${
                    isActive && !isDark
                      ? "bg-card/90 border-white/40 text-primary"
                      : "bg-success/15 border-success/30 text-success"
                  }`}
                >
                  main
                </span>
              )}
            </div>

            {renamingId !== node.id && !isTemp && (
              <div role="group" aria-label={`Actions for ${node.name}`} className="hidden group-hover:flex items-center gap-0.5 shrink-0 ml-1">
                {node.is_folder && (
                  <>
                    <button
                      type="button"
                      title="New file in folder"
                      onClick={(event) => { event.stopPropagation(); startCreate(node.path, false); }}
                      className="p-0.5 rounded hover:bg-card/10 text-muted-foreground hover:text-foreground"
                    >
                      <FilePlus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="New subfolder"
                      onClick={(event) => { event.stopPropagation(); startCreate(node.path, true); }}
                      className="p-0.5 rounded hover:bg-card/10 text-muted-foreground hover:text-foreground"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
                {!node.is_folder && isRunnable && !isEntry && (
                  <button
                    type="button"
                    title="Set as main entry file"
                    onClick={(event) => { event.stopPropagation(); onSetEntryFile(node.path); }}
                    className="p-0.5 rounded hover:bg-card/10 text-muted-foreground hover:text-success"
                  >
                    <PlayCircle className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  title="Move"
                  aria-label={`Move ${node.name}`}
                  onClick={(event) => { event.stopPropagation(); openMoveDialog(node); }}
                  className="p-0.5 rounded hover:bg-card/10 text-muted-foreground hover:text-foreground"
                >
                  <FolderInput className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title="Rename"
                  onClick={(event) => { event.stopPropagation(); startRename(node); }}
                  className="p-0.5 rounded hover:bg-card/10 text-muted-foreground hover:text-foreground"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title={node.is_folder ? "Delete folder" : "Delete file"}
                  aria-label={node.is_folder ? `Delete folder ${node.name}` : `Delete file ${node.name}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    setDeleteNodeError(null);
                    setConfirmDeleteNode(node);
                  }}
                  className="p-0.5 rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          {node.is_folder && isOpen && (
            <div className={isDark ? "border-l border-border/[0.05] ml-4" : "border-l border-border ml-4"}>
              {renderInlineCreate(node.path, depth)}
              {renderItems(children, depth)}
            </div>
          )}
        </div>
      );
    });
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
      className={`flex flex-col h-full select-none border-r transition-colors ${
        isDragOver
          ? "ring-2 ring-inset ring-primary bg-primary/10"
          : isDark
          ? "bg-background border-border/[0.07]"
          : "bg-muted border-border"
      }`}
    >
      {/* Explorer Header */}
      <div
        className={`flex items-center justify-between px-3 py-2.5 border-b ${
          isDark ? "border-border/[0.07]" : "border-border"
        }`}
      >
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
          Files
        </span>
        <div className="relative flex items-center gap-0.5">
          <button
            type="button"
            title="New File / Document"
            aria-label="New File menu"
            onClick={() => setShowNewMenu((v) => !v)}
            className={toolButtonClass}
          >
            <FilePlus className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="New Folder" onClick={() => startCreate("", true, "folder")} className={toolButtonClass}>
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Upload Files, .docx or .zip" onClick={() => uploadInputRef.current?.click()} className={toolButtonClass}>
            <Upload className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Upload Folder" onClick={() => folderInputRef.current?.click()} className={toolButtonClass}>
            <FolderUp className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Collapse All Folders" aria-label="Collapse All" onClick={handleCollapseAll} className={toolButtonClass}>
            <ChevronsDownUp className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Expand All Folders" aria-label="Expand All" onClick={handleExpandAll} className={toolButtonClass}>
            <ChevronsUpDown className="h-3.5 w-3.5" />
          </button>
          <button type="button" title="Download Project ZIP" onClick={onDownloadZip} className={toolButtonClass}>
            <Download className="h-3.5 w-3.5" />
          </button>
          {showNewMenu && (
            <>
              <button
                type="button"
                aria-label="Close new file menu"
                className="fixed inset-0 z-40 cursor-default"
                onClick={() => setShowNewMenu(false)}
              />
              <div
                role="menu"
                className={`absolute left-0 top-full z-50 mt-1 w-48 rounded-xl border shadow-2xl py-1 text-xs ${
                  isDark
                    ? "bg-popover border-border/20 text-foreground"
                    : "bg-card border-border text-foreground"
                }`}
              >
                <button
                  type="button"
                  onClick={() => startCreate("", false, "java")}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-primary/15"
                >
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-warning/15 text-[9px] font-bold text-warning">J</span>
                  <span>New Java File</span>
                </button>
                <button
                  type="button"
                  onClick={() => startCreate("", false, "python")}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-primary/15"
                >
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-info/15 text-[9px] font-bold text-info">Py</span>
                  <span>New Python File</span>
                </button>
                <button
                  type="button"
                  onClick={() => startCreate("", true, "folder")}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-primary/15"
                >
                  <Folder className="h-3.5 w-3.5 text-primary" />
                  <span>New Folder</span>
                </button>
                <div className="my-1 border-t border-border/20" />
                {onCreateNote && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowNewMenu(false);
                      setNotesExpanded(true);
                      setCreatingNote(true);
                      setNewNoteTitle("");
                    }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-primary/15"
                  >
                    <BookOpen className="h-3.5 w-3.5 text-indigo-400" />
                    <span>New Note</span>
                  </button>
                )}
              </div>
            </>
          )}
          <input ref={uploadInputRef} type="file" multiple className="hidden" onChange={handleUploadFiles} />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={handleUploadFiles}
          />
        </div>
      </div>

      {moveError && !moveTargetNode && (
        <div className="mx-2 mt-2 flex items-start justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
          <span>{moveError}</span>
          <button type="button" onClick={() => setMoveError(null)} className="font-bold hover:opacity-80">
            ×
          </button>
        </div>
      )}

      {uploadError && (
        <div className="mx-2 mt-2 flex items-start justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
          <span>{uploadError}</span>
          <button type="button" onClick={() => setUploadError(null)} className="font-bold hover:opacity-80">
            ×
          </button>
        </div>
      )}

      {/* Tree Content */}
      <div className="flex-1 overflow-y-auto py-1.5">
        {renderInlineCreate("", 0)}
        {tree.length === 0 && !creating ? (
          <div className="px-4 py-8 text-center text-xs text-muted-foreground space-y-3">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10 border border-primary/20 text-primary">
              <FolderUp className="h-5 w-5" />
            </div>
            <p className="leading-relaxed">
              Workspace is empty. Drop a folder here or upload your files:
            </p>
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-primary to-primary hover:from-primary hover:to-primary px-3 py-2 text-xs font-semibold text-primary-foreground shadow-glow transition"
              >
                <FolderUp className="h-3.5 w-3.5" />
                Upload Folder
              </button>
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  isDark
                    ? "border-border/10 hover:bg-card/[0.06] text-foreground"
                    : "border-border hover:bg-muted text-foreground"
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Files / .zip
              </button>
            </div>
          </div>
        ) : (
          renderItems(tree, 0)
        )}

        {/* Dedicated Programming Notes Section */}
        {onCreateNote && onSelectNote && (
          <div className="mt-2 border-t border-border/[0.07] pt-1.5">
            <div className="group flex items-center justify-between px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-card/[0.04]">
              <button
                type="button"
                onClick={() => setNotesExpanded((v) => !v)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                {notesExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                )}
                <BookOpen className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                <span className="truncate">Notes</span>
                <span className="ml-1 rounded bg-indigo-500/15 px-1.5 text-[10px] font-medium text-indigo-400">
                  {notes.length}
                </span>
              </button>
              <div className="flex items-center gap-0.5">
                {onNoteSearchChange && (
                  <button
                    type="button"
                    title="Search Notes"
                    aria-label="Search Notes"
                    onClick={() => {
                      setNotesExpanded(true);
                      setShowNoteSearch((v) => !v);
                    }}
                    className={`p-1 rounded hover:bg-card/10 ${showNoteSearch ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    <Search className="h-3 w-3" />
                  </button>
                )}
                {onImportDocxNote && (
                  <>
                    <button
                      type="button"
                      title="Import .docx into Notes"
                      aria-label="Import DOCX into Notes"
                      onClick={() => noteImportInputRef.current?.click()}
                      className="p-1 rounded text-muted-foreground hover:bg-card/10 hover:text-foreground"
                    >
                      <Upload className="h-3 w-3" />
                    </button>
                    <input
                      ref={noteImportInputRef}
                      type="file"
                      accept=".docx"
                      className="hidden"
                      onChange={async (ev) => {
                        const file = ev.target.files?.[0];
                        ev.target.value = "";
                        if (file) {
                          setNotesExpanded(true);
                          await onImportDocxNote(file);
                        }
                      }}
                    />
                  </>
                )}
                <button
                  type="button"
                  title="New Word Document / Note"
                  aria-label="New Note"
                  onClick={() => {
                    setNotesExpanded(true);
                    setCreatingNote(true);
                    setNewNoteTitle("");
                  }}
                  className="p-1 rounded text-muted-foreground hover:bg-card/10 hover:text-foreground"
                >
                  <FilePlus className="h-3 w-3" />
                </button>
              </div>
            </div>

            {notesExpanded && (
              <div className="ml-4 border-l border-border/[0.08] py-0.5">
                {showNoteSearch && onNoteSearchChange && (
                  <div className="px-2 py-1">
                    <input
                      type="text"
                      value={noteSearch}
                      onChange={(e) => onNoteSearchChange(e.target.value)}
                      placeholder="Search notes..."
                      aria-label="Search notes"
                      className={`w-full rounded-md border px-2 py-1 text-[11px] focus:outline-none focus:border-primary ${
                        isDark
                          ? "bg-editor border-border/20 text-foreground placeholder:text-muted-foreground"
                          : "bg-card border-border text-foreground"
                      }`}
                    />
                  </div>
                )}

                {creatingNote && (
                  <div className="flex items-center gap-1.5 px-2.5 py-1">
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-indigo-600 text-[9px] font-bold text-white shrink-0">
                      N
                    </span>
                    <input
                      autoFocus
                      value={newNoteTitle}
                      onChange={(e) => setNewNoteTitle(e.target.value)}
                      placeholder="Note title (e.g. OOP Concepts)"
                      aria-label="New note title"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const title = newNoteTitle.trim();
                          setCreatingNote(false);
                          if (title) void onCreateNote(title);
                        } else if (e.key === "Escape") {
                          setCreatingNote(false);
                        }
                      }}
                      onBlur={() => {
                        const title = newNoteTitle.trim();
                        setCreatingNote(false);
                        if (title) void onCreateNote(title);
                      }}
                      className={`w-full rounded-md px-2 py-0.5 text-xs border focus:outline-none ${
                        isDark
                          ? "bg-editor border-primary text-primary-foreground"
                          : "bg-card border-primary text-foreground"
                      }`}
                    />
                  </div>
                )}

                {notes.length === 0 && !creatingNote ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingNote(true);
                      setNewNoteTitle("");
                    }}
                    className="w-full px-3 py-1.5 text-left text-[11px] text-muted-foreground hover:text-indigo-400"
                  >
                    + Create your first note
                  </button>
                ) : (
                  notes.map((n) => {
                    const isSelected = activePath === `note:${n.id}`;
                    const isLegacyJson = n.format === "blocknote";
                    const displayLabel = n.filename || (isLegacyJson ? n.title : `${n.title}.docx`);
                    return (
                      <div
                        key={n.id}
                        role="treeitem"
                        aria-selected={isSelected}
                        title={displayLabel}
                        onClick={() => {
                          if (renamingNoteId !== n.id) onSelectNote(n.id);
                        }}
                        className={`group flex cursor-pointer items-center gap-1.5 px-2.5 py-1 text-xs transition ${
                          isSelected
                            ? isDark
                              ? "bg-blue-500/20 text-foreground border-r-2 border-blue-500"
                              : "bg-blue-50 text-blue-950 border-r-2 border-blue-600"
                            : "text-muted-foreground hover:bg-card/[0.05] hover:text-foreground"
                        }`}
                      >
                        <span
                          className={`inline-flex h-4 w-4 items-center justify-center rounded text-[9px] font-bold text-white shrink-0 ${
                            isLegacyJson ? "bg-amber-600" : "bg-blue-600"
                          }`}
                        >
                          {isLegacyJson ? "J" : "W"}
                        </span>
                        {renamingNoteId === n.id ? (
                          <input
                            autoFocus
                            value={renameNoteValue}
                            onChange={(e) => setRenameNoteValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                const val = renameNoteValue.trim();
                                setRenamingNoteId(null);
                                if (val && onRenameNote) void onRenameNote(n.id, val);
                              } else if (e.key === "Escape") {
                                setRenamingNoteId(null);
                              }
                            }}
                            onBlur={() => {
                              const val = renameNoteValue.trim();
                              setRenamingNoteId(null);
                              if (val && onRenameNote) void onRenameNote(n.id, val);
                            }}
                            className={`w-full rounded px-1.5 py-0.5 text-xs border focus:outline-none ${
                              isDark ? "bg-editor border-primary text-foreground" : "bg-card border-primary text-foreground"
                            }`}
                          />
                        ) : (
                          <>
                            <span className="truncate flex-1">{displayLabel}</span>
                            <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                              {onDownloadNoteDocx && !isLegacyJson && (
                                <button
                                  type="button"
                                  title="Download .docx"
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    void onDownloadNoteDocx(n.id);
                                  }}
                                  className="p-0.5 rounded hover:bg-card/10 text-muted-foreground hover:text-blue-400"
                                >
                                  <Download className="h-3 w-3" />
                                </button>
                              )}
                              {onRenameNote && (
                                <button
                                  type="button"
                                  title="Rename Note"
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    setRenamingNoteId(n.id);
                                    setRenameNoteValue(n.title);
                                  }}
                                  className="p-0.5 rounded hover:bg-card/10 text-muted-foreground hover:text-foreground"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                              )}
                              {onDuplicateNote && (
                                <button
                                  type="button"
                                  title="Duplicate Note"
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    void onDuplicateNote(n.id);
                                  }}
                                  className="p-0.5 rounded hover:bg-card/10 text-muted-foreground hover:text-foreground"
                                >
                                  <Copy className="h-3 w-3" />
                                </button>
                              )}
                              {onDeleteNote && (
                                <button
                                  type="button"
                                  title="Delete Note"
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    setConfirmDeleteNote(n);
                                  }}
                                  className="p-0.5 rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer Hint */}
      <div
        className={`px-3 py-2 border-t text-[10px] flex items-center justify-between ${
          isDark ? "border-border/[0.07] text-muted-foreground" : "border-border text-muted-foreground"
        }`}
      >
        <span>Right-click for actions</span>
        <span>
          {(() => {
            const fc = nodes.filter((n) => !n.is_folder).length;
            const nc = notes.length;
            const fileLabel = `${fc} ${fc === 1 ? "file" : "files"}`;
            return onCreateNote ? `${fileLabel} • ${nc} ${nc === 1 ? "note" : "notes"}` : fileLabel;
          })()}
        </span>
      </div>

      {/* Context Menu */}
      {ctxMenu && (
        <>
          <button
            type="button"
            aria-label="Close file actions"
            className="fixed inset-0 z-50 cursor-default"
            onClick={() => setCtxMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setCtxMenu(null);
            }}
          />
          <div
            role="menu"
            style={{ top: ctxMenu.y, left: ctxMenu.x }}
            className={`fixed z-50 w-44 rounded-xl border shadow-2xl py-1.5 text-xs animate-scale-in ${
              isDark
                ? "bg-popover border-border/10 text-foreground"
                : "bg-card border-border text-foreground"
            }`}
          >
            {ctxMenu.node.is_folder && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const p = ctxMenu.node.path;
                    setCtxMenu(null);
                    startCreate(p, false, "java");
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-primary/20"
                >
                  New Java File
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const p = ctxMenu.node.path;
                    setCtxMenu(null);
                    startCreate(p, false, "python");
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-primary/20"
                >
                  New Python File
                </button>
                {onCreateNote && (
                  <button
                    type="button"
                    onClick={() => {
                      setCtxMenu(null);
                      setNotesExpanded(true);
                      setCreatingNote(true);
                      setNewNoteTitle("");
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-primary/20 text-indigo-400"
                  >
                    New Note
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const p = ctxMenu.node.path;
                    setCtxMenu(null);
                    startCreate(p, true, "folder");
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-primary/20"
                >
                  New Subfolder
                </button>
              </>
            )}
            {!ctxMenu.node.is_folder &&
              ctxMenu.node.path.toLowerCase().endsWith(".docx") &&
              onDownloadNode && (
                <button
                  type="button"
                  onClick={() => {
                    const n = ctxMenu.node;
                    setCtxMenu(null);
                    onDownloadNode(n);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-primary/20 text-blue-400"
                >
                  Download .docx
                </button>
              )}
            {!ctxMenu.node.is_folder &&
              (ctxMenu.node.path.endsWith(".py") || ctxMenu.node.path.endsWith(".java")) && (
                <button
                  type="button"
                  onClick={() => {
                    const p = ctxMenu.node.path;
                    setCtxMenu(null);
                    onSetEntryFile(p);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-primary/20 text-success"
                >
                  Set as Main Entry
                </button>
              )}
            <button
              type="button"
              onClick={() => {
                const n = ctxMenu.node;
                setCtxMenu(null);
                openMoveDialog(n);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-primary/20 flex items-center gap-2"
            >
              <FolderInput className="h-3.5 w-3.5 text-primary" />
              <span>Move...</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const n = ctxMenu.node;
                setCtxMenu(null);
                startRename(n);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-primary/20"
            >
              Rename
            </button>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(ctxMenu.node.path);
                setCtxMenu(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-primary/20"
            >
              Copy Path
            </button>
            <div className="my-1 border-t border-border/[0.08]" />
            <button
              type="button"
              onClick={() => {
                const n = ctxMenu.node;
                setCtxMenu(null);
                setDeleteNodeError(null);
                setConfirmDeleteNode(n);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-destructive/20 text-destructive"
            >
              {ctxMenu.node.is_folder ? "Delete Folder" : "Delete File"}
            </button>
          </div>
        </>
      )}

      <ModalShell
        isOpen={confirmDeleteNote !== null}
        onClose={() => setConfirmDeleteNote(null)}
        title={confirmDeleteNote ? `Delete note "${confirmDeleteNote.title}"?` : "Delete note"}
        maxWidth="max-w-xs"
      >
        {confirmDeleteNote && (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground leading-relaxed">
              This note and its stored content will be permanently removed from this project.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteNote(null)}
                className="rounded-lg px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = confirmDeleteNote;
                  setConfirmDeleteNote(null);
                  if (onDeleteNote) await onDeleteNote(target.id);
                }}
                className="rounded-lg bg-destructive px-3.5 py-1.5 text-xs font-semibold text-destructive-foreground hover:bg-destructive/90"
              >
                Delete
              </button>
            </div>
          </div>
        )}
      </ModalShell>

      <ModalShell
        isOpen={confirmDeleteNode !== null}
        onClose={() => {
          if (!deletingNode) {
            setDeleteNodeError(null);
            setConfirmDeleteNode(null);
          }
        }}
        title={
          confirmDeleteNode
            ? confirmDeleteNode.is_folder
              ? `Delete folder "${confirmDeleteNode.name}"?`
              : `Delete file "${confirmDeleteNode.name}"?`
            : "Delete item"
        }
        maxWidth="max-w-sm"
      >
        {confirmDeleteNode && (
          <div className="space-y-3">
            <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-[11px] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Project</span>
                <span className="font-semibold text-foreground truncate">{projectName || "Current project"}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">{confirmDeleteNode.is_folder ? "Folder" : "File"}</span>
                <span className="font-mono text-foreground truncate" title={confirmDeleteNode.path}>
                  {confirmDeleteNode.path}
                </span>
              </div>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {confirmDeleteNode.is_folder
                ? "All files and subfolders inside this folder will be permanently deleted. The project and sibling folders will remain untouched."
                : "Only this file will be permanently deleted. Its parent folder, sibling files, and project will remain untouched."}
            </p>
            {deleteNodeError && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {deleteNodeError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingNode}
                onClick={() => {
                  setDeleteNodeError(null);
                  setConfirmDeleteNode(null);
                }}
                className="rounded-lg px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingNode}
                onClick={async () => {
                  const target = confirmDeleteNode;
                  setDeletingNode(true);
                  setDeleteNodeError(null);
                  try {
                    await onDeleteNode(target);
                    setConfirmDeleteNode(null);
                  } catch (err) {
                    setDeleteNodeError(
                      err instanceof Error ? err.message : "Failed to delete item. No changes were applied."
                    );
                  } finally {
                    setDeletingNode(false);
                  }
                }}
                className="rounded-lg bg-destructive px-3.5 py-1.5 text-xs font-semibold text-destructive-foreground hover:bg-destructive/90 disabled:opacity-50"
              >
                {deletingNode
                  ? "Deleting..."
                  : confirmDeleteNode.is_folder
                  ? "Delete Folder"
                  : "Delete File"}
              </button>
            </div>
          </div>
        )}
      </ModalShell>

      {/* Move File / Folder Destination Picker */}
      <ModalShell
        isOpen={moveTargetNode !== null}
        onClose={() => {
          if (!movingBusy) {
            setMoveTargetNode(null);
            setMoveError(null);
          }
        }}
        title={
          moveTargetNode
            ? `Move ${moveTargetNode.is_folder ? "folder" : "file"} "${moveTargetNode.name}"`
            : "Move item"
        }
        maxWidth="max-w-md"
      >
        {moveTargetNode && (
          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 space-y-1 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Current path</span>
                <span className="font-mono text-foreground truncate">{moveTargetNode.path}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Destination</span>
                <span className="font-mono text-primary truncate">
                  {moveDestFolder ? `${moveDestFolder}/${moveTargetNode.name}` : moveTargetNode.name}
                </span>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                Select Destination Folder
              </label>
              <div className="max-h-56 overflow-y-auto rounded-lg border border-border bg-background/60 p-1 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setMoveError(null);
                    setMoveDestFolder("");
                  }}
                  className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left transition ${
                    moveDestFolder === ""
                      ? "bg-primary/20 text-primary font-medium"
                      : "text-foreground hover:bg-muted/60"
                  }`}
                >
                  <Folder className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>/ (Project Root)</span>
                  {getParentFolder(moveTargetNode.path) === "" && (
                    <span className="ml-auto text-[10px] text-muted-foreground">current</span>
                  )}
                </button>
                {allFolderPaths.map((folderPath) => {
                  const disabled =
                    moveTargetNode.is_folder &&
                    (folderPath === moveTargetNode.path || folderPath.startsWith(`${moveTargetNode.path}/`));
                  const isCurrent = getParentFolder(moveTargetNode.path) === folderPath;
                  const depth = folderPath.split("/").length;
                  return (
                    <button
                      key={folderPath}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        setMoveError(null);
                        setMoveDestFolder(folderPath);
                      }}
                      style={{ paddingLeft: `${depth * 12 + 10}px` }}
                      className={`flex w-full items-center gap-2 rounded-md pr-2.5 py-1.5 text-left transition ${
                        disabled
                          ? "opacity-40 cursor-not-allowed text-muted-foreground"
                          : moveDestFolder === folderPath
                          ? "bg-primary/20 text-primary font-medium"
                          : "text-foreground hover:bg-muted/60"
                      }`}
                    >
                      <Folder className="h-3.5 w-3.5 shrink-0 text-primary/80" />
                      <span className="truncate">{folderPath}</span>
                      {disabled && (
                        <span className="ml-auto text-[10px] text-muted-foreground">invalid</span>
                      )}
                      {!disabled && isCurrent && (
                        <span className="ml-auto text-[10px] text-muted-foreground">current</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {moveError && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {moveError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={movingBusy}
                onClick={() => {
                  setMoveTargetNode(null);
                  setMoveError(null);
                }}
                className="rounded-lg px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={movingBusy || moveDestFolder === getParentFolder(moveTargetNode.path)}
                onClick={() => void attemptMove(moveTargetNode, moveDestFolder)}
                className="rounded-lg bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {movingBusy ? "Moving..." : "Move Here"}
              </button>
            </div>
          </div>
        )}
      </ModalShell>

      {/* Overwrite Conflict Confirmation */}
      <ModalShell
        isOpen={conflictPrompt !== null}
        onClose={() => {
          if (!movingBusy) setConflictPrompt(null);
        }}
        title="File already exists in destination"
        maxWidth="max-w-sm"
      >
        {conflictPrompt && (
          <div className="space-y-3 text-xs">
            <p className="text-muted-foreground leading-relaxed">
              A file already exists at{" "}
              <span className="font-mono text-foreground">{conflictPrompt.targetPath}</span>.
              Do you want to replace it with{" "}
              <span className="font-mono text-foreground">{conflictPrompt.node.path}</span>?
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={movingBusy}
                onClick={() => setConflictPrompt(null)}
                className="rounded-lg px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={movingBusy}
                onClick={() => void attemptMove(conflictPrompt.node, conflictPrompt.destFolder, true)}
                className="rounded-lg bg-warning px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-warning/90 disabled:opacity-50"
              >
                {movingBusy ? "Replacing..." : "Replace File"}
              </button>
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
};
