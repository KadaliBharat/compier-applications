import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor, { OnMount } from "@monaco-editor/react";
import JSZip from "jszip";
import {
  Activity,
  AlertCircle,
  BarChart3,
  ChevronDown,
  Cloud,
  CloudUpload,
  Files,
  FolderKanban,
  HardDrive,
  LayoutDashboard,
  LogIn,
  LogOut,
  Moon,
  PanelLeft,
  Play,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Shield,
  Square,
  Sun,
  Terminal,
  Trash2,
  User as UserIcon,
  Users,
  WrapText,
  X,
} from "lucide-react";
import { api, getRunnerWsUrl } from "./api";
import { AdminDashboard, AdminTab } from "./components/AdminDashboard";
import { AuthModal, AuthMode } from "./components/AuthModal";
import { ConsolePanel } from "./components/ConsolePanel";
import { BulkUploadItem, FileTree } from "./components/FileTree";
import { DashboardTab, ProfileDashboard } from "./components/ProfileDashboard";
import { BrandLogo } from "./components/ui/BrandLogo";
import { Avatar, Badge, Button, ModalShell } from "./components/ui/Primitives";
import { makeDefaultGuestProjects, newFileStarter } from "./starterTemplates";
import { AuthProviders, ConsoleChunk, FileNode, Language, Project, User } from "./types";

const GUEST_STORAGE_KEY = "codz_guest_projects_v1";
const LAST_PROJECT_KEY = "codz_last_cloud_project_v1";
const PREFS_KEY = "codz_ide_prefs_v1";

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

function loadPrefs(): {
  isDark: boolean;
  fontSize: number;
  leftWidth: number;
  rightWidth: number;
  bottomHeight: number;
  consoleDock: "right" | "bottom";
  wordWrap: boolean;
} {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        isDark: typeof p.isDark === "boolean" ? p.isDark : true,
        fontSize: typeof p.fontSize === "number" ? p.fontSize : 14,
        leftWidth: typeof p.leftWidth === "number" ? p.leftWidth : 264,
        rightWidth: typeof p.rightWidth === "number" ? p.rightWidth : 340,
        bottomHeight: typeof p.bottomHeight === "number" ? p.bottomHeight : 230,
        consoleDock: p.consoleDock === "bottom" ? "bottom" : "right",
        wordWrap: typeof p.wordWrap === "boolean" ? p.wordWrap : true,
      };
    }
  } catch {
    // ignore
  }
  return {
    isDark: true,
    fontSize: 14,
    leftWidth: 264,
    rightWidth: 340,
    bottomHeight: 230,
    consoleDock: "right",
    wordWrap: true,
  };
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
  const initialPrefs = useMemo(() => loadPrefs(), []);
  const [isDark, setIsDark] = useState(initialPrefs.isDark);
  const [fontSize, setFontSize] = useState(initialPrefs.fontSize);
  const [leftWidth, setLeftWidth] = useState(initialPrefs.leftWidth);
  const [rightWidth, setRightWidth] = useState(initialPrefs.rightWidth);
  const [bottomHeight, setBottomHeight] = useState(initialPrefs.bottomHeight);
  const [consoleDock, setConsoleDock] = useState<"right" | "bottom">(initialPrefs.consoleDock);
  const [consoleCollapsed, setConsoleCollapsed] = useState(false);
  const [wordWrap, setWordWrap] = useState(initialPrefs.wordWrap);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobilePane, setMobilePane] = useState<"files" | "editor" | "console">("editor");

  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [providers, setProviders] = useState<AuthProviders>({
    email_password: true,
    guest_mode: true,
    allow_guest_execution: true,
    google_oauth: false,
    smtp_configured: false,
    require_auth_for_execution: false,
  });

  // Modals & Views
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState<AuthMode>("login");
  const [authResetToken, setAuthResetToken] = useState("");
  const [viewMode, setViewMode] = useState<"ide" | "dashboard" | "admin">("ide");
  const [dashboardTab, setDashboardTab] = useState<DashboardTab>("overview");
  const [adminTab, setAdminTab] = useState<AdminTab>("overview");
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const [projects, setProjects] = useState<Project[]>(() => loadGuestProjects());
  const [activeProjectId, setActiveProjectId] = useState<string>(() => loadGuestProjects()[0].id);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [dirtyPaths, setDirtyPaths] = useState<Record<string, boolean>>({});
  const [saveState, setSaveState] = useState<"saved" | "saving" | "unsaved" | "error">("saved");
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);

  // Per-file pending save queue so switching files/projects never drops an edit
  const pendingSavesRef = useRef<Map<string, PendingSaveEntry>>(new Map());
  const fileTimersRef = useRef<Map<string, number>>(new Map());
  const notesTimerRef = useRef<number | null>(null);

  // New project dialog
  const [newProjModal, setNewProjModal] = useState(false);
  const [forcePwCur, setForcePwCur] = useState("");
  const [forcePwNext, setForcePwNext] = useState("");
  const [forcePwConfirm, setForcePwConfirm] = useState("");
  const [forcePwError, setForcePwError] = useState<string | null>(null);
  const [forcePwSaving, setForcePwSaving] = useState(false);
  const [newProjName, setNewProjName] = useState("");
  const [newProjLang, setNewProjLang] = useState<Language>("python");
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projectFilter, setProjectFilter] = useState("");
  const projectMenuRef = useRef<HTMLDivElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (projectMenuOpen && projectMenuRef.current && target && !projectMenuRef.current.contains(target)) {
        setProjectMenuOpen(false);
      }
      if (profileMenuOpen && profileMenuRef.current && target && !profileMenuRef.current.contains(target)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [projectMenuOpen, profileMenuOpen]);

  // Runner state
  const [runState, setRunState] = useState<"idle" | "compiling" | "running">("idle");
  const [consoleChunks, setConsoleChunks] = useState<ConsoleChunk[]>([]);
  const [exitInfo, setExitInfo] = useState<{ code: number; durationMs: number } | null>(null);
  const [stdinPreset, setStdinPreset] = useState("");
  const wsRef = useRef<WebSocket | null>(null);

  // Toast
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3600);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ isDark, fontSize, leftWidth, rightWidth, bottomHeight, consoleDock, wordWrap })
    );
  }, [isDark, fontSize, leftWidth, rightWidth, bottomHeight, consoleDock, wordWrap]);

  useEffect(() => {
    if (!user && authChecked) {
      localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(projects));
    }
  }, [projects, user, authChecked]);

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
        const errorMessages: Record<string, string> = {
          google_cancelled: "Google sign-in was cancelled.",
          invalid_state: "Google sign-in security check failed (invalid state). Please try again.",
          expired_state: "Google sign-in session expired. Please try again.",
          email_not_verified: "Your Google email address must be verified before linking an account.",
          google_not_configured: "Google OAuth is not configured on this server yet.",
          token_exchange_failed: "Google token exchange failed. Check client credentials and redirect URI.",
          invalid_id_token: "Could not verify Google identity token.",
          account_conflict: "This email is already linked to a different Google account.",
          account_disabled: "This account has been deactivated. Contact an administrator.",
        };
        showToast(errorMessages[authErr] || `Google sign-in failed: ${authErr}`);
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
    if (authedUser.role === "admin") {
      setAdminTab("overview");
      setViewMode("admin");
    } else {
      setViewMode("ide");
    }
    try {
      await loadAuthenticatedWorkspace();
      showToast(`Signed in as ${authedUser.name}`);
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : "Signed in, but could not load your workspace. Refresh to retry."
      );
    }
  };

  const handleLogout = async () => {
    setProfileMenuOpen(false);
    await flushPendingSaves();
    try {
      await api.logout();
    } catch {
      // ignore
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
      if (latest) persistSingleEntry(key, latest);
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
      showToast(`Saved ${activeFileNode.name} locally`);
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
    showToast(`Saved ${activeFileNode.name}`);
  }, [activeProject, activeFileNode, flushPendingSaves, projects, showToast, user]);

  const handleSelectFile = (path: string) => {
    setActiveFilePath(path);
    setOpenTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
    setMobilePane("editor");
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

    if (firstRunnable) handleSelectFile(firstRunnable.path);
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
      if (!node.is_folder) zip.file(node.path, node.content || "");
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
        showToast(`Created '${created.name}'`);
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
    if (user) await api.deleteProject(projId).catch(() => {});
    const remaining = projects.filter((p) => p.id !== projId);
    setProjects(remaining);
    if (activeProjectId === projId) await selectProject(remaining[0].id);
  };

  const appendChunk = useCallback((kind: ConsoleChunk["kind"], text: string) => {
    setConsoleChunks((prev) => [
      ...prev,
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind, text },
    ]);
  }, []);

  const runTarget = useMemo(() => {
    if (!activeProject) return { language: "python" as Language, entryFile: "main.py" };
    if (activeFilePath?.endsWith(".java")) return { language: "java" as Language, entryFile: activeFilePath };
    if (activeFilePath?.endsWith(".py")) return { language: "python" as Language, entryFile: activeFilePath };
    return { language: activeProject.language, entryFile: activeProject.entry_file };
  }, [activeProject, activeFilePath]);

  const handleRun = useCallback(() => {
    if (!activeProject || runState !== "idle") return;
    const guestExecAllowed = providers.allow_guest_execution && !providers.require_auth_for_execution;
    if (!user && !guestExecAllowed) {
      setAuthInitialMode("login");
      setAuthModalOpen(true);
      showToast("Sign in or create an account to execute code securely.");
      return;
    }

    if (window.innerWidth < 768) {
      setMobilePane("console");
    }
    setConsoleCollapsed(false);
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
        if (msg.type === "status") setRunState(msg.state === "compiling" ? "compiling" : "running");
        else if (msg.type === "system") appendChunk("system", msg.data);
        else if (msg.type === "stdout") appendChunk("stdout", msg.data);
        else if (msg.type === "stderr") appendChunk("stderr", msg.data);
        else if (msg.type === "exit") {
          setExitInfo({ code: msg.code ?? 0, durationMs: msg.duration_ms ?? 0 });
          setRunState("idle");
        }
      } catch {
        // ignore
      }
    };

    ws.onerror = () => {
      appendChunk("stderr", "WebSocket connection error.\n");
      setRunState("idle");
    };

    ws.onclose = (ev) => {
      if (ev.code === 1008) appendChunk("stderr", `${ev.reason || "Execution blocked or rate limit reached."}\n`);
      setRunState((cur) => (cur !== "idle" ? "idle" : cur));
    };
  }, [activeProject, appendChunk, providers.allow_guest_execution, providers.require_auth_for_execution, runState, runTarget, showToast, stdinPreset, user]);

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
    monaco.editor.defineTheme("codz-dark", {
      base: "vs-dark",
      inherit: true,
      rules: [],
      colors: {
        "editor.background": "#090c12",
        "editorLineNumber.foreground": "#475569",
        "editorLineNumber.activeForeground": "#a5b4fc",
        "editor.lineHighlightBackground": "#111622",
      },
    });
    if (isDark) monaco.editor.setTheme("codz-dark");
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => handleRun());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => handleManualSave());
  };

  const startResizeLeft = (e: React.MouseEvent) => {
    const startX = e.clientX;
    const startW = leftWidth;
    const onMove = (ev: MouseEvent) => setLeftWidth(Math.max(190, Math.min(420, startW + ev.clientX - startX)));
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
    const onMove = (ev: MouseEvent) => setRightWidth(Math.max(260, Math.min(620, startW - (ev.clientX - startX))));
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startResizeBottom = (e: React.MouseEvent) => {
    const startY = e.clientY;
    const startH = bottomHeight;
    const onMove = (ev: MouseEvent) => setBottomHeight(Math.max(150, Math.min(480, startH - (ev.clientY - startY))));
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

  const lastSavedStr = lastSavedAt
    ? lastSavedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "";

  const filteredDropdownProjects = projects.filter((p) =>
    p.name.toLowerCase().includes(projectFilter.trim().toLowerCase())
  );

  const guestListForPopup = useMemo(() => {
    const list = user ? loadGuestProjects() : projects;
    return list.filter((p) => p.name.toLowerCase().includes(projectFilter.trim().toLowerCase()));
  }, [user, projects, projectFilter]);

  const handleImportSingleGuest = async (target: Project) => {
    if (!user) return;
    setProjectMenuOpen(false);
    try {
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
      setProjects((prev) => [imported, ...prev]);
      setActiveProjectId(imported.id);
      setOpenTabs([imported.entry_file]);
      setActiveFilePath(imported.entry_file);
      showToast(`Imported '${target.name}' to your cloud projects!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Import failed");
    }
  };

  const handleForcedPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setForcePwError(null);
    if (forcePwNext.length < 8) {
      setForcePwError("New password must be at least 8 characters.");
      return;
    }
    if (forcePwNext !== forcePwConfirm) {
      setForcePwError("New passwords do not match.");
      return;
    }
    setForcePwSaving(true);
    try {
      await api.changePassword(forcePwCur, forcePwNext);
      const updated = await api.getMe();
      setUser(updated);
      setForcePwCur("");
      setForcePwNext("");
      setForcePwConfirm("");
      showToast("Password updated successfully.");
    } catch (err) {
      setForcePwError(err instanceof Error ? err.message : "Failed to update password");
    } finally {
      setForcePwSaving(false);
    }
  };

  if (user && user.must_change_password) {
    return (
      <div className="min-h-screen bg-[#07090e] text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-amber-500/30 bg-[#0d111b] p-6 shadow-2xl space-y-4">
          <div className="space-y-1">
            <Badge tone="amber">Password Update Required</Badge>
            <h1 className="text-xl font-bold text-white">Change your password to continue</h1>
            <p className="text-xs text-slate-400">
              An administrator required a password update on next login for @{user.username}.
            </p>
          </div>
          {forcePwError && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {forcePwError}
            </div>
          )}
          <form onSubmit={handleForcedPasswordSubmit} className="space-y-3 text-xs">
            <input
              type="password"
              required
              placeholder="Current password"
              value={forcePwCur}
              onChange={(e) => setForcePwCur(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-white focus:border-indigo-500 focus:outline-none"
            />
            <input
              type="password"
              required
              minLength={8}
              placeholder="New password (min 8 chars)"
              value={forcePwNext}
              onChange={(e) => setForcePwNext(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-white focus:border-indigo-500 focus:outline-none"
            />
            <input
              type="password"
              required
              minLength={8}
              placeholder="Confirm new password"
              value={forcePwConfirm}
              onChange={(e) => setForcePwConfirm(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-white focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex items-center justify-between pt-2">
              <Button type="button" variant="secondary" size="sm" onClick={handleLogout}>
                Logout
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={forcePwSaving}>
                {forcePwSaving ? "Updating..." : "Update Password"}
              </Button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  if (viewMode === "admin" && user && user.role === "admin") {
    return (
      <AdminDashboard
        initialTab={adminTab}
        currentUser={user}
        onBackToIde={() => setViewMode("ide")}
        onOpenSettings={() => {
          setDashboardTab("settings");
          setViewMode("dashboard");
        }}
        onLogout={handleLogout}
      />
    );
  }

  if (viewMode === "dashboard" && user) {
    return (
      <ProfileDashboard
        initialTab={dashboardTab}
        currentUser={user}
        lastOpenedProjectId={activeProjectId}
        isDark={isDark}
        fontSize={fontSize}
        onToggleTheme={() => setIsDark((d) => !d)}
        onChangeFontSize={setFontSize}
        onBackToIde={() => setViewMode("ide")}
        onOpenAdminDashboard={user.role === "admin" ? () => {
          setAdminTab("overview");
          setViewMode("admin");
        } : undefined}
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

  return (
    <div
      className={`flex flex-col h-screen w-screen overflow-hidden ${
        isDark ? "bg-[#07090e] text-slate-100" : "bg-slate-50 text-slate-900"
      }`}
    >
      {/* Compact Premium Top Navigation */}
      <header
        className={`relative z-30 flex items-center justify-between px-3 py-2 border-b shrink-0 gap-2 ${
          isDark
            ? "bg-[#0b0e15]/95 border-white/[0.07] backdrop-blur-md"
            : "bg-white border-slate-200"
        }`}
      >
        {/* Left: Brand, Sidebar Toggle, Workspace Picker, Language Pill */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            title="Toggle File Explorer"
            className={`hidden md:inline-flex p-1.5 rounded-lg transition ${
              isDark ? "text-slate-400 hover:bg-white/[0.07] hover:text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <div className="hidden sm:block">
            <BrandLogo size="sm" isDark={isDark} />
          </div>
          <div className="sm:hidden">
            <BrandLogo size="sm" showWordmark={false} isDark={isDark} />
          </div>

          {/* Workspace Picker */}
          <div ref={projectMenuRef} className="relative min-w-0">
            <button
              type="button"
              onClick={() => setProjectMenuOpen((v) => !v)}
              className={`flex items-center gap-1.5 rounded-xl border px-2 sm:px-2.5 py-1.5 text-xs font-medium transition max-w-[115px] sm:max-w-[200px] ${
                isDark
                  ? "border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-slate-100"
                  : "border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800"
              }`}
            >
              <FolderKanban className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
              <span className="truncate">{activeProject?.name || "Workspace"}</span>
              <ChevronDown className="h-3 w-3 text-slate-400 shrink-0" />
            </button>

            {projectMenuOpen && (
                <div
                  className={`absolute left-0 mt-2 w-80 rounded-2xl border shadow-2xl z-40 p-2.5 animate-scale-in ${
                    isDark ? "bg-[#121723] border-white/10" : "bg-white border-slate-200"
                  }`}
                >
                  <input
                    autoFocus
                    type="text"
                    placeholder="Search projects..."
                    value={projectFilter}
                    onChange={(e) => setProjectFilter(e.target.value)}
                    className={`w-full mb-2 rounded-xl border px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none ${
                      isDark ? "bg-[#07090e] border-white/10 text-white" : "bg-slate-50 border-slate-200"
                    }`}
                  />

                  <div className="max-h-72 overflow-y-auto space-y-2.5 pr-0.5">
                    {user && (
                      <div>
                        <div className="px-2 pb-1 flex items-center justify-between">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                            Cloud Projects
                          </span>
                          <span className="text-[10px] text-slate-500">{filteredDropdownProjects.length}</span>
                        </div>
                        <div className="space-y-0.5">
                          {filteredDropdownProjects.map((p) => (
                            <div
                              key={p.id}
                              onClick={() => selectProject(p.id)}
                              className={`group flex items-center justify-between rounded-xl px-2.5 py-2 text-xs cursor-pointer transition ${
                                p.id === activeProject?.id
                                  ? "bg-indigo-500/20 text-indigo-200 font-medium"
                                  : isDark
                                  ? "hover:bg-white/[0.06] text-slate-300"
                                  : "hover:bg-slate-100 text-slate-700"
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md ${
                                    p.language === "java"
                                      ? "bg-orange-500/15 text-orange-400"
                                      : "bg-cyan-500/15 text-cyan-400"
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
                                  className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-rose-400"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div>
                      <div className="px-2 pb-1 flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                          Guest Workspaces (Local)
                        </span>
                        <span className="text-[10px] text-slate-500">{guestListForPopup.length}</span>
                      </div>
                      <div className="space-y-0.5">
                        {guestListForPopup.map((gp) => (
                          <div
                            key={gp.id}
                            onClick={() => (!user ? selectProject(gp.id) : handleImportSingleGuest(gp))}
                            className={`group flex items-center justify-between rounded-xl px-2.5 py-2 text-xs cursor-pointer transition ${
                              !user && gp.id === activeProject?.id
                                ? "bg-indigo-500/20 text-indigo-200 font-medium"
                                : isDark
                                ? "hover:bg-white/[0.06] text-slate-300"
                                : "hover:bg-slate-100 text-slate-700"
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md ${
                                  gp.language === "java"
                                    ? "bg-orange-500/15 text-orange-400"
                                    : "bg-cyan-500/15 text-cyan-400"
                                }`}
                              >
                                {gp.language === "java" ? "JAVA" : "PY"}
                              </span>
                              <span className="truncate">{gp.name}</span>
                            </div>
                            {user ? (
                              <span className="text-[10px] font-semibold text-indigo-400 group-hover:text-indigo-300 shrink-0">
                                Import →
                              </span>
                            ) : (
                              projects.length > 1 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteProject(gp.id);
                                  }}
                                  className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-rose-400"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="mt-2 pt-2 border-t border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => {
                        setProjectMenuOpen(false);
                        setNewProjModal(true);
                      }}
                      className="w-full flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-indigo-400 hover:bg-indigo-500/15 transition"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      New Project Workspace
                    </button>
                  </div>
                </div>
            )}
          </div>

          {/* Language Segmented Switcher */}
          <div
            className={`hidden sm:flex items-center rounded-xl p-0.5 border ${
              isDark ? "bg-white/[0.03] border-white/10" : "bg-slate-100 border-slate-300"
            }`}
          >
            <button
              type="button"
              onClick={() => handleLanguageSwitch("python")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                activeProject?.language === "python"
                  ? "bg-gradient-to-r from-cyan-600 to-indigo-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-300" />
              Python
            </button>
            <button
              type="button"
              onClick={() => handleLanguageSwitch("java")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                activeProject?.language === "java"
                  ? "bg-gradient-to-r from-amber-600 to-orange-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />
              Java
            </button>
          </div>
        </div>

        {/* Center: Run / Stop + Save Indicator + Storage Badge */}
        <div className="flex items-center gap-2">
          {runState === "idle" ? (
            <Button
              variant="emerald"
              size="sm"
              onClick={handleRun}
              title={`Compile & Run ${runTarget.entryFile} (Ctrl+Enter)`}
              className="px-4"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Run</span>
            </Button>
          ) : (
            <Button variant="danger" size="sm" onClick={handleStop} className="px-4">
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>Stop</span>
            </Button>
          )}

          {saveState === "error" ? (
            <button
              type="button"
              onClick={flushPendingSaves}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 transition"
            >
              <AlertCircle className="h-3.5 w-3.5" />
              <span>Retry</span>
              <RefreshCw className="h-3 w-3" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleManualSave}
              title="Save file (Ctrl+S)"
              className={`hidden md:inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs transition ${
                isDark
                  ? "border-white/10 bg-white/[0.03] hover:bg-white/[0.07] text-slate-300"
                  : "border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
              }`}
            >
              <Save className="h-3.5 w-3.5 text-indigo-400" />
              <span>
                {saveState === "saving"
                  ? "Saving..."
                  : saveState === "unsaved"
                  ? "Unsaved*"
                  : user
                  ? lastSavedStr
                    ? `Saved ${lastSavedStr}`
                    : "Saved"
                  : "Local"}
              </span>
            </button>
          )}

          <div className="hidden xl:flex">
            {user ? (
              <Badge tone="emerald">
                <Cloud className="h-3 w-3" /> Cloud
              </Badge>
            ) : (
              <Badge tone="amber">
                <HardDrive className="h-3 w-3" /> Guest Local
              </Badge>
            )}
          </div>
        </div>

        {/* Right: Font Controls, Theme, Auth / Profile Avatar Dropdown */}
        <div className="flex items-center gap-1.5">
          <div
            className={`hidden lg:flex items-center rounded-xl border text-[11px] ${
              isDark ? "border-white/10 bg-white/[0.03] text-slate-400" : "border-slate-300 bg-white text-slate-600"
            }`}
          >
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.max(11, s - 1))}
              className="px-2 py-1 hover:text-white transition"
              title="Decrease editor font size"
            >
              A-
            </button>
            <span className="h-3 w-px bg-white/10" />
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.min(22, s + 1))}
              className="px-2 py-1 hover:text-white transition"
              title="Increase editor font size"
            >
              A+
            </button>
          </div>

          <button
            type="button"
            onClick={() => setIsDark((d) => !d)}
            title="Toggle Dark/Light Theme"
            className={`p-1.5 rounded-xl border transition ${
              isDark
                ? "border-white/10 bg-white/[0.03] text-slate-300 hover:text-white hover:bg-white/[0.08]"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
            }`}
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {user ? (
            <div ref={profileMenuRef} className="relative flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleSaveGuestToCloud}
                title="Import local guest workspaces into your cloud account"
                className="hidden lg:inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] px-2.5 py-1.5 text-xs text-slate-300 transition"
              >
                <CloudUpload className="h-3.5 w-3.5 text-indigo-400" />
                <span className="hidden xl:inline">Import Guest</span>
              </button>

              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                className={`flex items-center gap-2 rounded-xl border px-2 py-1 text-xs transition ${
                  user.role === "admin"
                    ? isDark
                      ? "border-amber-500/35 bg-amber-500/[0.07] hover:bg-amber-500/[0.14] text-slate-100"
                      : "border-amber-400 bg-amber-50 hover:bg-amber-100 text-slate-900"
                    : isDark
                    ? "border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-slate-100"
                    : "border-slate-300 bg-white hover:bg-slate-100 text-slate-800"
                }`}
              >
                <Avatar name={user.name} src={user.avatar_url} size="xs" />
                <span className="hidden sm:inline max-w-[105px] truncate font-medium">
                  {user.name}
                </span>
                <span className="hidden sm:inline text-slate-500">|</span>
                <span
                  className={`hidden sm:inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${
                    user.role === "admin"
                      ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                      : "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                  }`}
                >
                  {user.role === "admin" ? "ADMIN" : "USER"}
                </span>
                <ChevronDown className="h-3 w-3 text-slate-400" />
              </button>

              {profileMenuOpen && (
                  <div
                    className={`absolute right-0 top-full mt-2 w-64 rounded-2xl border shadow-2xl z-50 p-2 text-xs animate-scale-in ${
                      isDark ? "bg-[#121723] border-white/10 text-slate-200" : "bg-white border-slate-200 text-slate-800"
                    }`}
                  >
                  <div className="flex items-center gap-2.5 px-2.5 py-2 border-b border-white/[0.08] mb-1.5">
                    <Avatar name={user.name} src={user.avatar_url} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-semibold text-white truncate">{user.name}</span>
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[9px] font-bold tracking-wider shrink-0 ${
                            user.role === "admin"
                              ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                              : "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                          }`}
                        >
                          {user.role === "admin" ? "ADMIN" : "USER"}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">@{user.username}</div>
                      {user.email && (
                        <div className="text-[10px] text-slate-500 truncate">{user.email}</div>
                      )}
                    </div>
                  </div>
                  {user.role === "admin" ? (
                    <>
                      {[
                        { label: "Admin Dashboard", tab: "overview" as AdminTab, icon: <Shield className="h-3.5 w-3.5 text-amber-400" /> },
                        { label: "User Management", tab: "users" as AdminTab, icon: <Users className="h-3.5 w-3.5 text-indigo-400" /> },
                        { label: "Project Overview", tab: "projects" as AdminTab, icon: <FolderKanban className="h-3.5 w-3.5 text-emerald-400" /> },
                        { label: "Login & Activity Logs", tab: "logs" as AdminTab, icon: <Activity className="h-3.5 w-3.5 text-cyan-400" /> },
                        { label: "Platform Analytics", tab: "analytics" as AdminTab, icon: <BarChart3 className="h-3.5 w-3.5 text-violet-400" /> },
                      ].map((item) => (
                        <button
                          key={item.label}
                          type="button"
                          onClick={() => {
                            setProfileMenuOpen(false);
                            setAdminTab(item.tab);
                            setViewMode("admin");
                          }}
                          className="w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-amber-500/15 transition"
                        >
                          {item.icon}
                          <span>{item.label}</span>
                        </button>
                      ))}
                      <div className="my-1 border-t border-white/[0.06]" />
                      <button
                        type="button"
                        onClick={() => openDashboardTab("settings")}
                        className="w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-indigo-500/15 transition"
                      >
                        <Settings className="h-3.5 w-3.5 text-slate-400" />
                        <span>Account Settings</span>
                      </button>
                    </>
                  ) : (
                    [
                      { label: "My Dashboard", tab: "overview" as DashboardTab, icon: <LayoutDashboard className="h-3.5 w-3.5 text-indigo-400" /> },
                      { label: "My Projects", tab: "projects" as DashboardTab, icon: <FolderKanban className="h-3.5 w-3.5 text-emerald-400" /> },
                      { label: "Files & Folders", tab: "files" as DashboardTab, icon: <Files className="h-3.5 w-3.5 text-sky-400" /> },
                      { label: "Coding Activity", tab: "activity" as DashboardTab, icon: <Activity className="h-3.5 w-3.5 text-amber-400" /> },
                      { label: "Account Settings", tab: "settings" as DashboardTab, icon: <Settings className="h-3.5 w-3.5 text-cyan-400" /> },
                      { label: "Security & Sessions", tab: "security" as DashboardTab, icon: <Shield className="h-3.5 w-3.5 text-violet-400" /> },
                    ].map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => openDashboardTab(item.tab)}
                        className="w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-indigo-500/15 transition"
                      >
                        {item.icon}
                        <span>{item.label}</span>
                      </button>
                    ))
                  )}
                  <div className="my-1.5 border-t border-white/[0.08]" />
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-rose-500/15 text-rose-400 transition"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Logout</span>
                  </button>
                  </div>
              )}
            </div>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setAuthInitialMode("login");
                setAuthModalOpen(true);
              }}
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Sign In</span>
            </Button>
          )}
        </div>
      </header>

      {/* Mobile / Tablet Pane Switcher */}
      <div
        className={`flex md:hidden items-center justify-around border-b px-2 py-1.5 text-xs ${
          isDark ? "bg-[#0b0e15] border-white/[0.07]" : "bg-slate-100 border-slate-200"
        }`}
      >
        {(
          [
            { id: "files", label: "Files", icon: <FolderKanban className="h-3.5 w-3.5" /> },
            { id: "editor", label: "Editor", icon: <UserIcon className="h-3.5 w-3.5 hidden" /> },
            { id: "console", label: "Console", icon: <Terminal className="h-3.5 w-3.5" /> },
          ] as const
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMobilePane(m.id)}
            className={`flex-1 flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition ${
              mobilePane === m.id
                ? "bg-indigo-600 text-white"
                : "text-slate-400 hover:text-white"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* Main 3-Pane IDE Body */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Explorer */}
        {!sidebarCollapsed && (
          <div
            style={{ "--left-w": `${leftWidth}px` } as React.CSSProperties}
            className={`${
              mobilePane === "files" ? "flex w-full" : "hidden"
            } md:flex md:w-[var(--left-w)] md:shrink-0 h-full`}
          >
            <div className="w-full h-full">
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
          </div>
        )}

        {!sidebarCollapsed && (
          <div
            onMouseDown={startResizeLeft}
            className="hidden md:block w-1 cursor-col-resize bg-transparent hover:bg-indigo-500/60 transition shrink-0"
          />
        )}

        {/* Center Monaco Editor (+ Bottom Console when docked bottom) */}
        <div
          className={`${
            mobilePane === "editor" ? "flex" : "hidden"
          } md:flex flex-1 flex-col min-w-0 h-full`}
        >
          {/* File Tabs */}
          <div
            className={`flex items-center overflow-x-auto border-b shrink-0 ${
              isDark ? "bg-[#0b0e15] border-white/[0.07]" : "bg-slate-100 border-slate-200"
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
                  className={`group flex items-center gap-2 px-3.5 py-2 text-xs border-r cursor-pointer shrink-0 transition ${
                    active
                      ? isDark
                        ? "bg-[#090c12] text-white border-t-2 border-t-indigo-500 border-r-white/[0.07]"
                        : "bg-white text-slate-900 border-t-2 border-t-indigo-500 border-r-slate-200"
                      : isDark
                      ? "text-slate-400 hover:bg-white/[0.04] border-r-white/[0.07]"
                      : "text-slate-600 hover:bg-slate-200/60 border-r-slate-200"
                  }`}
                >
                  <span>{name}</span>
                  {dirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
                  <button
                    type="button"
                    onClick={(e) => handleCloseTab(tabPath, e)}
                    className="opacity-50 group-hover:opacity-100 hover:text-rose-400 rounded"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
            <div className="ml-auto px-3 text-[11px] text-slate-500 shrink-0 hidden sm:flex items-center gap-2">
              <button
                type="button"
                onClick={() => setWordWrap((w) => !w)}
                title={wordWrap ? "Disable word wrap" : "Enable word wrap"}
                className={`p-1 rounded-md transition ${
                  wordWrap
                    ? "bg-indigo-500/20 text-indigo-300"
                    : "text-slate-400 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <WrapText className="h-3.5 w-3.5" />
              </button>
              {consoleCollapsed && (
                <button
                  type="button"
                  onClick={() => setConsoleCollapsed(false)}
                  className="hidden md:inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] px-2 py-0.5 text-[10px] font-medium text-slate-200"
                >
                  <Terminal className="h-3 w-3 text-emerald-400" />
                  Show Console
                </button>
              )}
              <span className="hidden lg:inline">Run target:</span>
              <span className="rounded-md bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-emerald-400 font-mono text-[10px]">
                {runTarget.entryFile}
              </span>
            </div>
          </div>

          {/* Monaco Code Area */}
          <div className="flex-1 min-h-0">
            {activeFileNode ? (
              <Editor
                height="100%"
                path={activeFileNode.path}
                language={getMonacoLanguage(activeFileNode.path)}
                value={activeFileNode.content}
                theme={isDark ? "codz-dark" : "light"}
                onChange={handleEditorChange}
                onMount={handleEditorMount}
                options={{
                  fontSize,
                  fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                  minimap: { enabled: false },
                  automaticLayout: true,
                  tabSize: 4,
                  wordWrap: wordWrap ? "on" : "off",
                  quickSuggestions: { other: true, comments: false, strings: true },
                  suggestOnTriggerCharacters: true,
                  parameterHints: { enabled: true },
                  scrollBeyondLastLine: false,
                  padding: { top: 14 },
                  smoothScrolling: true,
                  cursorBlinking: "smooth",
                  renderLineHighlight: "all",
                }}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center text-sm text-slate-500 space-y-2">
                <p>Select or create a file in the Explorer to start coding.</p>
              </div>
            )}
          </div>

          {/* Bottom-Docked Console (Desktop) */}
          {consoleDock === "bottom" && !consoleCollapsed && (
            <>
              <div
                onMouseDown={startResizeBottom}
                className="hidden md:block h-1 cursor-row-resize bg-transparent hover:bg-indigo-500/60 transition shrink-0"
              />
              <div style={{ height: bottomHeight }} className="hidden md:flex shrink-0 w-full">
                <div className="w-full h-full">
                  <ConsolePanel
                    chunks={consoleChunks}
                    runState={runState}
                    exitInfo={exitInfo}
                    stdinPreset={stdinPreset}
                    notes={activeProject?.notes || ""}
                    dock="bottom"
                    onToggleDock={() => setConsoleDock("right")}
                    onCollapse={() => setConsoleCollapsed(true)}
                    onStop={handleStop}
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
            </>
          )}
        </div>

        {/* Right Console / Stdin / Notes */}
        {(consoleDock === "right" && !consoleCollapsed) && (
          <div
            onMouseDown={startResizeRight}
            className="hidden md:block w-1 cursor-col-resize bg-transparent hover:bg-indigo-500/60 transition shrink-0"
          />
        )}

        {(!consoleCollapsed || mobilePane === "console") && (
          <div
            style={{ "--right-w": `${rightWidth}px` } as React.CSSProperties}
            className={`${
              mobilePane === "console"
                ? "flex w-full"
                : consoleDock === "right" && !consoleCollapsed
                ? "hidden md:flex md:w-[var(--right-w)] md:shrink-0"
                : "hidden"
            } h-full`}
          >
            <div className="w-full h-full">
              <ConsolePanel
                chunks={consoleChunks}
                runState={runState}
                exitInfo={exitInfo}
                stdinPreset={stdinPreset}
                notes={activeProject?.notes || ""}
                dock="right"
                onToggleDock={() => setConsoleDock("bottom")}
                onCollapse={() => setConsoleCollapsed(true)}
                onStop={handleStop}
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
        )}
      </div>

      {/* Auth Experience */}
      <AuthModal
        isOpen={authModalOpen}
        initialMode={authInitialMode}
        initialResetToken={authResetToken}
        providers={providers}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={handleAuthSuccess}
      />

      {/* New Project Modal */}
      <ModalShell isOpen={newProjModal} onClose={() => setNewProjModal(false)} title="Create New Workspace">
        <form onSubmit={handleCreateProject} className="space-y-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Workspace Name</label>
            <input
              autoFocus
              type="text"
              placeholder="e.g. DSA Practice"
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Language</label>
            <div className="grid grid-cols-2 gap-2">
              {(["python", "java"] as Language[]).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setNewProjLang(lang)}
                  className={`rounded-xl border py-2.5 text-xs font-semibold transition ${
                    newProjLang === lang
                      ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                      : "border-white/10 text-slate-400 hover:text-white"
                  }`}
                >
                  {lang === "python" ? "Python 3" : "Java 21"}
                </button>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => setNewProjModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create Workspace
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-[#121723]/95 border border-indigo-500/30 px-4 py-2 text-xs text-slate-100 shadow-2xl backdrop-blur-md animate-slide-up">
          {toast}
        </div>
      )}
    </div>
  );
}
