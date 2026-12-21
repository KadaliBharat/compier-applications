import React, { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Folder,
  FolderOpen,
  HardDrive,
  Loader2,
  Search,
} from "lucide-react";
import type { FileNode } from "../types";
import { ModalShell } from "./ui/Primitives";

const RECENT_DEST_PREFIX = "codz_recent_move_dest_v1:";

export function loadRecentMoveDestinations(projectId: string | undefined): string[] {
  if (!projectId) return [];
  try {
    const raw = localStorage.getItem(`${RECENT_DEST_PREFIX}${projectId}`);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function recordRecentMoveDestination(projectId: string | undefined, folderPath: string): void {
  if (!projectId) return;
  try {
    const prev = loadRecentMoveDestinations(projectId).filter((p) => p !== folderPath);
    const next = [folderPath, ...prev].slice(0, 4);
    localStorage.setItem(`${RECENT_DEST_PREFIX}${projectId}`, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function getParentFolder(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? "" : path.slice(0, idx);
}

function formatBreadcrumb(path: string): string {
  if (!path) return "Project Root";
  return path.split("/").join(" / ");
}

interface FolderNodeItem {
  path: string;
  name: string;
  children: FolderNodeItem[];
}

function buildFolderTree(folderPaths: string[]): FolderNodeItem[] {
  const byPath = new Map<string, FolderNodeItem>();
  const sorted = [...folderPaths].sort((a, b) => a.localeCompare(b));
  for (const p of sorted) {
    byPath.set(p, { path: p, name: p.split("/").pop() || p, children: [] });
  }
  const roots: FolderNodeItem[] = [];
  for (const item of byPath.values()) {
    const parentPath = getParentFolder(item.path);
    const parent = parentPath ? byPath.get(parentPath) : undefined;
    if (parent) parent.children.push(item);
    else roots.push(item);
  }
  return roots;
}

interface MoveItemModalProps {
  projectId?: string;
  projectName?: string;
  targetNode: FileNode | null;
  allFolderPaths: string[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirmMove: (node: FileNode, destFolder: string) => Promise<void>;
}

export const MoveItemModal: React.FC<MoveItemModalProps> = ({
  projectId,
  projectName,
  targetNode,
  allFolderPaths,
  busy,
  error,
  onClose,
  onConfirmMove,
}) => {
  const [selectedDest, setSelectedDest] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [recentDestinations, setRecentDestinations] = useState<string[]>([]);

  useEffect(() => {
    if (!targetNode) return;
    setSelectedDest(null);
    setSearch("");
    // Expand the current item's ancestor chain so the user immediately sees where it lives
    const nextExp: Record<string, boolean> = {};
    const parentParts = getParentFolder(targetNode.path).split("/").filter(Boolean);
    for (let i = 1; i <= parentParts.length; i++) {
      nextExp[parentParts.slice(0, i).join("/")] = true;
    }
    setExpandedFolders(nextExp);
    const validSet = new Set(allFolderPaths);
    const rec = loadRecentMoveDestinations(projectId).filter((p) => p === "" || validSet.has(p));
    setRecentDestinations(rec);
  }, [targetNode, projectId, allFolderPaths]);

  const currentFolder = targetNode ? getParentFolder(targetNode.path) : "";

  const isInvalidTarget = (destPath: string): boolean => {
    if (!targetNode || !targetNode.is_folder) return false;
    return destPath === targetNode.path || destPath.startsWith(`${targetNode.path}/`);
  };

  const folderTree = useMemo(() => buildFolderTree(allFolderPaths), [allFolderPaths]);

  const searchMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    return allFolderPaths.filter(
      (p) => p.toLowerCase().includes(q) || (p.split("/").pop() || p).toLowerCase().includes(q)
    );
  }, [allFolderPaths, search]);

  const isConfirmDisabled =
    !targetNode ||
    busy ||
    selectedDest === null ||
    selectedDest === currentFolder ||
    isInvalidTarget(selectedDest);

  const toggleExpand = (path: string) => {
    setExpandedFolders((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const renderFolderRow = (folderPath: string, label: string, depth: number, hasChildren: boolean, isOpen: boolean) => {
    const invalid = isInvalidTarget(folderPath);
    const isCurrent = folderPath === currentFolder;
    const isSelected = selectedDest === folderPath;
    return (
      <div
        key={folderPath}
        style={{ paddingLeft: `${depth * 14 + 8}px` }}
        className={`flex items-center gap-1 rounded-lg pr-2 py-1.5 text-xs transition ${
          invalid
            ? "opacity-45 cursor-not-allowed text-muted-foreground"
            : isSelected
            ? "bg-primary/20 text-primary font-semibold ring-1 ring-primary/40"
            : "text-foreground hover:bg-muted/70 cursor-pointer"
        }`}
      >
        {hasChildren ? (
          <button
            type="button"
            aria-label={isOpen ? `Collapse ${label}` : `Expand ${label}`}
            onClick={(e) => {
              e.stopPropagation();
              toggleExpand(folderPath);
            }}
            className="p-0.5 rounded hover:bg-card/20 text-muted-foreground"
          >
            {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
        ) : (
          <span className="w-4 shrink-0" />
        )}
        <button
          type="button"
          disabled={invalid || busy}
          onClick={() => setSelectedDest(folderPath)}
          title={formatBreadcrumb(folderPath)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-not-allowed"
        >
          {isOpen ? (
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-primary" />
          ) : (
            <Folder className="h-3.5 w-3.5 shrink-0 text-primary/80" />
          )}
          <span className="truncate">{label}</span>
          {invalid && (
            <span className="ml-auto rounded bg-destructive/10 px-1.5 py-0.5 text-[9px] font-semibold text-destructive shrink-0">
              invalid
            </span>
          )}
          {!invalid && isCurrent && (
            <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-[9px] font-medium text-muted-foreground shrink-0">
              current
            </span>
          )}
          {!invalid && !isCurrent && isSelected && (
            <span className="ml-auto rounded bg-primary/25 px-1.5 py-0.5 text-[9px] font-semibold text-primary shrink-0">
              selected
            </span>
          )}
        </button>
      </div>
    );
  };

  const renderTree = (items: FolderNodeItem[], depth: number): React.ReactNode =>
    items.map((item) => {
      const hasChildren = item.children.length > 0;
      const isOpen = expandedFolders[item.path] === true;
      return (
        <React.Fragment key={item.path}>
          {renderFolderRow(item.path, item.name, depth, hasChildren, isOpen)}
          {hasChildren && isOpen && renderTree(item.children, depth + 1)}
        </React.Fragment>
      );
    });

  return (
    <ModalShell
      isOpen={targetNode !== null}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={targetNode ? `Move ${targetNode.name}` : "Move Item"}
      maxWidth="max-w-lg"
    >
      {targetNode && (
        <div className="space-y-3.5 text-xs">
          {/* Current Location */}
          <div className="rounded-xl border border-border bg-muted/40 px-3 py-2.5 space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Current location
            </div>
            <div
              title={targetNode.path}
              className="text-xs font-medium text-foreground break-words leading-relaxed"
            >
              {currentFolder ? (
                <>
                  <span className="text-muted-foreground">{projectName || "Project"}</span>
                  <span className="mx-1.5 text-muted-foreground">/</span>
                  <span>{formatBreadcrumb(currentFolder)}</span>
                </>
              ) : (
                <span>{projectName || "Project"} / Project Root</span>
              )}
            </div>
          </div>

          {/* Search Destination */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                Choose destination folder
              </span>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search destination folder..."
                aria-label="Search destination folder"
                className="w-full rounded-xl border border-border bg-background pl-8 pr-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
              />
            </div>

            {/* Recently Used Destinations */}
            {recentDestinations.length > 0 && !search.trim() && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                  <Clock className="h-3 w-3" />
                  Recent:
                </span>
                {recentDestinations.map((dest) => {
                  const invalid = isInvalidTarget(dest);
                  const isCurrent = dest === currentFolder;
                  const disabled = invalid || isCurrent || busy;
                  const label = dest === "" ? "Project Root" : dest.split("/").pop() || dest;
                  return (
                    <button
                      key={dest || "__root__"}
                      type="button"
                      disabled={disabled}
                      title={formatBreadcrumb(dest)}
                      onClick={() => setSelectedDest(dest)}
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${
                        disabled
                          ? "opacity-40 cursor-not-allowed border-border text-muted-foreground"
                          : selectedDest === dest
                          ? "border-primary bg-primary/20 text-primary"
                          : "border-border bg-card/40 text-foreground hover:border-primary/40 hover:bg-primary/10"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Expandable Tree / Search Results */}
            <div className="max-h-56 overflow-y-auto rounded-xl border border-border bg-background/70 p-1.5 space-y-0.5">
              {!search.trim() && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setSelectedDest("")}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition ${
                    selectedDest === ""
                      ? "bg-primary/20 text-primary font-semibold ring-1 ring-primary/40"
                      : "text-foreground hover:bg-muted/70"
                  }`}
                >
                  <HardDrive className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>Project Root</span>
                  {currentFolder === "" && (
                    <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-[9px] font-medium text-muted-foreground">
                      current
                    </span>
                  )}
                  {currentFolder !== "" && selectedDest === "" && (
                    <span className="ml-auto rounded bg-primary/25 px-1.5 py-0.5 text-[9px] font-semibold text-primary">
                      selected
                    </span>
                  )}
                </button>
              )}

              {searchMatches !== null ? (
                searchMatches.length === 0 ? (
                  <div className="px-3 py-5 text-center text-xs text-muted-foreground">
                    No folders match "{search}".
                  </div>
                ) : (
                  searchMatches.map((p) => renderFolderRow(p, formatBreadcrumb(p), 0, false, false))
                )
              ) : folderTree.length === 0 ? (
                <div className="px-3 py-4 text-center text-[11px] text-muted-foreground">
                  No subfolders yet. Create a folder in the explorer to organize files.
                </div>
              ) : (
                renderTree(folderTree, 0)
              )}
            </div>
          </div>

          {/* Live Move Preview */}
          {selectedDest !== null && selectedDest !== currentFolder && !isInvalidTarget(selectedDest) && (
            <div className="rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-[11px] text-foreground break-words">
              <span className="font-semibold text-primary">Destination: </span>
              <span>
                {selectedDest ? `${formatBreadcrumb(selectedDest)} / ` : "Project Root / "}
                <strong>{targetNode.name}</strong>
              </span>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="rounded-xl border border-border px-3.5 py-2 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 disabled:opacity-50 transition"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isConfirmDisabled}
              onClick={() => {
                if (selectedDest !== null && !isConfirmDisabled) {
                  void onConfirmMove(targetNode, selectedDest);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-45 disabled:cursor-not-allowed transition"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{busy ? "Moving..." : "Move Here"}</span>
            </button>
          </div>
        </div>
      )}
    </ModalShell>
  );
};
