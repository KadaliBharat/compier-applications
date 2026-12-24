import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OnMount } from "@monaco-editor/react";
import { api } from "./api";
import { WorkspaceHeader } from "./components/WorkspaceHeader";
import { WorkspaceBody } from "./components/WorkspaceBody";
import { WorkspaceDialogs, type ToastAction } from "./components/WorkspaceDialogs";
import { rememberProjectLanguage } from "./languageRegistry";
import { AdminDashboard, AdminTab } from "./components/AdminDashboard";
import type { AuthMode } from "./components/AuthModal";
import { MyProjectsPage } from "./components/MyProjectsPage";
import { DashboardTab, ProfileDashboard } from "./components/ProfileDashboard";
import { Badge, Button } from "./components/ui/Primitives";
import { useCloudWorkspace } from "./useCloudWorkspace";
import { useCodeRunner } from "./useCodeRunner";
import { isNoteTabPath, useProjectNotes } from "./useProjectNotes";
import { useWorkspaceFiles } from "./useWorkspaceFiles";
import type { PendingSaveEntry } from "./useWorkspaceFiles";
import { GUEST_STORAGE_KEY, LAST_PROJECT_KEY, PREFS_KEY, loadGuestProjects, loadPrefs, type DarkThemeVariant } from "./workspaceStorage";
import { loadTabsState, saveTabsState } from "./utils/editorViewState";
import { AuthProviders, Language, Project, User } from "./types";

export default function App() {
  const initialPrefs = useMemo(() => loadPrefs(), []);
  const [isDark, setIsDark] = useState(initialPrefs.isDark);
  const [darkTheme, setDarkTheme] = useState<DarkThemeVariant>(initialPrefs.darkTheme);
  const handleSelectTheme = useCallback((mode: "cloud-dark" | "codz-dark" | "light") => {
    if (mode === "light") {
      setIsDark(false);
    } else {
      setDarkTheme(mode);
      setIsDark(true);
    }
  }, []);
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
  const [viewMode, setViewMode] = useState<"ide" | "projects" | "dashboard" | "admin">("ide");
  const [dashboardTab, setDashboardTab] = useState<DashboardTab>("overview");
  const [adminTab, setAdminTab] = useState<AdminTab>("overview");
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const [projects, setProjects] = useState<Project[]>(() => loadGuestProjects());
  const [activeProjectId, setActiveProjectId] = useState<string>(() => loadGuestProjects()[0]!.id);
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
  const projectMenuRef = useRef<HTMLDivElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      const target = e.target instanceof Node ? e.target : null;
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

  // Toast (with optional Undo action for file/folder moves)
  const [toast, setToast] = useState<string | null>(null);
  const [toastAction, setToastAction] = useState<ToastAction | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [runtimeAvailability, setRuntimeAvailability] = useState<{
    python_available?: boolean;
    java_available?: boolean;
  }>({});

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast(null);
    setToastAction(null);
  }, []);

  const showToast = useCallback((msg: string, action?: ToastAction) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast(msg);
    setToastAction(action || null);
    toastTimerRef.current = window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
      setToastAction(null);
    }, action ? 6500 : 3600);
  }, []);

  useEffect(() => {
    api.runtimeInfo()
      .then((info) => {
        setRuntimeAvailability({
          python_available: info.python_available,
          java_available: info.java_available,
        });
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    document.documentElement.classList.toggle("theme-cloud-dark", isDark && darkTheme === "cloud-dark");
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ isDark, darkTheme, fontSize, leftWidth, rightWidth, bottomHeight, consoleDock, wordWrap })
    );
  }, [isDark, darkTheme, fontSize, leftWidth, rightWidth, bottomHeight, consoleDock, wordWrap]);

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

  useEffect(() => {
    if (activeProject?.id && activeProject.language) {
      rememberProjectLanguage(activeProject.id, activeProject.language);
    }
  }, [activeProject?.id, activeProject?.language]);

  const activeFileNode = useMemo(
    () => (activeProject?.nodes || []).find((n) => !n.is_folder && n.path === activeFilePath) || null,
    [activeProject, activeFilePath]
  );

  const {
    notes,
    filteredNotes,
    activeNote,
    noteLoading,
    noteLoadStatus,
    noteLoadError,
    retryLoadNote,
    noteSearch,
    noteSaveState,
    setNoteSearch,
    registerSaveTrigger,
    handleDirtyChange,
    flushPendingNoteSaves,
    handleSelectNote,
    handleCreateNote,
    handleSaveNoteDocx,
    handleImportDocxNote,
    handleDownloadNoteDocx,
    handleMigrateLegacyNote,
    handleDownloadNoteBackup,
    handleRenameNote,
    handleDuplicateNote,
    handleDeleteNote,
    handleConvertDocxToNote,
    resolveNoteTitle,
  } = useProjectNotes({
    activeProject,
    activeFilePath,
    user,
    setActiveFilePath,
    setOpenTabs,
    setMobilePane,
    showToast,
  });

  useEffect(() => {
    if (!activeProject || !activeProject.nodes) return;
    const files = activeProject.nodes.filter((n) => !n.is_folder);
    const validTabs = openTabs.filter((t) => isNoteTabPath(t) || files.some((f) => f.path === t));
    if (validTabs.length !== openTabs.length) {
      setOpenTabs(validTabs);
    }
    const activeValid =
      activeFilePath && (isNoteTabPath(activeFilePath) || files.some((f) => f.path === activeFilePath));
    if (!activeValid) {
      const preferred =
        files.find((f) => f.path === activeProject.entry_file)?.path || files[0]?.path || null;
      setActiveFilePath(preferred);
      if (preferred) {
        setOpenTabs((prev) => (prev.includes(preferred) ? prev : [preferred]));
      }
    }
  }, [activeProject, activeFilePath, openTabs]);

  const {
    flushPendingSaves, handleEditorChange, handleManualSave, handleSelectFile, handleCloseTab,
    handleCreateNode, handleBulkUpload, handleRenameNode, handleMoveNode, handleDeleteNode, handleSetEntryFile,
    handleNotesChange, handleDownloadNode, handleDownloadZip,
  } = useWorkspaceFiles({
    activeProject, activeFileNode, activeFilePath, openTabs, projects, user,
    pendingSavesRef, fileTimersRef, notesTimerRef, setProjects, setDirtyPaths,
    setSaveState, setLastSavedAt, setActiveFilePath, setOpenTabs, setMobilePane, showToast,
  });

  // Restore saved guest open tabs & active file on first load (and persist tab state per user & project)
  const guestTabsRestoredRef = useRef(false);
  useEffect(() => {
    if (guestTabsRestoredRef.current || user || !activeProject?.id) return;
    guestTabsRestoredRef.current = true;
    const saved = loadTabsState(undefined, activeProject.id);
    if (!saved) return;
    const files = (activeProject.nodes || []).filter((n) => !n.is_folder);
    const valid = saved.openTabs.filter((t) => isNoteTabPath(t) || files.some((f) => f.path === t));
    if (valid.length > 0) setOpenTabs(valid);
    const activeValid =
      saved.activeFilePath && (isNoteTabPath(saved.activeFilePath) || files.some((f) => f.path === saved.activeFilePath))
        ? saved.activeFilePath
        : null;
    if (activeValid) setActiveFilePath(activeValid);
  }, [activeProject, user]);

  useEffect(() => {
    if (!activeProject?.id || !authChecked) return;
    if (openTabs.length === 0 && !activeFilePath) return;
    saveTabsState(user?.id, activeProject.id, { openTabs, activeFilePath });
  }, [activeProject?.id, authChecked, user?.id, openTabs, activeFilePath]);

  const workspaceMode: "code" | "notes" = isNoteTabPath(activeFilePath) ? "notes" : "code";
  const lastCodeFilePathRef = useRef<string | null>(null);
  const lastNoteTabPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeFilePath) return;
    if (isNoteTabPath(activeFilePath)) {
      lastNoteTabPathRef.current = activeFilePath;
      if (mobilePane === "console") {
        setMobilePane("editor");
      }
    } else {
      lastCodeFilePathRef.current = activeFilePath;
    }
  }, [activeFilePath, mobilePane]);

  // Internal hash-based history sync so Browser Back stays inside Codz (never exits to Google/New Tab)
  // and direct refreshes on #projects, #dashboard, #admin, or #notes/<id> restore cleanly.
  const applyingPopStateRef = useRef(false);
  const initialHashAppliedRef = useRef(false);

  useEffect(() => {
    if (initialHashAppliedRef.current) return;
    initialHashAppliedRef.current = true;
    const rawHash = window.location.hash.replace(/^#\/?/, "");
    if (!rawHash) return;
    if (rawHash === "projects") {
      setViewMode("projects");
    } else if (rawHash.startsWith("dashboard")) {
      const sub = rawHash.split("/")[1];
      if (sub === "overview" || sub === "projects" || sub === "files" || sub === "activity" || sub === "settings" || sub === "security") {
        setDashboardTab(sub);
      }
      setViewMode("dashboard");
    } else if (rawHash.startsWith("admin")) {
      const sub = rawHash.split("/")[1];
      if (sub === "overview" || sub === "users" || sub === "projects" || sub === "logs" || sub === "analytics") {
        setAdminTab(sub);
      }
      setViewMode("admin");
    } else if (rawHash.startsWith("notes/")) {
      const nid = decodeURIComponent(rawHash.slice(6));
      if (nid) {
        const tab = `note:${nid}`;
        setOpenTabs((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
        setActiveFilePath(tab);
      }
    }
  }, []);

  useEffect(() => {
    const nextHash =
      viewMode === "projects"
        ? "#projects"
        : viewMode === "dashboard"
        ? `#dashboard/${dashboardTab}`
        : viewMode === "admin"
        ? `#admin/${adminTab}`
        : isNoteTabPath(activeFilePath) && activeFilePath
        ? `#notes/${encodeURIComponent(activeFilePath.slice(5))}`
        : "#code";

    if (applyingPopStateRef.current) {
      applyingPopStateRef.current = false;
      return;
    }
    if (window.location.hash !== nextHash) {
      if (!window.location.hash && nextHash === "#code") {
        window.history.replaceState({ codz: true }, "", nextHash);
      } else {
        window.history.pushState({ codz: true }, "", nextHash);
      }
    }
  }, [viewMode, dashboardTab, adminTab, activeFilePath]);

  useEffect(() => {
    const onPopState = () => {
      const rawHash = window.location.hash.replace(/^#\/?/, "");
      applyingPopStateRef.current = true;
      if (rawHash === "projects") {
        setViewMode("projects");
      } else if (rawHash.startsWith("dashboard")) {
        const sub = rawHash.split("/")[1];
        if (sub === "overview" || sub === "projects" || sub === "files" || sub === "activity" || sub === "settings" || sub === "security") {
          setDashboardTab(sub);
        }
        setViewMode("dashboard");
      } else if (rawHash.startsWith("admin")) {
        const sub = rawHash.split("/")[1];
        if (sub === "overview" || sub === "users" || sub === "projects" || sub === "logs" || sub === "analytics") {
          setAdminTab(sub);
        }
        setViewMode("admin");
      } else if (rawHash.startsWith("notes/")) {
        const nid = decodeURIComponent(rawHash.slice(6));
        setViewMode("ide");
        if (nid) {
          const tab = `note:${nid}`;
          setOpenTabs((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
          setActiveFilePath(tab);
        }
      } else {
        // #code or empty -> stay safely inside Codz Code workspace
        setViewMode("ide");
        if (isNoteTabPath(activeFilePath)) {
          const files = (activeProject?.nodes || []).filter((n) => !n.is_folder);
          const target =
            (lastCodeFilePathRef.current && files.some((f) => f.path === lastCodeFilePathRef.current)
              ? lastCodeFilePathRef.current
              : null) ||
            openTabs.find((t) => !isNoteTabPath(t) && files.some((f) => f.path === t)) ||
            files.find((f) => f.path === activeProject?.entry_file)?.path ||
            files[0]?.path ||
            null;
          if (target) setActiveFilePath(target);
        }
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [activeFilePath, activeProject, openTabs]);

  const handleSwitchToCodeMode = useCallback(() => {
    void flushPendingNoteSaves();
    const files = (activeProject?.nodes || []).filter((n) => !n.is_folder);
    const savedLast = lastCodeFilePathRef.current;
    const target =
      (savedLast && files.some((f) => f.path === savedLast) ? savedLast : null) ||
      openTabs.find((t) => !isNoteTabPath(t) && files.some((f) => f.path === t)) ||
      files.find((f) => f.path === activeProject?.entry_file)?.path ||
      files[0]?.path ||
      null;
    if (target) {
      handleSelectFile(target);
    }
  }, [activeProject, flushPendingNoteSaves, handleSelectFile, openTabs]);

  const handleSwitchToNotesMode = useCallback(() => {
    const savedNote = lastNoteTabPathRef.current;
    const savedNoteId = savedNote ? savedNote.replace(/^note:/, "") : null;
    if (savedNoteId && notes.some((n) => n.id === savedNoteId)) {
      handleSelectNote(savedNoteId);
      return;
    }
    const openNoteTab = openTabs.find((t) => isNoteTabPath(t));
    if (openNoteTab) {
      handleSelectNote(openNoteTab.replace(/^note:/, ""));
      return;
    }
    if (notes.length > 0) {
      handleSelectNote(notes[0]!.id);
      return;
    }
    void handleCreateNote();
  }, [notes, handleCreateNote, handleSelectNote, openTabs]);

  const {
    selectProject, handleLanguageSwitch, handleAuthSuccess, handleLogout, handleSaveGuestToCloud,
    createProjectAction, handleCreateProject, handleDeleteProject, handleDuplicateProject,
    handleMoveProject, refreshCloudProjects, handleImportSingleGuest,
  } = useCloudWorkspace({
    user, projects, activeProject, activeProjectId, newProjName, newProjLang, pendingSavesRef,
    flushPendingSaves, showToast, setUser, setProviders, setAuthChecked, setAuthModalOpen,
    setAuthInitialMode, setAuthResetToken, setViewMode, setAdminTab, setProfileMenuOpen,
    setProjectMenuOpen, setProjects, setActiveProjectId, setOpenTabs, setActiveFilePath,
    setDirtyPaths, setSaveState, setLastSavedAt, setNewProjModal, setNewProjName,
  });

  const runTarget = useMemo<{ language: Language; entryFile: string }>(() => {
    if (!activeProject) return { language: "python", entryFile: "main.py" };
    if (activeFilePath?.endsWith(".java")) return { language: "java", entryFile: activeFilePath };
    if (activeFilePath?.endsWith(".py")) return { language: "python", entryFile: activeFilePath };
    const safeEntry =
      activeProject.entry_file && !activeProject.entry_file.toLowerCase().endsWith(".docx")
        ? activeProject.entry_file
        : activeProject.language === "java"
        ? "src/Main.java"
        : "main.py";
    return { language: activeProject.language, entryFile: safeEntry };
  }, [activeProject, activeFilePath]);

  const handleRequireAuth = useCallback(() => {
    setAuthInitialMode("login");
    setAuthModalOpen(true);
  }, []);

  const handleRunStart = useCallback(() => {
    if (window.innerWidth < 768) setMobilePane("console");
    setConsoleCollapsed(false);
  }, []);

  const {
    runState, consoleChunks, exitInfo, stdinPreset, setStdinPreset, handleRun, handleStop,
    handleSendInteractiveInput, handleSendEof, clearConsole,
  } = useCodeRunner({
    activeProject, runTarget, providers, user, showToast,
    onRequireAuth: handleRequireAuth, onRunStart: handleRunStart,
  });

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
    monaco.editor.defineTheme("codz-cloud-dark", {
      base: "vs-dark",
      inherit: true,
      rules: [],
      colors: {
        "editor.background": "#0F1115",
        "editor.foreground": "#F5F6F7",
        "editorLineNumber.foreground": "#68727E",
        "editorLineNumber.activeForeground": "#FF9900",
        "editor.lineHighlightBackground": "#16191F",
        "editorCursor.foreground": "#FF9900",
        "editor.selectionBackground": "#FF990033",
        "editorIndentGuide.background": "#222831",
        "editorIndentGuide.activeBackground": "#343B44",
      },
    });
    if (isDark) monaco.editor.setTheme(darkTheme === "cloud-dark" ? "codz-cloud-dark" : "codz-dark");
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => handleRun());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => { void handleManualSave(); });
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
      <div className="min-h-screen bg-editor text-foreground flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-warning/30 bg-popover p-6 shadow-2xl space-y-4">
          <div className="space-y-1">
            <Badge tone="amber">Password Update Required</Badge>
            <h1 className="text-xl font-bold text-foreground">Change your password to continue</h1>
            <p className="text-xs text-muted-foreground">
              An administrator required a password update on next login for @{user.username}.
            </p>
          </div>
          {forcePwError && (
            <div className="rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive">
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
              className="w-full rounded-xl border border-border/10 bg-card/[0.03] px-3.5 py-2.5 text-foreground focus:border-primary focus:outline-none"
            />
            <input
              type="password"
              required
              minLength={8}
              placeholder="New password (min 8 chars)"
              value={forcePwNext}
              onChange={(e) => setForcePwNext(e.target.value)}
              className="w-full rounded-xl border border-border/10 bg-card/[0.03] px-3.5 py-2.5 text-foreground focus:border-primary focus:outline-none"
            />
            <input
              type="password"
              required
              minLength={8}
              placeholder="Confirm new password"
              value={forcePwConfirm}
              onChange={(e) => setForcePwConfirm(e.target.value)}
              className="w-full rounded-xl border border-border/10 bg-card/[0.03] px-3.5 py-2.5 text-foreground focus:border-primary focus:outline-none"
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

  if (viewMode === "projects") {
    return (
      <MyProjectsPage
        user={user}
        projects={projects}
        guestProjects={guestListForPopup}
        activeProjectId={activeProjectId}
        isDark={isDark}
        onToggleTheme={() => setIsDark((d) => !d)}
        onBackToIde={() => setViewMode("ide")}
        onOpenProject={async (projId) => {
          setViewMode("ide");
          await selectProject(projId);
        }}
        onCreateProject={async (name, language, folderId) => {
          await createProjectAction(name, language, folderId);
          setViewMode("ide");
        }}
        onRenameProject={async (projId, newName) => {
          if (user) {
            await api.updateProject(projId, { name: newName });
          }
          setProjects((prev) => prev.map((p) => (p.id === projId ? { ...p, name: newName } : p)));
        }}
        onDuplicateProject={handleDuplicateProject}
        onMoveProject={handleMoveProject}
        onTrashProject={handleDeleteProject}
        onImportGuestProject={handleImportSingleGuest}
        onProjectsChanged={refreshCloudProjects}
        showToast={showToast}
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
        darkTheme={darkTheme}
        fontSize={fontSize}
        onSelectTheme={handleSelectTheme}
        onToggleTheme={() => setIsDark((d) => !d)}
        onChangeFontSize={setFontSize}
        onBackToIde={() => setViewMode("ide")}
        {...(user.role === "admin" ? {
          onOpenAdminDashboard: () => {
            setAdminTab("overview");
            setViewMode("admin");
          },
        } : {})}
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
          setActiveProjectId(guest[0]!.id);
          showToast("Account deleted.");
        }}
      />
    );
  }

  return (
    <div
      className={`flex flex-col h-screen w-screen overflow-hidden ${
        isDark ? "bg-editor text-foreground" : "bg-muted text-foreground"
      }`}
    >
      <WorkspaceHeader
        isDark={isDark} darkTheme={darkTheme} user={user} activeProject={activeProject} projects={projects}
        filteredDropdownProjects={filteredDropdownProjects} guestListForPopup={guestListForPopup}
        projectFilter={projectFilter} projectMenuOpen={projectMenuOpen} profileMenuOpen={profileMenuOpen}
        projectMenuRef={projectMenuRef} profileMenuRef={profileMenuRef} runState={runState}
        runTarget={runTarget} saveState={saveState} lastSavedStr={lastSavedStr}
        workspaceMode={workspaceMode} noteSaveState={noteSaveState} mobilePane={mobilePane}
        fontSize={fontSize} runtimeAvailability={runtimeAvailability}
        setSidebarCollapsed={setSidebarCollapsed} setProjectMenuOpen={setProjectMenuOpen}
        setProjectFilter={setProjectFilter} setNewProjModal={setNewProjModal} setFontSize={setFontSize}
        setIsDark={setIsDark} onSelectTheme={handleSelectTheme} setProfileMenuOpen={setProfileMenuOpen} setAdminTab={setAdminTab}
        setViewMode={setViewMode} setAuthInitialMode={setAuthInitialMode} setAuthModalOpen={setAuthModalOpen}
        setMobilePane={setMobilePane} selectProject={selectProject} handleDeleteProject={handleDeleteProject}
        handleImportSingleGuest={handleImportSingleGuest} handleLanguageSwitch={handleLanguageSwitch}
        handleRun={handleRun} handleStop={handleStop} flushPendingSaves={flushPendingSaves}
        handleManualSave={handleManualSave} handleFlushNotes={flushPendingNoteSaves}
        onSwitchToCodeMode={handleSwitchToCodeMode} onSwitchToNotesMode={handleSwitchToNotesMode}
        handleSaveGuestToCloud={handleSaveGuestToCloud}
        onOpenMyProjects={() => {
          setProjectMenuOpen(false);
          setProfileMenuOpen(false);
          setViewMode("projects");
        }}
        openDashboardTab={openDashboardTab} handleLogout={handleLogout}
      />

      <WorkspaceBody
        userId={user?.id}
        activeProject={activeProject} activeFileNode={activeFileNode} activeFilePath={activeFilePath}
        openTabs={openTabs} dirtyPaths={dirtyPaths} isDark={isDark} darkTheme={darkTheme} leftWidth={leftWidth}
        rightWidth={rightWidth} bottomHeight={bottomHeight} consoleDock={consoleDock}
        consoleCollapsed={consoleCollapsed} wordWrap={wordWrap} mobilePane={mobilePane}
        sidebarCollapsed={sidebarCollapsed} saveState={saveState} isAuthenticated={Boolean(user)}
        authorName={user?.name || "Guest"}
        notes={filteredNotes} activeNote={activeNote} noteLoading={noteLoading}
        noteLoadStatus={noteLoadStatus} noteLoadError={noteLoadError} onRetryLoadNote={retryLoadNote}
        noteSearch={noteSearch}
        noteSaveState={noteSaveState} setNoteSearch={setNoteSearch} resolveNoteTitle={resolveNoteTitle}
        handleSelectNote={handleSelectNote} handleCreateNote={handleCreateNote}
        handleSaveNoteDocx={handleSaveNoteDocx} handleNoteDirtyChange={handleDirtyChange}
        registerNoteSaveTrigger={registerSaveTrigger} handleImportDocxNote={handleImportDocxNote}
        handleDownloadNoteDocx={handleDownloadNoteDocx} handleMigrateLegacyNote={handleMigrateLegacyNote}
        handleDownloadNoteBackup={handleDownloadNoteBackup}
        handleRenameNote={handleRenameNote} handleDuplicateNote={handleDuplicateNote} handleDeleteNote={handleDeleteNote}
        handleFlushNotes={flushPendingNoteSaves} handleConvertDocxToNote={handleConvertDocxToNote}
        onNoteError={(msg) => showToast(msg)}
        onSwitchToCodeMode={handleSwitchToCodeMode}
        runState={runState} consoleChunks={consoleChunks}
        exitInfo={exitInfo} stdinPreset={stdinPreset} runTarget={runTarget} fontSize={fontSize}
        setActiveFilePath={setActiveFilePath} setWordWrap={setWordWrap} setConsoleCollapsed={setConsoleCollapsed}
        setConsoleDock={setConsoleDock} setStdinPreset={setStdinPreset} handleSelectFile={handleSelectFile}
        handleCreateNode={handleCreateNode} handleBulkUpload={handleBulkUpload} handleRenameNode={handleRenameNode}
        handleMoveNode={handleMoveNode}
        handleDeleteNode={handleDeleteNode} handleSetEntryFile={handleSetEntryFile} handleDownloadZip={handleDownloadZip}
        handleDownloadNode={handleDownloadNode} handleCloseTab={handleCloseTab} handleEditorChange={handleEditorChange}
        handleManualSave={handleManualSave} handleEditorMount={handleEditorMount}
        startResizeLeft={startResizeLeft} startResizeRight={startResizeRight} startResizeBottom={startResizeBottom}
        handleStop={handleStop} handleNotesChange={handleNotesChange} handleSendInteractiveInput={handleSendInteractiveInput}
        handleSendEof={handleSendEof} clearConsole={clearConsole}
      />

      <WorkspaceDialogs
        authModalOpen={authModalOpen} authInitialMode={authInitialMode} authResetToken={authResetToken}
        providers={providers} newProjModal={newProjModal} newProjName={newProjName} newProjLang={newProjLang}
        toast={toast} toastAction={toastAction} onDismissToast={dismissToast}
        setAuthModalOpen={setAuthModalOpen} setNewProjModal={setNewProjModal}
        setNewProjName={setNewProjName} setNewProjLang={setNewProjLang} handleAuthSuccess={handleAuthSuccess}
        handleCreateProject={handleCreateProject}
      />
    </div>
  );
}
