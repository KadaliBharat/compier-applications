import React, { useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileCode2,
  FileJson,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Pencil,
  PlayCircle,
  Trash2,
  Upload,
} from "lucide-react";
import { FileNode } from "../types";

export interface BulkUploadItem {
  path: string;
  is_folder: boolean;
  content: string;
}

interface TreeItem {
  node: FileNode;
  children: TreeItem[];
}

interface FileTreeProps {
  nodes: FileNode[];
  activePath: string | null;
  entryFile: string;
  onSelectFile: (path: string) => void;
  onCreateNode: (path: string, isFolder: boolean, content?: string) => Promise<void>;
  onBulkUpload: (items: BulkUploadItem[]) => Promise<void>;
  onRenameNode: (node: FileNode, newPath: string) => Promise<void>;
  onDeleteNode: (node: FileNode) => Promise<void>;
  onSetEntryFile: (path: string) => void;
  onDownloadZip: () => void;
  isDark: boolean;
}

function buildTree(nodes: FileNode[]): TreeItem[] {
  const byPath = new Map<string, TreeItem>();
  const sorted = [...nodes].sort((a, b) => {
    if (a.is_folder !== b.is_folder) return a.is_folder ? -1 : 1;
    return a.path.localeCompare(b.path);
  });

  for (const node of sorted) {
    byPath.set(node.path, { node, children: [] });
  }

  const roots: TreeItem[] = [];
  for (const item of byPath.values()) {
    const idx = item.node.path.lastIndexOf("/");
    if (idx === -1) {
      roots.push(item);
    } else {
      const parentPath = item.node.path.slice(0, idx);
      const parent = byPath.get(parentPath);
      if (parent) {
        parent.children.push(item);
      } else {
        roots.push(item);
      }
    }
  }

  const sortRec = (list: TreeItem[]) => {
    list.sort((a, b) => {
      if (a.node.is_folder !== b.node.is_folder) return a.node.is_folder ? -1 : 1;
      return a.node.name.localeCompare(b.node.name);
    });
    list.forEach((c) => sortRec(c.children));
  };
  sortRec(roots);
  return roots;
}

function getFileBadge(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".java")) {
    return (
      <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-amber-500/15 text-[9px] font-bold text-amber-400 shrink-0">
        J
      </span>
    );
  }
  if (lower.endsWith(".py")) {
    return (
      <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-cyan-500/15 text-[9px] font-bold text-cyan-400 shrink-0">
        Py
      </span>
    );
  }
  if (lower.endsWith(".json")) {
    return <FileJson className="h-3.5 w-3.5 text-amber-300 shrink-0" />;
  }
  if (lower.endsWith(".md")) {
    return <FileCode2 className="h-3.5 w-3.5 text-violet-400 shrink-0" />;
  }
  return <FileText className="h-3.5 w-3.5 text-slate-400 shrink-0" />;
}

export const FileTree: React.FC<FileTreeProps> = ({
  nodes,
  activePath,
  entryFile,
  onSelectFile,
  onCreateNode,
  onBulkUpload,
  onRenameNode,
  onDeleteNode,
  onSetEntryFile,
  onDownloadZip,
  isDark,
}) => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ src: true, utils: true });
  const [creating, setCreating] = useState<{ parentPath: string; isFolder: boolean } | null>(null);
  const [createValue, setCreateValue] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [isDragOver, setIsDragOver] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; node: FileNode } | null>(null);
  const [confirmDeleteNode, setConfirmDeleteNode] = useState<FileNode | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const tree = useMemo(() => buildTree(nodes), [nodes]);

  const toggleFolder = (path: string) => {
    setExpanded((prev) => ({ ...prev, [path]: !(prev[path] ?? true) }));
  };

  const startCreate = (parentPath: string, isFolder: boolean) => {
    if (parentPath) {
      setExpanded((prev) => ({ ...prev, [parentPath]: true }));
    }
    setCreating({ parentPath, isFolder });
    setCreateValue("");
  };

  const submitCreate = async () => {
    if (!creating) return;
    const raw = createValue.trim().replace(/^\/+|\/+$/g, "");
    setCreating(null);
    if (!raw) return;
    const fullPath = creating.parentPath ? `${creating.parentPath}/${raw}` : raw;
    await onCreateNode(fullPath, creating.isFolder);
    if (!creating.isFolder) {
      onSelectFile(fullPath);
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

  const shouldIgnorePath = (relPath: string) => {
    const lower = relPath.toLowerCase();
    return (
      lower.endsWith(".class") ||
      lower.endsWith(".pyc") ||
      lower.endsWith(".jar") ||
      lower.endsWith(".exe") ||
      lower.endsWith(".ds_store") ||
      lower.includes("/.git/") ||
      lower.startsWith(".git/") ||
      lower.includes("/__pycache__/") ||
      lower.includes("/node_modules/")
    );
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const items: BulkUploadItem[] = [];
    for (const file of Array.from(files)) {
      if (file.name.toLowerCase().endsWith(".zip")) {
        const zip = await JSZip.loadAsync(file);
        for (const [zPath, entry] of Object.entries(zip.files)) {
          const clean = zPath.replace(/^\/+|\/+$/g, "");
          if (!clean || shouldIgnorePath(clean)) continue;
          if (entry.dir) {
            items.push({ path: clean, is_folder: true, content: "" });
          } else {
            const content = await entry.async("string");
            items.push({ path: clean, is_folder: false, content });
          }
        }
      } else {
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        const clean = rel.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        if (!clean || shouldIgnorePath(clean)) continue;
        const content = await file.text();
        items.push({ path: clean, is_folder: false, content });
      }
    }
    e.target.value = "";
    if (items.length > 0) {
      await onBulkUpload(items);
    }
  };

  const readEntryRecursive = async (entry: FileSystemEntry, prefix = ""): Promise<BulkUploadItem[]> => {
    const cleanName = entry.name.replace(/^\/+|\/+$/g, "");
    const relPath = prefix ? `${prefix}/${cleanName}` : cleanName;
    if (shouldIgnorePath(relPath)) return [];

    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) =>
        (entry as FileSystemFileEntry).file(resolve, reject)
      );
      if (file.name.toLowerCase().endsWith(".zip")) {
        const zip = await JSZip.loadAsync(file);
        const zItems: BulkUploadItem[] = [];
        for (const [zPath, zEntry] of Object.entries(zip.files)) {
          const clean = zPath.replace(/^\/+|\/+$/g, "");
          if (!clean || shouldIgnorePath(clean)) continue;
          zItems.push({
            path: clean,
            is_folder: zEntry.dir,
            content: zEntry.dir ? "" : await zEntry.async("string"),
          });
        }
        return zItems;
      }
      return [{ path: relPath, is_folder: false, content: await file.text() }];
    }

    if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      const allEntries: FileSystemEntry[] = [];
      while (true) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
          reader.readEntries(resolve, reject)
        );
        if (batch.length === 0) break;
        allEntries.push(...batch);
      }
      const results: BulkUploadItem[] = [{ path: relPath, is_folder: true, content: "" }];
      for (const child of allEntries) {
        results.push(...(await readEntryRecursive(child, relPath)));
      }
      return results;
    }
    return [];
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const dtItems = e.dataTransfer.items;
    const collected: BulkUploadItem[] = [];
    if (dtItems && dtItems.length > 0) {
      for (const item of Array.from(dtItems)) {
        const entry = item.webkitGetAsEntry?.();
        if (entry) {
          collected.push(...(await readEntryRecursive(entry)));
        }
      }
    } else if (e.dataTransfer.files.length > 0) {
      for (const f of Array.from(e.dataTransfer.files)) {
        if (!shouldIgnorePath(f.name)) {
          collected.push({ path: f.name, is_folder: false, content: await f.text() });
        }
      }
    }
    if (collected.length > 0) {
      await onBulkUpload(collected);
    }
  };

  const renderInlineCreate = (parentPath: string, depth: number) => {
    if (!creating || creating.parentPath !== parentPath) return null;
    return (
      <div
        style={{ paddingLeft: `${depth * 13 + 12}px` }}
        className="flex items-center gap-1.5 py-1 pr-2"
      >
        {creating.isFolder ? (
          <Folder className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
        ) : (
          <FileCode2 className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
        )}
        <input
          autoFocus
          value={createValue}
          onChange={(e) => setCreateValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submitCreate();
            if (e.key === "Escape") setCreating(null);
          }}
          onBlur={submitCreate}
          placeholder={creating.isFolder ? "folder_name" : "Main.java / app.py"}
          className={`w-full rounded-md px-2 py-0.5 text-xs border focus:outline-none ${
            isDark
              ? "bg-[#07090e] border-indigo-500 text-white"
              : "bg-white border-indigo-500 text-slate-900"
          }`}
        />
      </div>
    );
  };

  const renderItems = (items: TreeItem[], depth: number) => {
    return items.map(({ node, children }) => {
      const isOpen = expanded[node.path] ?? true;
      const isActive = !node.is_folder && activePath === node.path;
      const isEntry = !node.is_folder && entryFile === node.path;
      const isRunnable = node.path.endsWith(".py") || node.path.endsWith(".java");

      return (
        <div key={node.id}>
          <div
            style={{ paddingLeft: `${depth * 13 + 10}px` }}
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
            className={`group flex items-center justify-between pr-2 py-1.5 text-xs cursor-pointer rounded-lg mx-1.5 transition-all duration-100 ${
              isActive
                ? isDark
                  ? "bg-indigo-500/15 text-indigo-200 font-medium border-l-2 border-indigo-400"
                  : "bg-indigo-50 text-indigo-700 font-medium border-l-2 border-indigo-500"
                : isDark
                ? "text-slate-300 hover:bg-white/[0.05] hover:text-white border-l-2 border-transparent"
                : "text-slate-700 hover:bg-slate-200/70 border-l-2 border-transparent"
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              {node.is_folder ? (
                <>
                  {isOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 text-slate-500 shrink-0 transition-transform" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-slate-500 shrink-0 transition-transform" />
                  )}
                  {isOpen ? (
                    <FolderOpen className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                  ) : (
                    <Folder className="h-3.5 w-3.5 text-indigo-400/80 shrink-0" />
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
                    if (e.key === "Enter") submitRename(node);
                    if (e.key === "Escape") setRenamingId(null);
                  }}
                  onBlur={() => submitRename(node)}
                  className={`w-full rounded px-1.5 py-0.5 text-xs border focus:outline-none ${
                    isDark
                      ? "bg-[#07090e] border-indigo-500 text-white"
                      : "bg-white border-indigo-500 text-slate-900"
                  }`}
                />
              ) : (
                <span className="truncate">{node.name}</span>
              )}

              {isEntry && (
                <span
                  title="Default entry file"
                  className="ml-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0 text-[9px] font-semibold uppercase text-emerald-400 shrink-0"
                >
                  main
                </span>
              )}
            </div>

            {renamingId !== node.id && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="hidden group-hover:flex items-center gap-0.5 shrink-0 ml-1"
              >
                {node.is_folder && (
                  <>
                    <button
                      type="button"
                      title="New file in folder"
                      onClick={() => startCreate(node.path, false)}
                      className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-white"
                    >
                      <FilePlus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="New subfolder"
                      onClick={() => startCreate(node.path, true)}
                      className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-white"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
                {!node.is_folder && isRunnable && !isEntry && (
                  <button
                    type="button"
                    title="Set as main entry file"
                    onClick={() => onSetEntryFile(node.path)}
                    className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-emerald-400"
                  >
                    <PlayCircle className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  title="Rename"
                  onClick={() => startRename(node)}
                  className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-white"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title="Delete"
                  onClick={() => setConfirmDeleteNode(node)}
                  className="p-0.5 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          {node.is_folder && isOpen && (
            <div className={isDark ? "border-l border-white/[0.05] ml-4" : "border-l border-slate-200 ml-4"}>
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
          ? "ring-2 ring-inset ring-indigo-500 bg-indigo-500/10"
          : isDark
          ? "bg-[#0b0e15] border-white/[0.07]"
          : "bg-slate-50 border-slate-200"
      }`}
    >
      {/* Explorer Header */}
      <div
        className={`flex items-center justify-between px-3 py-2.5 border-b ${
          isDark ? "border-white/[0.07]" : "border-slate-200"
        }`}
      >
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
          Files
        </span>
        <div className="flex items-center gap-0.5">
          {[
            { title: "New File", icon: <FilePlus className="h-3.5 w-3.5" />, onClick: () => startCreate("", false) },
            { title: "New Folder", icon: <FolderPlus className="h-3.5 w-3.5" />, onClick: () => startCreate("", true) },
            { title: "Upload Files or .zip", icon: <Upload className="h-3.5 w-3.5" />, onClick: () => uploadInputRef.current?.click() },
            { title: "Upload Folder", icon: <FolderUp className="h-3.5 w-3.5" />, onClick: () => folderInputRef.current?.click() },
            { title: "Download Project ZIP", icon: <Download className="h-3.5 w-3.5" />, onClick: onDownloadZip },
          ].map((btn) => (
            <button
              key={btn.title}
              type="button"
              title={btn.title}
              onClick={btn.onClick}
              className={`p-1.5 rounded-lg transition ${
                isDark
                  ? "text-slate-400 hover:bg-white/[0.08] hover:text-white"
                  : "text-slate-600 hover:bg-slate-200"
              }`}
            >
              {btn.icon}
            </button>
          ))}
          <input ref={uploadInputRef} type="file" multiple className="hidden" onChange={handleUploadFiles} />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            {...({ webkitdirectory: "", directory: "" } as React.InputHTMLAttributes<HTMLInputElement>)}
            className="hidden"
            onChange={handleUploadFiles}
          />
        </div>
      </div>

      {/* Tree Content */}
      <div className="flex-1 overflow-y-auto py-1.5">
        {renderInlineCreate("", 0)}
        {tree.length === 0 && !creating ? (
          <div className="px-4 py-8 text-center text-xs text-slate-500 space-y-3">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-400">
              <FolderUp className="h-5 w-5" />
            </div>
            <p className="leading-relaxed">
              Workspace is empty. Drop a folder here or upload your files:
            </p>
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 px-3 py-2 text-xs font-semibold text-white shadow-glow transition"
              >
                <FolderUp className="h-3.5 w-3.5" />
                Upload Folder
              </button>
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  isDark
                    ? "border-white/10 hover:bg-white/[0.06] text-slate-300"
                    : "border-slate-300 hover:bg-slate-100 text-slate-700"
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
      </div>

      {/* Footer Hint */}
      <div
        className={`px-3 py-2 border-t text-[10px] flex items-center justify-between ${
          isDark ? "border-white/[0.07] text-slate-500" : "border-slate-200 text-slate-500"
        }`}
      >
        <span>Right-click for actions</span>
        <span>{nodes.filter((n) => !n.is_folder).length} files</span>
      </div>

      {/* Context Menu */}
      {ctxMenu && (
        <div
          className="fixed inset-0 z-50"
          onClick={() => setCtxMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            setCtxMenu(null);
          }}
        >
          <div
            style={{ top: ctxMenu.y, left: ctxMenu.x }}
            onClick={(e) => e.stopPropagation()}
            className={`fixed w-44 rounded-xl border shadow-2xl py-1.5 text-xs animate-scale-in ${
              isDark
                ? "bg-[#121723] border-white/10 text-slate-200"
                : "bg-white border-slate-200 text-slate-800"
            }`}
          >
            {ctxMenu.node.is_folder && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const p = ctxMenu.node.path;
                    setCtxMenu(null);
                    startCreate(p, false);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-indigo-500/20"
                >
                  New File
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const p = ctxMenu.node.path;
                    setCtxMenu(null);
                    startCreate(p, true);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-indigo-500/20"
                >
                  New Subfolder
                </button>
              </>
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
                  className="w-full text-left px-3 py-1.5 hover:bg-indigo-500/20 text-emerald-400"
                >
                  Set as Main Entry
                </button>
              )}
            <button
              type="button"
              onClick={() => {
                const n = ctxMenu.node;
                setCtxMenu(null);
                startRename(n);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-indigo-500/20"
            >
              Rename
            </button>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(ctxMenu.node.path);
                setCtxMenu(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-indigo-500/20"
            >
              Copy Path
            </button>
            <div className="my-1 border-t border-white/[0.08]" />
            <button
              type="button"
              onClick={() => {
                const n = ctxMenu.node;
                setCtxMenu(null);
                setConfirmDeleteNode(n);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-rose-500/20 text-rose-400"
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      {confirmDeleteNode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-fade-in">
          <div
            className={`w-full max-w-xs rounded-2xl border p-5 shadow-2xl space-y-3 animate-scale-in ${
              isDark
                ? "bg-[#121723] border-white/10 text-slate-100"
                : "bg-white border-slate-200 text-slate-900"
            }`}
          >
            <h4 className="text-sm font-semibold">
              Delete {confirmDeleteNode.is_folder ? "folder" : "file"} "{confirmDeleteNode.name}"?
            </h4>
            <p className="text-xs text-slate-400 leading-relaxed">
              {confirmDeleteNode.is_folder
                ? "All files and subfolders inside this folder will be permanently deleted."
                : "This file will be permanently removed from the project."}
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteNode(null)}
                className="rounded-lg px-3 py-1.5 text-xs text-slate-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = confirmDeleteNode;
                  setConfirmDeleteNode(null);
                  await onDeleteNode(target);
                }}
                className="rounded-lg bg-rose-600 hover:bg-rose-500 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
