import React, { useCallback, useEffect, useMemo, useState } from "react";
import JSZip from "jszip";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Copy,
  Download,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Moon,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sun,
  Trash2,
} from "lucide-react";
import { api } from "../api";
import { BrandLogo } from "./ui/BrandLogo";
import { Avatar, Badge, Button, ModalShell } from "./ui/Primitives";
import type { Language, Project, ProjectFolder, User } from "../types";
import { dataUriToUint8Array, isBinaryDocumentNode } from "../utils/legacyDocx";

interface MyProjectsPageProps {
  user: User | null;
  projects: Project[];
  guestProjects: Project[];
  activeProjectId: string;
  isDark: boolean;
  onToggleTheme: () => void;
  onBackToIde: () => void;
  onOpenProject: (projectId: string) => Promise<void>;
  onCreateProject: (name: string, language: Language, folderId?: string | null) => Promise<void>;
  onRenameProject: (projectId: string, newName: string) => Promise<void>;
  onDuplicateProject: (projectId: string) => Promise<void>;
  onMoveProject: (projectId: string, folderId: string | null) => Promise<void>;
  onTrashProject: (projectId: string) => Promise<void>;
  onImportGuestProject: (guest: Project) => Promise<void>;
  onProjectsChanged: () => Promise<void>;
  showToast: (msg: string) => void;
}

type LangFilter = "all" | "java" | "python";
type SortKey = "updated_desc" | "name_asc" | "created_desc";
const PAGE_SIZE = 10;

function formatDate(raw?: string | null): string {
  if (!raw) return "—";
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return "—";
  return dt.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export const MyProjectsPage: React.FC<MyProjectsPageProps> = ({
  user,
  projects,
  guestProjects,
  activeProjectId,
  isDark,
  onToggleTheme,
  onBackToIde,
  onOpenProject,
  onCreateProject,
  onRenameProject,
  onDuplicateProject,
  onMoveProject,
  onTrashProject,
  onImportGuestProject,
  onProjectsChanged,
  showToast,
}) => {
  const [tab, setTab] = useState<"active" | "bin">("active");
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [folders, setFolders] = useState<ProjectFolder[]>([]);
  const [binProjects, setBinProjects] = useState<Project[]>([]);
  const [loadingMeta, setLoadingMeta] = useState(false);

  const [search, setSearch] = useState("");
  const [langFilter, setLangFilter] = useState<LangFilter>("all");
  const [sortBy, setSortBy] = useState<SortKey>("updated_desc");
  const [page, setPage] = useState(1);

  // Dialog states
  const [newProjOpen, setNewProjOpen] = useState(false);
  const [newProjName, setNewProjName] = useState("");
  const [newProjLang, setNewProjLang] = useState<Language>("java");
  const [newProjFolderId, setNewProjFolderId] = useState<string | null>(null);

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");

  const [renameTarget, setRenameTarget] = useState<{ kind: "project" | "folder"; id: string; name: string } | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const [moveTarget, setMoveTarget] = useState<Project | null>(null);
  const [moveFolderId, setMoveFolderId] = useState<string>("");

  const [trashTarget, setTrashTarget] = useState<Project | null>(null);
  const [permDeleteTarget, setPermDeleteTarget] = useState<Project | null>(null);
  const [deleteFolderTarget, setDeleteFolderTarget] = useState<ProjectFolder | null>(null);
  const [busy, setBusy] = useState(false);

  const loadMeta = useCallback(async () => {
    if (!user) {
      setFolders([]);
      setBinProjects([]);
      return;
    }
    setLoadingMeta(true);
    try {
      const [fList, bList] = await Promise.all([
        api.listProjectFolders(),
        api.listBinProjects(),
      ]);
      setFolders(fList);
      setBinProjects(bList);
    } catch {
      // Keep UI usable even if metadata fetch fails
    } finally {
      setLoadingMeta(false);
    }
  }, [user]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    setPage(1);
  }, [tab, currentFolderId, search, langFilter, sortBy]);

  const folderById = useMemo(() => {
    const map = new Map<string, ProjectFolder>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const breadcrumbs = useMemo(() => {
    const trail: ProjectFolder[] = [];
    let cur = currentFolderId ? folderById.get(currentFolderId) : undefined;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      trail.unshift(cur);
      cur = cur.parent_id ? folderById.get(cur.parent_id) : undefined;
    }
    return trail;
  }, [currentFolderId, folderById]);

  const visibleFolders = useMemo(() => {
    if (!user || tab !== "active") return [];
    const q = search.trim().toLowerCase();
    return folders
      .filter((f) => (q ? f.name.toLowerCase().includes(q) : (f.parent_id || null) === currentFolderId))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [user, tab, folders, search, currentFolderId]);

  const filteredProjects = useMemo(() => {
    const source = tab === "bin" ? binProjects : projects;
    const q = search.trim().toLowerCase();
    return source
      .filter((p) => {
        if (tab === "active" && user && !q && (p.folder_id || null) !== currentFolderId) {
          return false;
        }
        if (langFilter !== "all" && p.language !== langFilter) return false;
        if (q && !p.name.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "name_asc") return a.name.localeCompare(b.name);
        if (sortBy === "created_desc") {
          return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
        }
        return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
      });
  }, [tab, binProjects, projects, search, user, currentFolderId, langFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredProjects.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedProjects = filteredProjects.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleDownloadOne = async (p: Project) => {
    try {
      if (user) {
        const blob = await api.downloadProjectZipBlob(p.id);
        triggerBlobDownload(blob, `${p.name.replace(/\s+/g, "_")}.zip`);
      } else {
        const zip = new JSZip();
        for (const n of p.nodes || []) {
          if (n.is_folder) continue;
          if (isBinaryDocumentNode(n) && n.content) zip.file(n.path, dataUriToUint8Array(n.content));
          else zip.file(n.path, n.content || "");
        }
        const blob = await zip.generateAsync({ type: "blob" });
        triggerBlobDownload(blob, `${p.name.replace(/\s+/g, "_")}.zip`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not download project");
    }
  };

  const handleDownloadAll = async () => {
    try {
      if (user) {
        const blob = await api.downloadAllProjectsZipBlob();
        triggerBlobDownload(blob, "codz_projects.zip");
        showToast("Downloaded all cloud projects.");
      } else {
        const zip = new JSZip();
        for (const p of projects) {
          const prefix = p.name.replace(/[^A-Za-z0-9_-]+/g, "_") || "project";
          for (const n of p.nodes || []) {
            if (n.is_folder) continue;
            if (isBinaryDocumentNode(n) && n.content) zip.file(`${prefix}/${n.path}`, dataUriToUint8Array(n.content));
            else zip.file(`${prefix}/${n.path}`, n.content || "");
          }
        }
        const blob = await zip.generateAsync({ type: "blob" });
        triggerBlobDownload(blob, "codz_guest_projects.zip");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not download projects archive");
    }
  };

  const handleRestore = async (p: Project) => {
    setBusy(true);
    try {
      await api.restoreProject(p.id);
      await Promise.all([loadMeta(), onProjectsChanged()]);
      showToast(`Restored "${p.name}" from Bin`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Restore failed");
    } finally {
      setBusy(false);
    }
  };

  const handlePermanentDelete = async () => {
    if (!permDeleteTarget) return;
    setBusy(true);
    try {
      await api.deleteProject(permDeleteTarget.id, true);
      showToast(`Permanently deleted "${permDeleteTarget.name}"`);
      setPermDeleteTarget(null);
      await Promise.all([loadMeta(), onProjectsChanged()]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Permanent delete failed");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newFolderName.trim()) return;
    setBusy(true);
    try {
      await api.createProjectFolder({ name: newFolderName.trim(), parent_id: currentFolderId });
      setNewFolderName("");
      setNewFolderOpen(false);
      await loadMeta();
      showToast("Folder created");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not create folder");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    setBusy(true);
    try {
      if (renameTarget.kind === "folder") {
        await api.updateProjectFolder(renameTarget.id, { name: renameValue.trim() });
        await loadMeta();
        showToast("Folder renamed");
      } else {
        await onRenameProject(renameTarget.id, renameValue.trim());
        showToast("Project renamed");
      }
      setRenameTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Rename failed");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveTarget) return;
    setBusy(true);
    try {
      await onMoveProject(moveTarget.id, moveFolderId || null);
      setMoveTarget(null);
      showToast("Project moved");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Move failed");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteFolder = async () => {
    if (!deleteFolderTarget) return;
    setBusy(true);
    try {
      await api.deleteProjectFolder(deleteFolderTarget.id);
      if (currentFolderId === deleteFolderTarget.id) {
        setCurrentFolderId(deleteFolderTarget.parent_id || null);
      }
      setDeleteFolderTarget(null);
      await Promise.all([loadMeta(), onProjectsChanged()]);
      showToast("Folder removed; projects inside were kept safely.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not delete folder");
    } finally {
      setBusy(false);
    }
  };

  const iconBtnCls =
    "p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/80 transition";

  return (
    <div className={`min-h-screen flex flex-col ${isDark ? "bg-editor text-foreground" : "bg-muted text-foreground"}`}>
      {/* Top Navigation */}
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-border bg-background/95 px-4 sm:px-6 py-3 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackToIde}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to IDE</span>
          </button>
          <div className="hidden sm:block">
            <BrandLogo size="sm" isDark={isDark} />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle color theme"
            className="p-1.5 rounded-xl border border-border bg-card text-foreground hover:bg-muted transition"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          {user && (
            <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-2.5 py-1 text-xs">
              <Avatar name={user.name} src={user.avatar_url} size="xs" />
              <span className="hidden sm:inline max-w-[120px] truncate font-medium">{user.name}</span>
              <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${user.role === "admin" ? "bg-warning/20 text-warning border border-warning/40" : "bg-info/15 text-info border border-info/30"}`}>
                {user.role === "admin" ? "ADMIN" : "USER"}
              </span>
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6 py-7 space-y-6">
        {/* Heading */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {tab === "bin" ? "Bin — Recently Deleted" : "My Projects"}
            </h1>
            <p className="mt-1 text-xs text-muted-foreground">
              {tab === "bin"
                ? "Restore deleted cloud projects or permanently remove them."
                : user
                ? "Organize, search, download, and manage your cloud Java & Python projects."
                : "Guest workspaces saved locally in your browser. Sign in for cloud folders, sync, and Bin recovery."}
            </p>
          </div>
          {!user && (
            <Badge tone="amber">
              <HardDrive className="h-3 w-3" /> Guest Local
            </Badge>
          )}
        </div>

        {/* Action Toolbar (OnlineGDB-inspired) */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-3">
          <div className="flex flex-wrap items-center gap-2">
            {tab === "active" ? (
              <>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setNewProjName("");
                    setNewProjLang("java");
                    setNewProjFolderId(currentFolderId);
                    setNewProjOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Project</span>
                </Button>
                {user && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setNewFolderName("");
                      setNewFolderOpen(true);
                    }}
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    <span>New Folder</span>
                  </Button>
                )}
                <Button variant="secondary" size="sm" onClick={() => void handleDownloadAll()}>
                  <Download className="h-3.5 w-3.5" />
                  <span>Download All</span>
                </Button>
                {user && (
                  <Button variant="secondary" size="sm" onClick={() => setTab("bin")}>
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Bin</span>
                    {binProjects.length > 0 && (
                      <span className="ml-0.5 rounded-full bg-destructive/20 px-1.5 text-[10px] font-bold text-destructive">
                        {binProjects.length}
                      </span>
                    )}
                  </Button>
                )}
              </>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => setTab("active")}>
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to My Projects</span>
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search projects..."
                aria-label="Search projects"
                className="w-full rounded-xl border border-border bg-background pl-8 pr-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
              />
            </div>

            <div className="flex items-center rounded-xl border border-border bg-background p-0.5 text-[11px]">
              {(["all", "java", "python"] as LangFilter[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setLangFilter(key)}
                  className={`rounded-lg px-2.5 py-1 font-medium capitalize transition ${
                    langFilter === key
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {key}
                </button>
              ))}
            </div>

            <select
              aria-label="Sort projects"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs text-foreground focus:border-primary focus:outline-none"
            >
              <option value="updated_desc">Last Modified</option>
              <option value="name_asc">Name (A–Z)</option>
              <option value="created_desc">Recently Created</option>
            </select>
          </div>
        </div>

        {/* Folder Breadcrumbs */}
        {tab === "active" && user && (
          <nav aria-label="Project folders breadcrumb" className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <button
              type="button"
              onClick={() => setCurrentFolderId(null)}
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:text-foreground transition ${
                currentFolderId === null ? "font-semibold text-foreground" : ""
              }`}
            >
              <Folder className="h-3.5 w-3.5 text-primary" />
              My Projects
            </button>
            {breadcrumbs.map((crumb) => (
              <React.Fragment key={crumb.id}>
                <span>/</span>
                <button
                  type="button"
                  onClick={() => setCurrentFolderId(crumb.id)}
                  className={`rounded-md px-1.5 py-0.5 hover:text-foreground transition ${
                    crumb.id === currentFolderId ? "font-semibold text-foreground" : ""
                  }`}
                >
                  {crumb.name}
                </button>
              </React.Fragment>
            ))}
          </nav>
        )}

        {/* Projects Table */}
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/50 text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-semibold">Name</th>
                  <th className="px-4 py-3 font-semibold w-28">Type</th>
                  <th className="px-4 py-3 font-semibold w-36">{tab === "bin" ? "Deleted" : "Last Modified"}</th>
                  <th className="px-4 py-3 font-semibold w-36">Created</th>
                  <th className="px-4 py-3 font-semibold text-right w-56">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {loadingMeta && pagedProjects.length === 0 && visibleFolders.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-12 text-center text-muted-foreground">
                      Loading projects...
                    </td>
                  </tr>
                ) : (
                  <>
                    {/* Project Folders */}
                    {visibleFolders.map((folder) => (
                      <tr key={`folder-${folder.id}`} className="hover:bg-muted/35 transition">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => {
                              setSearch("");
                              setCurrentFolderId(folder.id);
                            }}
                            className="flex items-center gap-2.5 font-semibold text-foreground hover:text-primary transition"
                          >
                            <Folder className="h-4 w-4 text-primary shrink-0" />
                            <span className="truncate">{folder.name}</span>
                          </button>
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-bold tracking-wider text-primary">
                            FOLDER
                          </span>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{formatDate(folder.updated_at)}</td>
                        <td className="px-4 py-3 text-muted-foreground">{formatDate(folder.created_at)}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              title="Open Folder"
                              onClick={() => {
                                setSearch("");
                                setCurrentFolderId(folder.id);
                              }}
                              className={iconBtnCls}
                            >
                              <FolderOpen className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              title="Rename Folder"
                              onClick={() => {
                                setRenameTarget({ kind: "folder", id: folder.id, name: folder.name });
                                setRenameValue(folder.name);
                              }}
                              className={iconBtnCls}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Delete Folder"
                              onClick={() => setDeleteFolderTarget(folder)}
                              className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/15 transition"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}

                    {/* Projects */}
                    {pagedProjects.map((project) => {
                      const isCurrent = tab === "active" && project.id === activeProjectId;
                      return (
                        <tr
                          key={project.id}
                          className={`hover:bg-muted/35 transition ${isCurrent ? "bg-primary/[0.06]" : ""}`}
                        >
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              {tab === "active" ? (
                                <button
                                  type="button"
                                  onClick={() => void onOpenProject(project.id)}
                                  className="font-semibold text-foreground hover:text-primary transition truncate max-w-[300px]"
                                  title={`Open ${project.name}`}
                                >
                                  {project.name}
                                </button>
                              ) : (
                                <span className="font-semibold text-foreground truncate max-w-[300px]">
                                  {project.name}
                                </span>
                              )}
                              {isCurrent && (
                                <span className="rounded-full bg-success/15 border border-success/30 px-2 py-0 text-[9px] font-semibold uppercase text-success shrink-0">
                                  Active
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-md px-2 py-0.5 text-[10px] font-bold tracking-wider ${
                                project.language === "java"
                                  ? "bg-warning/15 text-warning border border-warning/30"
                                  : "bg-info/15 text-info border border-info/30"
                              }`}
                            >
                              {project.language === "java" ? "JAVA" : "PYTHON"}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">
                            {formatDate(tab === "bin" ? project.deleted_at : project.updated_at)}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">{formatDate(project.created_at)}</td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1">
                              {tab === "active" ? (
                                <>
                                  <button
                                    type="button"
                                    title="Open Project"
                                    aria-label={`Open ${project.name}`}
                                    onClick={() => void onOpenProject(project.id)}
                                    className={iconBtnCls}
                                  >
                                    <FolderOpen className="h-4 w-4 text-primary" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Rename Project"
                                    aria-label={`Rename ${project.name}`}
                                    onClick={() => {
                                      setRenameTarget({ kind: "project", id: project.id, name: project.name });
                                      setRenameValue(project.name);
                                    }}
                                    className={iconBtnCls}
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Duplicate Project"
                                    aria-label={`Duplicate ${project.name}`}
                                    onClick={() => void onDuplicateProject(project.id)}
                                    className={iconBtnCls}
                                  >
                                    <Copy className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Download Project"
                                    aria-label={`Download ${project.name}`}
                                    onClick={() => void handleDownloadOne(project)}
                                    className={iconBtnCls}
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                  </button>
                                  {user && (
                                    <button
                                      type="button"
                                      title="Move Project"
                                      aria-label={`Move ${project.name}`}
                                      onClick={() => {
                                        setMoveTarget(project);
                                        setMoveFolderId(project.folder_id || "");
                                      }}
                                      className={iconBtnCls}
                                    >
                                      <FolderInput className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    title="Delete Project"
                                    aria-label={`Delete ${project.name}`}
                                    onClick={() => setTrashTarget(project)}
                                    className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/15 transition"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleRestore(project)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-success/40 bg-success/10 px-2.5 py-1 text-[11px] font-semibold text-success hover:bg-success/20 transition"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    Restore
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => setPermDeleteTarget(project)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1 text-[11px] font-semibold text-destructive hover:bg-destructive/20 transition"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    Delete Permanently
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}

                    {visibleFolders.length === 0 && pagedProjects.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-12 text-center text-muted-foreground">
                          {tab === "bin"
                            ? "Your Bin is empty."
                            : search || langFilter !== "all"
                            ? "No matching projects found."
                            : "No projects in this folder yet. Click New Project to get started."}
                        </td>
                      </tr>
                    )}
                  </>
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {filteredProjects.length > PAGE_SIZE && (
            <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
              <span>
                Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredProjects.length)} of{" "}
                {filteredProjects.length} projects
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 hover:bg-muted disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <span className="px-2 font-medium text-foreground">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 hover:bg-muted disabled:opacity-40"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Separate Guest Workspaces Section */}
        {user && guestProjects.length > 0 && (
          <section className="space-y-3 pt-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-warning" />
                <h2 className="text-sm font-bold text-foreground">Guest Workspaces (Local Browser Only)</h2>
              </div>
              <Badge tone="amber">Separate from Cloud</Badge>
            </div>
            <div className="overflow-hidden rounded-2xl border border-warning/25 bg-card">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-warning/[0.06] text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Workspace Name</th>
                    <th className="px-4 py-2.5 font-semibold w-28">Type</th>
                    <th className="px-4 py-2.5 font-semibold w-36">Files</th>
                    <th className="px-4 py-2.5 font-semibold text-right w-48">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {guestProjects.map((gp) => (
                    <tr key={gp.id} className="hover:bg-muted/30">
                      <td className="px-4 py-2.5 font-medium text-foreground">{gp.name}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex rounded-md px-2 py-0.5 text-[10px] font-bold tracking-wider ${
                            gp.language === "java"
                              ? "bg-warning/15 text-warning border border-warning/30"
                              : "bg-info/15 text-info border border-info/30"
                          }`}
                        >
                          {gp.language === "java" ? "JAVA" : "PYTHON"}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {(() => {
                          const count = (gp.nodes || []).filter((n) => !n.is_folder).length;
                          return `${count} ${count === 1 ? "file" : "files"}`;
                        })()}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void onImportGuestProject(gp)}
                        >
                          <CloudUpload className="h-3.5 w-3.5 text-primary" />
                          <span>Import to Cloud</span>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>

      {/* Modals */}
      <ModalShell isOpen={newProjOpen} onClose={() => setNewProjOpen(false)} title="Create New Project" maxWidth="max-w-sm">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newProjName.trim()) return;
            setBusy(true);
            try {
              await onCreateProject(newProjName.trim(), newProjLang, newProjFolderId);
              setNewProjOpen(false);
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-3"
        >
          <input
            autoFocus
            required
            value={newProjName}
            onChange={(e) => setNewProjName(e.target.value)}
            placeholder="Project name (e.g. DSA Practice)"
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
          />
          <div className="flex gap-2">
            {(["java", "python"] as Language[]).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setNewProjLang(lang)}
                className={`flex-1 rounded-xl border py-2 text-xs font-semibold capitalize transition ${
                  newProjLang === lang
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border bg-background text-muted-foreground"
                }`}
              >
                {lang}
              </button>
            ))}
          </div>
          {user && folders.length > 0 && (
            <select
              value={newProjFolderId || ""}
              onChange={(e) => setNewProjFolderId(e.target.value || null)}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
            >
              <option value="">My Projects (Root)</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  Folder: {f.name}
                </option>
              ))}
            </select>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={() => setNewProjOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" disabled={busy}>Create Project</Button>
          </div>
        </form>
      </ModalShell>

      <ModalShell isOpen={newFolderOpen} onClose={() => setNewFolderOpen(false)} title="Create Project Folder" maxWidth="max-w-sm">
        <form onSubmit={handleSubmitCreateFolder} className="space-y-3">
          <input
            autoFocus
            required
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Folder name (e.g. Java, Python, Interviews)"
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
          />
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={() => setNewFolderOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" disabled={busy}>Create Folder</Button>
          </div>
        </form>
      </ModalShell>

      <ModalShell
        isOpen={renameTarget !== null}
        onClose={() => setRenameTarget(null)}
        title={renameTarget?.kind === "folder" ? "Rename Folder" : "Rename Project"}
        maxWidth="max-w-sm"
      >
        <form onSubmit={handleSubmitRename} className="space-y-3">
          <input
            autoFocus
            required
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
          />
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={() => setRenameTarget(null)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" disabled={busy}>Save Name</Button>
          </div>
        </form>
      </ModalShell>

      <ModalShell isOpen={moveTarget !== null} onClose={() => setMoveTarget(null)} title={`Move "${moveTarget?.name || ""}"`} maxWidth="max-w-sm">
        <form onSubmit={handleSubmitMove} className="space-y-3">
          <select
            value={moveFolderId}
            onChange={(e) => setMoveFolderId(e.target.value)}
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
          >
            <option value="">My Projects (Root)</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={() => setMoveTarget(null)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" disabled={busy}>Move Project</Button>
          </div>
        </form>
      </ModalShell>

      <ModalShell isOpen={trashTarget !== null} onClose={() => setTrashTarget(null)} title={`Move "${trashTarget?.name || ""}" to Bin?`} maxWidth="max-w-sm">
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground leading-relaxed">
            {user
              ? "This project and its files will be moved to the Bin. You can restore it anytime or permanently delete it later."
              : "This guest project will be removed from local browser storage."}
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={() => setTrashTarget(null)}>Cancel</Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={busy}
              onClick={async () => {
                if (!trashTarget) return;
                setBusy(true);
                try {
                  await onTrashProject(trashTarget.id);
                  setTrashTarget(null);
                  await loadMeta();
                } finally {
                  setBusy(false);
                }
              }}
            >
              {user ? "Move to Bin" : "Delete Project"}
            </Button>
          </div>
        </div>
      </ModalShell>

      <ModalShell isOpen={permDeleteTarget !== null} onClose={() => setPermDeleteTarget(null)} title={`Permanently delete "${permDeleteTarget?.name || ""}"?`} maxWidth="max-w-sm">
        <div className="space-y-3">
          <p className="text-xs text-destructive leading-relaxed">
            This action cannot be undone. All project files, notes, and cloud storage objects for this project will be permanently erased.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={() => setPermDeleteTarget(null)}>Cancel</Button>
            <Button type="button" variant="danger" size="sm" disabled={busy} onClick={() => void handlePermanentDelete()}>
              Delete Permanently
            </Button>
          </div>
        </div>
      </ModalShell>

      <ModalShell isOpen={deleteFolderTarget !== null} onClose={() => setDeleteFolderTarget(null)} title={`Delete folder "${deleteFolderTarget?.name || ""}"?`} maxWidth="max-w-sm">
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground leading-relaxed">
            Only the organizational folder will be removed. Any projects inside will be moved safely back to the parent folder or root.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={() => setDeleteFolderTarget(null)}>Cancel</Button>
            <Button type="button" variant="danger" size="sm" disabled={busy} onClick={() => void handleConfirmDeleteFolder()}>
              Delete Folder
            </Button>
          </div>
        </div>
      </ModalShell>
    </div>
  );
};
