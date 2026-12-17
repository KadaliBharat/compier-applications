import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor, { OnMount } from "@monaco-editor/react";
import JSZip from "jszip";
import {
  Activity,
  AlertCircle,
  ChevronDown,
  Cloud,
  CloudUpload,
  Code2,
  FolderKanban,
  HardDrive,
  LayoutDashboard,
  LogIn,
  LogOut,
  Moon,
  Play,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Shield,
  Square,
  Sun,
  Trash2,
  User as UserIcon,
  X,
} from "lucide-react";
import { api, getRunnerWsUrl } from "./api";
import { AuthModal, AuthMode } from "./components/AuthModal";
import { ConsolePanel } from "./components/ConsolePanel";
import { BulkUploadItem, FileTree } from "./components/FileTree";
import { DashboardTab, ProfileDashboard } from "./components/ProfileDashboard";
import { makeDefaultGuestProjects, newFileStarter } from "./starterTemplates";
import { AuthProviders, ConsoleChunk, FileNode, Language, Project, User } from "./types";

const GUEST_STORAGE_KEY = "codz_guest_projects_v1";
const LAST_PROJECT_KEY = "codz_last_cloud_project_v1";

function loadGuestProjects(): Project[] {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Project[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // fallback
  }
  return makeDefaultGuestProjects();
}

function getMonacoLanguage(path: string | null): string {
  if (!path) return "plaintext";
  if (path.endsWith(".java")) return "java";
  if (path.endsWith(".py")) return "python";
  if (path.endsWith(".json")) return "json";
  if (path.endsWith(".xml") || path.endsWith(".html")) return "xml";
  if (path.endsWith(".md")) return "markdown";
  return "plaintext";
}

interface PendingSaveEntry {
  projectId: string;
  nodeId: string;
  path: string;
  content: string;
}

export default function App() {
  const [isDark, setIsDark] = useState(true);
  const [fontSize, setFontSize] = useState(14);
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [providers, setProviders] = useState<AuthProviders>({
    email_password: true,
    guest_mode: true,
    google_oauth: false,
    smtp_configured: false,
    require_auth_for_execution: true,
  });

  // Modals & Views
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState<AuthMode>("login");
  const [authResetToken, setAuthResetToken] = useState("");
  const [viewMode, setViewMode] = useState<"ide" | "dashboard">("ide");
  const [dashboardTab, setDashboardTab] = useState<DashboardTab>("overview");
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const [projects, setProjects] = useState<Project[]>(() => loadGuestProjects());
  const [activeProjectId, setActiveProjectId] = useState<string>(() => loadGuestProjects()[0].id);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [dirtyPaths, setDirtyPaths] = useState<Record<string, boolean>>({});
  const [saveState, setSaveState] = useState<"saved" | "saving" | "unsaved" | "error">("saved");
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);

  // Per-file pending save queue so switching files/projects NEVER drops an edit
  const pendingSavesRef = useRef<Map<string, PendingSaveEntry>>(new Map());
  const fileTimersRef = useRef<Map<string, number>>(new Map());
  const notesTimerRef = useRef<number | null>(null);

  // New project dialog
  const [newProjModal, setNewProjModal] = useState(false);
  const [newProjName, setNewProjName] = useState("");
  const [newProjLang, setNewProjLang] = useState<Language>("python");
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);

  // Runner state
  const [runState, setRunState] = useState<"idle" | "compiling" | "running">("idle");
  const [consoleChunks, setConsoleChunks] = useState<ConsoleChunk[]>([]);
  const [exitInfo, setExitInfo] = useState<{ code: number; durationMs: number } | null>(null);
  const [stdinPreset, setStdinPreset] = useState("");
  const wsRef = useRef<WebSocket | null>(null);

  // Toast
  const [toast, setToast] = useState<string | null>(null);

  // Panel widths
  const [leftWidth, setLeftWidth] = useState(248);
  const [rightWidth, setRightWidth] = useState(400);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3600);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  // Persist guest projects locally whenever not logged in
  useEffect(() => {
    if (!user && authChecked) {
      localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(projects));
    }
  }, [projects, user, authChecked]);

  // Persist last active cloud project ID for refresh restoration
  useEffect(() => {
    if (user && activeProjectId && !activeProjectId.startsWith("guest-")) {
      localStorage.setItem(LAST_PROJECT_KEY, activeProjectId);
    }
  }, [user, activeProjectId]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0],
    [projects, activeProjectId]
  );

  const activeNodes = activeProject?.nodes || [];

  const activeFileNode = useMemo(
    () => activeNodes.find((n) => !n.is_folder && n.path === activeFilePath) || null,
    [activeNodes, activeFilePath]
  );

  // Ensure a valid tab is selected when switching projects
  useEffect(() => {
    if (!activeProject || !activeProject.nodes) return;
    const files = activeProject.nodes.filter((n) => !n.is_folder);
    const validTabs = openTabs.filter((t) => files.some((f) => f.path === t));
    if (validTabs.length !== openTabs.length) {
      setOpenTabs(validTabs);
    }
    if (!activeFilePath || !files.some((f) => f.path === activeFilePath)) {
      const preferred =
        files.find((f) => f.path === activeProject.entry_file)?.path || files[0]?.path || null;
      setActiveFilePath(preferred);
      if (preferred) {
        setOpenTabs((prev) => (prev.includes(preferred) ? prev : [preferred]));
      }
    }
  }, [activeProject, activeFilePath, openTabs]);

  // Flush all queued pending file saves immediately
  const flushPendingSaves = useCallback(async () => {
    for (const timerId of fileTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    fileTimersRef.current.clear();

    const entries = Array.from(pendingSavesRef.current.entries());
    if (entries.length === 0 || !user) return;

    setSaveState("saving");
    let anyFailed = false;
    for (const [key, item] of entries) {
      try {
        await api.updateNode(item.projectId, item.nodeId, { content: item.content });
        pendingSavesRef.current.delete(key);
        setDirtyPaths((d) => ({ ...d, [item.path]: false }));
      } catch {
        anyFailed = true;
      }
    }

    if (anyFailed) {
      setSaveState("error");
      showToast("Some changes could not be saved. Click Retry Save.");
    } else {
      setSaveState("saved");
      setLastSavedAt(new Date());
    }
  }, [user, showToast]);

  // Warn before closing tab if unsaved cloud changes exist
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (user && pendingSavesRef.current.size > 0) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [user]);

  const loadAuthenticatedWorkspace = useCallback(async (preferredProjectId?: string) => {
    const me = await api.getMe();
    setUser(me);
    const list = await api.listProjects();
    if (list.length > 0) {
      const remembered = preferredProjectId || localStorage.getItem(LAST_PROJECT_KEY);
      const targetMeta = list.find((p) => p.id === remembered) || list[0];
      const full = await api.getProject(targetMeta.id);
      setProjects(list.map((p) => (p.id === full.id ? full : p)));
      setActiveProjectId(full.id);
      const firstFile =
        (full.nodes || []).find((n) => !n.is_folder && n.path === full.entry_file)?.path ||
        (full.nodes || []).find((n) => !n.is_folder)?.path ||
        null;
      setOpenTabs(firstFile ? [firstFile] : []);
      setActiveFilePath(firstFile);
      setDirtyPaths({});
      setSaveState("saved");
      setLastSavedAt(new Date());
    }
  }, []);

  // Boot: check CSRF/providers, URL tokens (verify_token / reset_token), and existing HttpOnly session
  useEffect(() => {
    let mounted = true;
    const init = async () => {
      await api.getAuthProviders().then((p) => mounted && setProviders(p)).catch(() => {});

      const params = new URLSearchParams(window.location.search);
      const verifyTok = params.get("verify_token");
      const resetTok = params.get("reset_token");
      const authErr = params.get("auth_error");

      if (verifyTok) {
        window.history.replaceState({}, document.title, window.location.pathname);
        try {
          await api.verifyEmail(verifyTok);
          showToast("Email verified successfully!");
        } catch (err) {
          showToast(err instanceof Error ? err.message : "Email verification failed");
        }
      } else if (resetTok) {
        window.history.replaceState({}, document.title, window.location.pathname);
        setAuthInitialMode("reset");
        setAuthResetToken(resetTok);
        setAuthModalOpen(true);
      } else if (authErr) {
        window.history.replaceState({}, document.title, window.location.pathname);
        showToast(`Google sign-in failed: ${authErr}`);
      }

      try {
        await loadAuthenticatedWorkspace();
      } catch {
        if (mounted) setUser(null);
      } finally {
        if (mounted) setAuthChecked(true);
      }
    };
    init();
    return () => {
      mounted = false;
    };
  }, [loadAuthenticatedWorkspace, showToast]);

  const selectProject = async (projId: string) => {
    setProjectMenuOpen(false);
    await flushPendingSaves();
    setActiveProjectId(projId);
    setDirtyPaths({});

    if (user) {
      try {
        const full = await api.getProject(projId);
        setProjects((prev) => prev.map((p) => (p.id === full.id ? full : p)));
        const firstFile =
          (full.nodes || []).find((n) => !n.is_folder && n.path === full.entry_file)?.path ||
          (full.nodes || []).find((n) => !n.is_folder)?.path ||
          null;
        setOpenTabs(firstFile ? [firstFile] : []);
        setActiveFilePath(firstFile);
        setSaveState("saved");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Failed to load project");
      }
    } else {
      const target = projects.find((p) => p.id === projId);
      if (target) {
        const firstFile =
          (target.nodes || []).find((n) => !n.is_folder && n.path === target.entry_file)?.path ||
          (target.nodes || []).find((n) => !n.is_folder)?.path ||
          null;
        setOpenTabs(firstFile ? [firstFile] : []);
        setActiveFilePath(firstFile);
      }
    }
  };

  const handleLanguageSwitch = async (lang: Language) => {
    if (!activeProject || activeProject.language === lang) return;
    await flushPendingSaves();
    const existingMatch = projects.find((p) => p.language === lang);
    if (existingMatch) {
      await selectProject(existingMatch.id);
      return;
    }
    if (user) {
      const created = await api.createProject({
        name: `${lang === "java" ? "Java" : "Python"} Practice`,
        language: lang,
      });
      setProjects((prev) => [created, ...prev]);
      setActiveProjectId(created.id);
      setOpenTabs([created.entry_file]);
      setActiveFilePath(created.entry_file);
    }
  };

  const handleAuthSuccess = async (authedUser: User) => {
    setAuthModalOpen(false);
    setUser(authedUser);
    pendingSavesRef.current.clear();
    await loadAuthenticatedWorkspace();
    showToast(`Signed in as ${authedUser.name}`);
  };

  const handleLogout = async () => {
    setProfileMenuOpen(false);
    await flushPendingSaves();
    try {
      await api.logout();
    } catch {
      // ignore if session already expired
    }
    setUser(null);
    setViewMode("ide");
    const guest = loadGuestProjects();
    setProjects(guest);
    setActiveProjectId(guest[0].id);
    setOpenTabs([guest[0].entry_file]);
    setActiveFilePath(guest[0].entry_file);
    setDirtyPaths({});
    setSaveState("saved");
    showToast("Signed out. Cloud projects remain safely saved.");
  };

  const handleSaveGuestToCloud = async () => {
    if (!user) {
      setAuthInitialMode("login");
      setAuthModalOpen(true);
      return;
    }
    const guestData = loadGuestProjects();
    let importedCount = 0;
    let lastImported: Project | null = null;
    try {
      for (const target of guestData) {
        const imported = await api.importWorkspace({
          name: `${target.name} (Guest Import)`,
          language: target.language,
          entry_file: target.entry_file,
          notes: target.notes || "",
          nodes: (target.nodes || []).map((n) => ({
            path: n.path,
            is_folder: n.is_folder,
            content: n.content,
          })),
        });
        importedCount++;
        lastImported = imported;
        setProjects((prev) => [imported, ...prev]);
      }
      if (lastImported) {
        setActiveProjectId(lastImported.id);
        setOpenTabs([lastImported.entry_file]);
        setActiveFilePath(lastImported.entry_file);
      }
      showToast(`Imported ${importedCount} guest workspace(s) into your cloud account!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to import guest files");
    }
  };

  const persistSingleEntry = useCallback(
    async (key: string, entry: PendingSaveEntry) => {
      if (!user) {
        pendingSavesRef.current.delete(key);
        setDirtyPaths((d) => ({ ...d, [entry.path]: false }));
        setSaveState("saved");
        return;
      }
      setSaveState("saving");
      try {
        await api.updateNode(entry.projectId, entry.nodeId, { content: entry.content });
        // Only clear if content hasn't changed again while request was in flight
        const latest = pendingSavesRef.current.get(key);
        if (latest && latest.content === entry.content) {
          pendingSavesRef.current.delete(key);
          setDirtyPaths((d) => ({ ...d, [entry.path]: false }));
        }
        if (pendingSavesRef.current.size === 0) {
          setSaveState("saved");
          setLastSavedAt(new Date());
        }
      } catch (err) {
        setSaveState("error");
        showToast(err instanceof Error ? `Save failed: ${err.message}` : "Save failed. Click Retry.");
      }
    },
    [user, showToast]
  );

  const handleEditorChange = (value: string | undefined) => {
    if (!activeProject || !activeFileNode || value === undefined) return;
    const path = activeFileNode.path;
    const projId = activeProject.id;
    const nodeId = activeFileNode.id;

    setProjects((prev) =>
      prev.map((p) =>
        p.id !== projId
          ? p
          : {
              ...p,
              nodes: (p.nodes || []).map((n) => (n.path === path ? { ...n, content: value } : n)),
            }
      )
    );
    setDirtyPaths((d) => ({ ...d, [path]: true }));

    if (!user) {
      setSaveState("saved");
      setLastSavedAt(new Date());
      return;
    }

    setSaveState("unsaved");
    const key = `${projId}::${nodeId}`;
    const entry: PendingSaveEntry = { projectId: projId, nodeId, path, content: value };
    pendingSavesRef.current.set(key, entry);

    const existingTimer = fileTimersRef.current.get(key);
    if (existingTimer) window.clearTimeout(existingTimer);

    const timerId = window.setTimeout(() => {
      fileTimersRef.current.delete(key);
      const latest = pendingSavesRef.current.get(key);
      if (latest) {
        persistSingleEntry(key, latest);
      }
    }, 700);
    fileTimersRef.current.set(key, timerId);
  };

  const handleManualSave = useCallback(async () => {
    if (!activeProject || !activeFileNode) return;
    if (!user) {
      localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(projects));
      setDirtyPaths((d) => ({ ...d, [activeFileNode.path]: false }));
      setSaveState("saved");
      setLastSavedAt(new Date());
      showToast(`Saved ${activeFileNode.name} locally (Guest Mode)`);
      return;
    }
    const key = `${activeProject.id}::${activeFileNode.id}`;
    pendingSavesRef.current.set(key, {
      projectId: activeProject.id,
      nodeId: activeFileNode.id,
      path: activeFileNode.path,
      content: activeFileNode.content,
    });
    await flushPendingSaves();
    showToast(`Saved ${activeFileNode.name} to cloud`);
  }, [activeProject, activeFileNode, flushPendingSaves, projects, showToast, user]);

  // File Tree CRUD
  const handleSelectFile = (path: string) => {
    setActiveFilePath(path);
    setOpenTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
  };

  const handleCloseTab = (path: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const remaining = openTabs.filter((t) => t !== path);
    setOpenTabs(remaining);
    if (activeFilePath === path) {
      setActiveFilePath(remaining[remaining.length - 1] || null);
    }
  };

  const handleCreateNode = async (path: string, isFolder: boolean, customContent?: string) => {
    if (!activeProject) return;
    const content = isFolder
      ? ""
      : customContent !== undefined
      ? customContent
      : newFileStarter(path, activeProject.language);

    if (user) {
      try {
        const updatedNodes = await api.createNode(activeProject.id, {
          path,
          is_folder: isFolder,
          content,
        });
        setProjects((prev) =>
          prev.map((p) => (p.id === activeProject.id ? { ...p, nodes: updatedNodes } : p))
        );
        setLastSavedAt(new Date());
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not create item");
      }
    } else {
      const existing = (activeProject.nodes || []).some((n) => n.path === path);
      if (existing) {
        showToast(`'${path}' already exists`);
        return;
      }
      const parts = path.split("/");
      const newNodes: FileNode[] = [...(activeProject.nodes || [])];
      for (let i = 1; i < parts.length; i++) {
        const folderPath = parts.slice(0, i).join("/");
        if (!newNodes.some((n) => n.path === folderPath)) {
          newNodes.push({
            id: `g-${Date.now()}-${i}`,
            path: folderPath,
            name: parts[i - 1],
            is_folder: true,
            content: "",
          });
        }
      }
      newNodes.push({
        id: `g-${Date.now()}`,
        path,
        name: parts[parts.length - 1],
        is_folder: isFolder,
        content,
      });
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProject.id ? { ...p, nodes: newNodes } : p))
      );
    }
  };

  const handleBulkUpload = async (items: BulkUploadItem[]) => {
    if (!activeProject || items.length === 0) return;

    const uploadedFiles = items.filter((i) => !i.is_folder);
    const firstJava = uploadedFiles.find((f) => f.path.endsWith(".java"));
    const firstPy = uploadedFiles.find((f) => f.path.endsWith(".py"));
    const firstRunnable = firstJava || firstPy || uploadedFiles[0];

    let updatedLang = activeProject.language;
    let updatedEntry = activeProject.entry_file;
    if (firstJava && !firstPy && activeProject.language !== "java") {
      updatedLang = "java";
      updatedEntry = firstJava.path;
    } else if (firstPy && !firstJava && activeProject.language !== "python") {
      updatedLang = "python";
      updatedEntry = firstPy.path;
    } else if (firstRunnable && !(activeProject.nodes || []).some((n) => !n.is_folder)) {
      updatedEntry = firstRunnable.path;
    }

    if (user) {
      try {
        const updatedNodes = await api.bulkCreateNodes(activeProject.id, items, true);
        if (updatedLang !== activeProject.language || updatedEntry !== activeProject.entry_file) {
          await api.updateProject(activeProject.id, {
            language: updatedLang,
            entry_file: updatedEntry,
          });
        }
        setProjects((prev) =>
          prev.map((p) =>
            p.id === activeProject.id
              ? { ...p, language: updatedLang, entry_file: updatedEntry, nodes: updatedNodes }
              : p
          )
        );
        setLastSavedAt(new Date());
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Folder upload failed");
        return;
      }
    } else {
      const byPath = new Map<string, FileNode>();
      for (const existing of activeProject.nodes || []) {
        byPath.set(existing.path, existing);
      }
      let seq = 0;
      for (const item of items) {
        const norm = item.path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        if (!norm) continue;
        const parts = norm.split("/");
        for (let i = 1; i < parts.length; i++) {
          const fp = parts.slice(0, i).join("/");
          if (!byPath.has(fp)) {
            byPath.set(fp, {
              id: `g-${Date.now()}-${seq++}`,
              path: fp,
              name: parts[i - 1],
              is_folder: true,
              content: "",
            });
          }
        }
        const cur = byPath.get(norm);
        if (cur && !cur.is_folder && !item.is_folder) {
          byPath.set(norm, { ...cur, content: item.content });
        } else if (!cur) {
          byPath.set(norm, {
            id: `g-${Date.now()}-${seq++}`,
            path: norm,
            name: parts[parts.length - 1],
            is_folder: item.is_folder,
            content: item.is_folder ? "" : item.content,
          });
        }
      }
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id
            ? { ...p, language: updatedLang, entry_file: updatedEntry, nodes: Array.from(byPath.values()) }
            : p
        )
      );
    }

    if (firstRunnable) {
      handleSelectFile(firstRunnable.path);
    }
    showToast(`Uploaded ${uploadedFiles.length} file${uploadedFiles.length === 1 ? "" : "s"}!`);
  };

  const handleRenameNode = async (node: FileNode, newPath: string) => {
    if (!activeProject) return;
    await flushPendingSaves();
    if (user) {
      try {
        const updatedNodes = await api.updateNode(activeProject.id, node.id, { new_path: newPath });
        setProjects((prev) =>
          prev.map((p) =>
            p.id === activeProject.id
              ? {
                  ...p,
                  entry_file: p.entry_file === node.path ? newPath : p.entry_file,
                  nodes: updatedNodes,
                }
              : p
          )
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Rename failed");
        return;
      }
    } else {
      const oldPath = node.path;
      const updatedNodes = (activeProject.nodes || []).map((n) => {
        if (n.path === oldPath) {
          return { ...n, path: newPath, name: newPath.split("/").pop() || newPath };
        }
        if (node.is_folder && n.path.startsWith(oldPath + "/")) {
          return { ...n, path: newPath + n.path.slice(oldPath.length) };
        }
        return n;
      });
      const updatedEntry =
        activeProject.entry_file === oldPath
          ? newPath
          : node.is_folder && activeProject.entry_file.startsWith(oldPath + "/")
          ? newPath + activeProject.entry_file.slice(oldPath.length)
          : activeProject.entry_file;
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id ? { ...p, entry_file: updatedEntry, nodes: updatedNodes } : p
        )
      );
    }

    setOpenTabs((tabs) =>
      tabs.map((t) =>
        t === node.path
          ? newPath
          : node.is_folder && t.startsWith(node.path + "/")
          ? newPath + t.slice(node.path.length)
          : t
      )
    );
    if (activeFilePath === node.path) setActiveFilePath(newPath);
  };

  const handleDeleteNode = async (node: FileNode) => {
    if (!activeProject) return;
    // Cancel any pending save for the deleted node
    const key = `${activeProject.id}::${node.id}`;
    const timer = fileTimersRef.current.get(key);
    if (timer) window.clearTimeout(timer);
    fileTimersRef.current.delete(key);
    pendingSavesRef.current.delete(key);

    if (user) {
      try {
        const updatedNodes = await api.deleteNode(activeProject.id, node.id);
        setProjects((prev) =>
          prev.map((p) => (p.id === activeProject.id ? { ...p, nodes: updatedNodes } : p))
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Delete failed");
        return;
      }
    } else {
      const updatedNodes = (activeProject.nodes || []).filter(
        (n) => !(n.path === node.path || (node.is_folder && n.path.startsWith(node.path + "/")))
      );
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProject.id ? { ...p, nodes: updatedNodes } : p))
      );
    }
    setOpenTabs((tabs) =>
      tabs.filter((t) => !(t === node.path || (node.is_folder && t.startsWith(node.path + "/"))))
    );
  };

  const handleSetEntryFile = async (path: string) => {
    if (!activeProject) return;
    setProjects((prev) =>
      prev.map((p) => (p.id === activeProject.id ? { ...p, entry_file: path } : p))
    );
    if (user) {
      await api.updateProject(activeProject.id, { entry_file: path }).catch(() => {});
    }
    showToast(`Set '${path}' as main entry file`);
  };

  const handleNotesChange = (notes: string) => {
    if (!activeProject) return;
    const projId = activeProject.id;
    setProjects((prev) => prev.map((p) => (p.id === projId ? { ...p, notes } : p)));
    if (user) {
      if (notesTimerRef.current) window.clearTimeout(notesTimerRef.current);
      notesTimerRef.current = window.setTimeout(() => {
        api.updateProject(projId, { notes }).catch(() => {});
      }, 700);
    }
  };

  const handleDownloadZip = async () => {
    if (!activeProject) return;
    const zip = new JSZip();
    for (const node of activeProject.nodes || []) {
      if (!node.is_folder) {
        zip.file(node.path, node.content || "");
      }
    }
    const blob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeProject.name.replace(/\s+/g, "_")}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const createProjectAction = async (name: string, language: Language) => {
    await flushPendingSaves();
    if (user) {
      try {
        const created = await api.createProject({ name, language });
        setProjects((prev) => [created, ...prev]);
        setActiveProjectId(created.id);
        setOpenTabs([created.entry_file]);
        setActiveFilePath(created.entry_file);
        showToast(`Created project '${created.name}'`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Failed to create project");
      }
    } else {
      const defaults = makeDefaultGuestProjects();
      const base = defaults.find((d) => d.language === language) || defaults[0];
      const newProj: Project = {
        ...base,
        id: `guest-${Date.now()}`,
        name,
        nodes: (base.nodes || []).map((n) => ({ ...n, id: `${n.id}-${Date.now()}` })),
      };
      setProjects((prev) => [newProj, ...prev]);
      setActiveProjectId(newProj.id);
      setOpenTabs([newProj.entry_file]);
      setActiveFilePath(newProj.entry_file);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newProjName.trim() || `${newProjLang === "java" ? "Java" : "Python"} Project`;
    setNewProjModal(false);
    setNewProjName("");
    await createProjectAction(name, newProjLang);
  };

  const handleDeleteProject = async (projId: string) => {
    if (projects.length <= 1) {
      showToast("Keep at least one workspace");
      return;
    }
    if (user) {
      await api.deleteProject(projId).catch(() => {});
    }
    const remaining = projects.filter((p) => p.id !== projId);
    setProjects(remaining);
    if (activeProjectId === projId) {
      await selectProject(remaining[0].id);
    }
  };

  const appendChunk = useCallback((kind: ConsoleChunk["kind"], text: string) => {
    setConsoleChunks((prev) => [
      ...prev,
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind, text },
    ]);
  }, []);

  const runTarget = useMemo(() => {
    if (!activeProject) return { language: "python" as Language, entryFile: "main.py" };
    if (activeFilePath?.endsWith(".java")) {
      return { language: "java" as Language, entryFile: activeFilePath };
    }
    if (activeFilePath?.endsWith(".py")) {
      return { language: "python" as Language, entryFile: activeFilePath };
    }
    return { language: activeProject.language, entryFile: activeProject.entry_file };
  }, [activeProject, activeFilePath]);

  const handleRun = useCallback(() => {
    if (!activeProject || runState !== "idle") return;
    if (providers.require_auth_for_execution && !user) {
      setAuthInitialMode("login");
      setAuthModalOpen(true);
      showToast("Sign in or create a free account to run code securely.");
      return;
    }

    wsRef.current?.close();
    setConsoleChunks([]);
    setExitInfo(null);
    setRunState(runTarget.language === "java" ? "compiling" : "running");

    const ws = new WebSocket(getRunnerWsUrl());
    wsRef.current = ws;

    const filesPayload = (activeProject.nodes || [])
      .filter((n) => !n.is_folder)
      .map((n) => ({ path: n.path, content: n.content }));

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: "start",
          language: runTarget.language,
          entry_file: runTarget.entryFile,
          files: filesPayload,
          stdin: stdinPreset,
        })
      );
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "status") {
          setRunState(msg.state === "compiling" ? "compiling" : "running");
        } else if (msg.type === "system") {
          appendChunk("system", msg.data);
        } else if (msg.type === "stdout") {
          appendChunk("stdout", msg.data);
        } else if (msg.type === "stderr") {
          appendChunk("stderr", msg.data);
        } else if (msg.type === "exit") {
          setExitInfo({ code: msg.code ?? 0, durationMs: msg.duration_ms ?? 0 });
          setRunState("idle");
        }
      } catch {
        // ignore parse errors
      }
    };

    ws.onerror = () => {
      appendChunk("stderr", "WebSocket connection error or session unauthorized.\n");
      setRunState("idle");
    };

    ws.onclose = (ev) => {
      if (ev.code === 1008) {
        appendChunk("stderr", `${ev.reason || "Authentication required to run code."}\n`);
      }
      setRunState((cur) => (cur !== "idle" ? "idle" : cur));
    };
  }, [activeProject, appendChunk, providers.require_auth_for_execution, runState, runTarget, showToast, stdinPreset, user]);

  const handleStop = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "kill" }));
    }
  };

  const handleSendInteractiveInput = (line: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      appendChunk("stdin", `${line}\n`);
      wsRef.current.send(JSON.stringify({ type: "stdin", data: `${line}\n` }));
    }
  };

  const handleSendEof = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "eof" }));
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleManualSave();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && viewMode === "ide") {
        e.preventDefault();
        handleRun();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleManualSave, handleRun, viewMode]);

  const handleEditorMount: OnMount = (editor, monaco) => {
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => handleRun());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => handleManualSave());
  };

  const startResizeLeft = (e: React.MouseEvent) => {
    const startX = e.clientX;
    const startW = leftWidth;
    const onMove = (ev: MouseEvent) => setLeftWidth(Math.max(180, Math.min(420, startW + ev.clientX - startX)));
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startResizeRight = (e: React.MouseEvent) => {
    const startX = e.clientX;
    const startW = rightWidth;
    const onMove = (ev: MouseEvent) => setRightWidth(Math.max(260, Math.min(680, startW - (ev.clientX - startX))));
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const openDashboardTab = async (t: DashboardTab) => {
    setProfileMenuOpen(false);
    await flushPendingSaves();
    setDashboardTab(t);
    setViewMode("dashboard");
  };

  if (viewMode === "dashboard" && user) {
    return (
      <ProfileDashboard
        initialTab={dashboardTab}
        onBackToIde={() => setViewMode("ide")}
        onOpenProject={async (projId) => {
          setViewMode("ide");
          await selectProject(projId);
        }}
        onCreateProject={createProjectAction}
        onRenameProject={async (projId, newName) => {
          await api.updateProject(projId, { name: newName });
          setProjects((prev) => prev.map((p) => (p.id === projId ? { ...p, name: newName } : p)));
        }}
        onDeleteProject={handleDeleteProject}
        onUserUpdated={(updated) => setUser(updated)}
        onLogout={handleLogout}
        onAccountDeleted={() => {
          setUser(null);
          setViewMode("ide");
          const guest = loadGuestProjects();
          setProjects(guest);
          setActiveProjectId(guest[0].id);
          showToast("Account deleted.");
        }}
      />
    );
  }

  const lastSavedStr = lastSavedAt
    ? lastSavedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "";

  return (
    <div
      className={`flex flex-col h-screen w-screen overflow-hidden ${
        isDark ? "bg-[#0b1120] text-slate-100" : "bg-white text-slate-900"
      }`}
    >
      {/* Top Navbar */}
      <header
        className={`flex items-center justify-between px-3 py-2 border-b shrink-0 gap-2 ${
          isDark ? "bg-[#0d1323] border-slate-800" : "bg-slate-50 border-slate-200"
        }`}
      >
        {/* Left: Brand + Project Selector + Language Pill */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white shadow shadow-blue-600/30">
              <Code2 className="h-4.5 w-4.5" />
            </div>
            <span className="font-bold text-sm tracking-tight hidden sm:inline">Codz</span>
          </div>

          {/* Project Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setProjectMenuOpen((v) => !v)}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition max-w-[190px] ${
                isDark
                  ? "border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200"
                  : "border-slate-300 bg-white hover:bg-slate-100 text-slate-800"
              }`}
            >
              <FolderKanban className="h-3.5 w-3.5 text-blue-400 shrink-0" />
              <span className="truncate">{activeProject?.name || "Workspace"}</span>
              <ChevronDown className="h-3 w-3 text-slate-400 shrink-0" />
            </button>

            {projectMenuOpen && (
              <div
                className={`absolute left-0 mt-1.5 w-64 rounded-xl border shadow-xl z-40 p-1.5 ${
                  isDark ? "bg-[#111827] border-slate-700" : "bg-white border-slate-200"
                }`}
              >
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {user ? "Cloud Workspaces" : "Guest Workspaces (Local)"}
                </div>
                <div className="max-h-56 overflow-y-auto space-y-0.5">
                  {projects.map((p) => (
                    <div
                      key={p.id}
                      onClick={() => selectProject(p.id)}
                      className={`group flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs cursor-pointer ${
                        p.id === activeProject?.id
                          ? "bg-blue-600/20 text-blue-400 font-medium"
                          : isDark
                          ? "hover:bg-slate-800 text-slate-300"
                          : "hover:bg-slate-100 text-slate-700"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            p.language === "java"
                              ? "bg-orange-500/20 text-orange-400"
                              : "bg-sky-500/20 text-sky-400"
                          }`}
                        >
                          {p.language === "java" ? "JAVA" : "PY"}
                        </span>
                        <span className="truncate">{p.name}</span>
                      </div>
                      {projects.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteProject(p.id);
                          }}
                          className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-red-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <div className="mt-1.5 pt-1.5 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setProjectMenuOpen(false);
                      setNewProjModal(true);
                    }}
                    className="w-full flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-blue-400 hover:bg-blue-600/10"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New Project
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Language Switcher Pill */}
          <div
            className={`hidden md:flex items-center rounded-lg p-0.5 border ${
              isDark ? "bg-slate-900 border-slate-800" : "bg-slate-200 border-slate-300"
            }`}
          >
            <button
              type="button"
              onClick={() => handleLanguageSwitch("python")}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition ${
                activeProject?.language === "python"
                  ? "bg-sky-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Python 3
            </button>
            <button
              type="button"
              onClick={() => handleLanguageSwitch("java")}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition ${
                activeProject?.language === "java"
                  ? "bg-orange-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Java
            </button>
          </div>

          {/* Storage Location Badge */}
          {user ? (
            <span
              title="All projects & files are saved to the server SQLite database"
              className="hidden xl:inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-medium text-emerald-400"
            >
              <Cloud className="h-3 w-3" /> Cloud Saved
            </span>
          ) : (
            <span
              title="Guest files are stored in browser localStorage only. Sign in to save permanently."
              className="hidden xl:inline-flex items-center gap-1 rounded-full bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 text-[10px] font-medium text-amber-300"
            >
              <HardDrive className="h-3 w-3" /> Guest · Local Only
            </span>
          )}
        </div>

        {/* Center: Run / Stop + Save Status */}
        <div className="flex items-center gap-2">
          {runState === "idle" ? (
            <button
              type="button"
              onClick={handleRun}
              title={`Compile & Run ${runTarget.entryFile} (Ctrl+Enter)`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] px-4 py-1.5 text-xs font-semibold text-white shadow-md shadow-emerald-600/25 transition"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Run</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 px-4 py-1.5 text-xs font-semibold text-white shadow-md transition"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              Stop
            </button>
          )}

          {saveState === "error" ? (
            <button
              type="button"
              onClick={flushPendingSaves}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 transition"
            >
              <AlertCircle className="h-3.5 w-3.5" />
              <span>Retry Save</span>
              <RefreshCw className="h-3 w-3" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleManualSave}
              title="Save file (Ctrl+S)"
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                isDark
                  ? "border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300"
                  : "border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
              }`}
            >
              <Save className="h-3.5 w-3.5" />
              <span>
                {saveState === "saving"
                  ? "Saving..."
                  : saveState === "unsaved"
                  ? "Unsaved*"
                  : user
                  ? lastSavedStr
                    ? `Saved ${lastSavedStr}`
                    : "Saved"
                  : "Saved locally"}
              </span>
            </button>
          )}
        </div>

        {/* Right: Font size, Theme, Auth / Profile Dropdown */}
        <div className="flex items-center gap-1.5">
          <div className="hidden lg:flex items-center gap-1 text-xs text-slate-400 mr-1">
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.max(11, s - 1))}
              className="px-1.5 py-0.5 rounded hover:bg-slate-800"
              title="Decrease font size"
            >
              A-
            </button>
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.min(22, s + 1))}
              className="px-1.5 py-0.5 rounded hover:bg-slate-800"
              title="Increase font size"
            >
              A+
            </button>
          </div>

          <button
            type="button"
            onClick={() => setIsDark((d) => !d)}
            title="Toggle Dark/Light Theme"
            className={`p-1.5 rounded-lg border transition ${
              isDark
                ? "border-slate-700 bg-slate-900 text-slate-300 hover:text-white"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
            }`}
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {user ? (
            <div className="relative flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleSaveGuestToCloud}
                title="Import local guest workspaces into your cloud account"
                className="hidden xl:inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300"
              >
                <CloudUpload className="h-3.5 w-3.5 text-blue-400" />
                Import Guest
              </button>

              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1 text-xs transition"
              >
                {user.avatar_url ? (
                  <img src={user.avatar_url} alt={user.name} className="h-5 w-5 rounded-full object-cover" />
                ) : (
                  <UserIcon className="h-3.5 w-3.5 text-blue-400" />
                )}
                <span className="max-w-[110px] truncate font-medium">{user.name}</span>
                <ChevronDown className="h-3 w-3 text-slate-400" />
              </button>

              {profileMenuOpen && (
                <div
                  className={`absolute right-0 top-full mt-1.5 w-52 rounded-xl border shadow-2xl z-50 p-1.5 text-xs ${
                    isDark ? "bg-[#111827] border-slate-700 text-slate-200" : "bg-white border-slate-200 text-slate-800"
                  }`}
                >
                  <div className="px-2.5 py-1.5 border-b border-slate-800 mb-1">
                    <div className="font-semibold truncate">{user.name}</div>
                    <div className="text-[11px] text-slate-400 truncate">@{user.username}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openDashboardTab("overview")}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-blue-600/20"
                  >
                    <UserIcon className="h-3.5 w-3.5 text-blue-400" /> My Profile
                  </button>
                  <button
                    type="button"
                    onClick={() => openDashboardTab("overview")}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-blue-600/20"
                  >
                    <LayoutDashboard className="h-3.5 w-3.5 text-sky-400" /> Dashboard
                  </button>
                  <button
                    type="button"
                    onClick={() => openDashboardTab("projects")}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-blue-600/20"
                  >
                    <FolderKanban className="h-3.5 w-3.5 text-emerald-400" /> My Projects
                  </button>
                  <button
                    type="button"
                    onClick={() => openDashboardTab("activity")}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-blue-600/20"
                  >
                    <Activity className="h-3.5 w-3.5 text-amber-400" /> Recent Activity
                  </button>
                  <button
                    type="button"
                    onClick={() => openDashboardTab("settings")}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-blue-600/20"
                  >
                    <Settings className="h-3.5 w-3.5 text-slate-400" /> Account Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => openDashboardTab("security")}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-blue-600/20"
                  >
                    <Shield className="h-3.5 w-3.5 text-purple-400" /> Security
                  </button>
                  <div className="my-1 border-t border-slate-800" />
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-rose-500/20 text-rose-400"
                  >
                    <LogOut className="h-3.5 w-3.5" /> Logout
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setAuthInitialMode("login");
                setAuthModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 px-3 py-1.5 text-xs font-semibold text-white shadow transition"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Sign In / Register</span>
            </button>
          )}
        </div>
      </header>

      {/* Main 3-Pane IDE Body */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div style={{ width: leftWidth }} className="shrink-0 h-full">
          <FileTree
            nodes={activeNodes}
            activePath={activeFilePath}
            entryFile={activeProject?.entry_file || ""}
            onSelectFile={handleSelectFile}
            onCreateNode={handleCreateNode}
            onBulkUpload={handleBulkUpload}
            onRenameNode={handleRenameNode}
            onDeleteNode={handleDeleteNode}
            onSetEntryFile={handleSetEntryFile}
            onDownloadZip={handleDownloadZip}
            isDark={isDark}
          />
        </div>

        <div
          onMouseDown={startResizeLeft}
          className="w-1 cursor-col-resize bg-transparent hover:bg-blue-500/50 transition shrink-0"
        />

        <div className="flex-1 flex flex-col min-w-0 h-full">
          <div
            className={`flex items-center overflow-x-auto border-b shrink-0 ${
              isDark ? "bg-[#0d1323] border-slate-800" : "bg-slate-100 border-slate-200"
            }`}
          >
            {openTabs.map((tabPath) => {
              const active = tabPath === activeFilePath;
              const dirty = dirtyPaths[tabPath];
              const name = tabPath.split("/").pop() || tabPath;
              return (
                <div
                  key={tabPath}
                  onClick={() => setActiveFilePath(tabPath)}
                  title={tabPath}
                  className={`group flex items-center gap-2 px-3 py-2 text-xs border-r cursor-pointer shrink-0 transition ${
                    active
                      ? isDark
                        ? "bg-[#0b1120] text-white border-t-2 border-t-blue-500 border-r-slate-800"
                        : "bg-white text-slate-900 border-t-2 border-t-blue-500 border-r-slate-200"
                      : isDark
                      ? "text-slate-400 hover:bg-slate-800/50 border-r-slate-800"
                      : "text-slate-600 hover:bg-slate-200/60 border-r-slate-200"
                  }`}
                >
                  <span>{name}</span>
                  {dirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
                  <button
                    type="button"
                    onClick={(e) => handleCloseTab(tabPath, e)}
                    className="opacity-60 group-hover:opacity-100 hover:text-rose-400 rounded"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
            <div className="ml-auto px-3 text-[11px] text-slate-500 shrink-0 hidden sm:block">
              Run target: <span className="text-emerald-400 font-mono">{runTarget.entryFile}</span>
            </div>
          </div>

          <div className="flex-1 min-h-0">
            {activeFileNode ? (
              <Editor
                height="100%"
                path={activeFileNode.path}
                language={getMonacoLanguage(activeFileNode.path)}
                value={activeFileNode.content}
                theme={isDark ? "vs-dark" : "light"}
                onChange={handleEditorChange}
                onMount={handleEditorMount}
                options={{
                  fontSize,
                  fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                  minimap: { enabled: false },
                  automaticLayout: true,
                  tabSize: 4,
                  scrollBeyondLastLine: false,
                  padding: { top: 12 },
                  smoothScrolling: true,
                }}
              />
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-500">
                Select or create a file in the Explorer to start coding.
              </div>
            )}
          </div>
        </div>

        <div
          onMouseDown={startResizeRight}
          className="w-1 cursor-col-resize bg-transparent hover:bg-blue-500/50 transition shrink-0"
        />

        <div style={{ width: rightWidth }} className="shrink-0 h-full">
          <ConsolePanel
            chunks={consoleChunks}
            runState={runState}
            exitInfo={exitInfo}
            stdinPreset={stdinPreset}
            notes={activeProject?.notes || ""}
            onChangeStdinPreset={setStdinPreset}
            onChangeNotes={handleNotesChange}
            onSendInteractiveInput={handleSendInteractiveInput}
            onSendEof={handleSendEof}
            onClearConsole={() => {
              setConsoleChunks([]);
              setExitInfo(null);
            }}
            isDark={isDark}
          />
        </div>
      </div>

      {/* Auth Modal */}
      <AuthModal
        isOpen={authModalOpen}
        initialMode={authInitialMode}
        initialResetToken={authResetToken}
        providers={providers}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={handleAuthSuccess}
      />

      {/* New Project Modal */}
      {newProjModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <form
            onSubmit={handleCreateProject}
            className={`w-full max-w-sm rounded-2xl border p-5 shadow-2xl ${
              isDark ? "bg-[#0d1323] border-slate-800" : "bg-white border-slate-200"
            }`}
          >
            <h3 className="text-base font-semibold mb-3">Create New Workspace</h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Workspace Name</label>
                <input
                  autoFocus
                  type="text"
                  placeholder="e.g. DSA Practice"
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  className={`w-full rounded-lg border px-3 py-2 text-sm focus:border-blue-500 focus:outline-none ${
                    isDark ? "bg-slate-900 border-slate-700 text-white" : "bg-slate-50 border-slate-300"
                  }`}
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Language</label>
                <div className="grid grid-cols-2 gap-2">
                  {(["python", "java"] as Language[]).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setNewProjLang(lang)}
                      className={`rounded-lg border py-2 text-xs font-semibold transition ${
                        newProjLang === lang
                          ? "border-blue-500 bg-blue-600/20 text-blue-400"
                          : isDark
                          ? "border-slate-700 text-slate-400"
                          : "border-slate-300 text-slate-600"
                      }`}
                    >
                      {lang === "python" ? "Python 3" : "Java (OpenJDK)"}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewProjModal(false)}
                className="rounded-lg px-3 py-1.5 text-xs text-slate-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-blue-600 hover:bg-blue-500 px-4 py-1.5 text-xs font-semibold text-white"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-slate-900 border border-slate-700 px-4 py-2 text-xs text-slate-100 shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
