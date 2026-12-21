import { useCallback, useEffect } from "react";
import type { Dispatch, FormEvent, MutableRefObject, SetStateAction } from "react";
import { api } from "./api";
import type { AdminTab } from "./components/AdminDashboard";
import type { PendingSaveEntry } from "./useWorkspaceFiles";
import type { AuthProviders, Language, Project, User } from "./types";
import { LAST_PROJECT_KEY, loadGuestProjects } from "./workspaceStorage";
import { loadTabsState } from "./utils/editorViewState";

type SaveState = "saved" | "saving" | "unsaved" | "error";
type ViewMode = "ide" | "projects" | "dashboard" | "admin";

interface CloudWorkspaceOptions {
  user: User | null;
  projects: Project[];
  activeProject: Project | undefined;
  activeProjectId: string;
  newProjName: string;
  newProjLang: Language;
  pendingSavesRef: MutableRefObject<Map<string, PendingSaveEntry>>;
  flushPendingSaves: () => Promise<void>;
  showToast: (message: string) => void;
  setUser: Dispatch<SetStateAction<User | null>>;
  setProviders: Dispatch<SetStateAction<AuthProviders>>;
  setAuthChecked: Dispatch<SetStateAction<boolean>>;
  setAuthModalOpen: Dispatch<SetStateAction<boolean>>;
  setAuthInitialMode: Dispatch<SetStateAction<"login" | "register" | "forgot" | "reset">>;
  setAuthResetToken: Dispatch<SetStateAction<string>>;
  setViewMode: Dispatch<SetStateAction<ViewMode>>;
  setAdminTab: Dispatch<SetStateAction<AdminTab>>;
  setProfileMenuOpen: Dispatch<SetStateAction<boolean>>;
  setProjectMenuOpen: Dispatch<SetStateAction<boolean>>;
  setProjects: Dispatch<SetStateAction<Project[]>>;
  setActiveProjectId: Dispatch<SetStateAction<string>>;
  setOpenTabs: Dispatch<SetStateAction<string[]>>;
  setActiveFilePath: Dispatch<SetStateAction<string | null>>;
  setDirtyPaths: Dispatch<SetStateAction<Record<string, boolean>>>;
  setSaveState: Dispatch<SetStateAction<SaveState>>;
  setLastSavedAt: Dispatch<SetStateAction<Date | null>>;
  setNewProjModal: Dispatch<SetStateAction<boolean>>;
  setNewProjName: Dispatch<SetStateAction<string>>;
}

export function useCloudWorkspace(options: CloudWorkspaceOptions) {
  const {
    user, projects, activeProject, activeProjectId, newProjName, newProjLang, pendingSavesRef,
    flushPendingSaves, showToast, setUser, setProviders, setAuthChecked, setAuthModalOpen,
    setAuthInitialMode, setAuthResetToken, setViewMode, setAdminTab, setProfileMenuOpen,
    setProjectMenuOpen, setProjects, setActiveProjectId, setOpenTabs, setActiveFilePath,
    setDirtyPaths, setSaveState, setLastSavedAt, setNewProjModal, setNewProjName,
  } = options;

  const loadAuthenticatedWorkspace = useCallback(async (preferredProjectId?: string) => {
    const me = await api.getMe();
    setUser(me);
    const list = await api.listProjects();
    if (list.length > 0) {
      const remembered = preferredProjectId || localStorage.getItem(LAST_PROJECT_KEY);
      const targetMeta = list.find((project) => project.id === remembered) || list[0]!;
      const full = await api.getProject(targetMeta.id);
      setProjects(list.map((project) => project.id === full.id ? full : project));
      setActiveProjectId(full.id);
      const files = (full.nodes || []).filter((node) => !node.is_folder);
      const savedTabs = loadTabsState(me.id, full.id);
      const validSavedTabs = savedTabs
        ? savedTabs.openTabs.filter((t) => t.startsWith("note:") || files.some((f) => f.path === t))
        : [];
      const savedActiveValid = savedTabs?.activeFilePath
        && (savedTabs.activeFilePath.startsWith("note:") || files.some((f) => f.path === savedTabs.activeFilePath))
        ? savedTabs.activeFilePath
        : null;
      const firstFile = savedActiveValid
        || validSavedTabs[validSavedTabs.length - 1]
        || files.find((node) => node.path === full.entry_file)?.path
        || files[0]?.path || null;
      setOpenTabs(validSavedTabs.length > 0 ? validSavedTabs : (firstFile ? [firstFile] : []));
      setActiveFilePath(firstFile);
      setDirtyPaths({});
      setSaveState("saved");
      setLastSavedAt(new Date());
    }
  }, [setActiveFilePath, setActiveProjectId, setDirtyPaths, setLastSavedAt, setOpenTabs, setProjects, setSaveState, setUser]);

  useEffect(() => {
    let mounted = true;
    const initialize = async () => {
      await api.getAuthProviders().then((value) => { if (mounted) setProviders(value); }).catch(() => {});
      const params = new URLSearchParams(window.location.search);
      const verifyToken = params.get("verify_token");
      const resetToken = params.get("reset_token");
      const authError = params.get("auth_error");
      if (verifyToken) {
        window.history.replaceState({}, document.title, window.location.pathname);
        try {
          await api.verifyEmail(verifyToken);
          showToast("Email verified successfully!");
        } catch (error) {
          showToast(error instanceof Error ? error.message : "Email verification failed");
        }
      } else if (resetToken) {
        window.history.replaceState({}, document.title, window.location.pathname);
        setAuthInitialMode("reset");
        setAuthResetToken(resetToken);
        setAuthModalOpen(true);
      } else if (authError) {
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
        showToast(errorMessages[authError] || `Google sign-in failed: ${authError}`);
      }
      try {
        await loadAuthenticatedWorkspace();
      } catch {
        if (mounted) setUser(null);
      } finally {
        if (mounted) setAuthChecked(true);
      }
    };
    void initialize();
    return () => { mounted = false; };
  }, [loadAuthenticatedWorkspace, setAuthChecked, setAuthInitialMode, setAuthModalOpen, setAuthResetToken, setProviders, setUser, showToast]);

  const selectProject = useCallback(async (projectId: string) => {
    setProjectMenuOpen(false);
    await flushPendingSaves();
    setActiveProjectId(projectId);
    setDirtyPaths({});
    if (user) {
      try {
        const full = await api.getProject(projectId);
        setProjects((previous) => previous.map((project) => project.id === full.id ? full : project));
        const files = (full.nodes || []).filter((node) => !node.is_folder);
        const savedTabs = loadTabsState(user.id, full.id);
        const validSavedTabs = savedTabs
          ? savedTabs.openTabs.filter((t) => t.startsWith("note:") || files.some((f) => f.path === t))
          : [];
        const savedActiveValid = savedTabs?.activeFilePath
          && (savedTabs.activeFilePath.startsWith("note:") || files.some((f) => f.path === savedTabs.activeFilePath))
          ? savedTabs.activeFilePath
          : null;
        const firstFile = savedActiveValid
          || validSavedTabs[validSavedTabs.length - 1]
          || files.find((node) => node.path === full.entry_file)?.path
          || files[0]?.path || null;
        setOpenTabs(validSavedTabs.length > 0 ? validSavedTabs : (firstFile ? [firstFile] : []));
        setActiveFilePath(firstFile);
        setSaveState("saved");
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Failed to load project");
      }
    } else {
      const target = projects.find((project) => project.id === projectId);
      if (target) {
        const files = (target.nodes || []).filter((node) => !node.is_folder);
        const savedTabs = loadTabsState(undefined, target.id);
        const validSavedTabs = savedTabs
          ? savedTabs.openTabs.filter((t) => t.startsWith("note:") || files.some((f) => f.path === t))
          : [];
        const savedActiveValid = savedTabs?.activeFilePath
          && (savedTabs.activeFilePath.startsWith("note:") || files.some((f) => f.path === savedTabs.activeFilePath))
          ? savedTabs.activeFilePath
          : null;
        const firstFile = savedActiveValid
          || validSavedTabs[validSavedTabs.length - 1]
          || files.find((node) => node.path === target.entry_file)?.path
          || files[0]?.path || null;
        setOpenTabs(validSavedTabs.length > 0 ? validSavedTabs : (firstFile ? [firstFile] : []));
        setActiveFilePath(firstFile);
      }
    }
  }, [flushPendingSaves, projects, setActiveFilePath, setActiveProjectId, setDirtyPaths, setOpenTabs, setProjectMenuOpen, setProjects, setSaveState, showToast, user]);

  const handleLanguageSwitch = useCallback(async (language: Language) => {
    if (!activeProject || activeProject.language === language) return;
    await flushPendingSaves();
    const existingMatch = projects.find((project) => project.language === language);
    if (existingMatch) {
      await selectProject(existingMatch.id);
      return;
    }
    if (user) {
      const created = await api.createProject({ name: `${language === "java" ? "Java" : "Python"} Practice`, language });
      setProjects((previous) => [created, ...previous]);
      setActiveProjectId(created.id);
      setOpenTabs([created.entry_file]);
      setActiveFilePath(created.entry_file);
    }
  }, [activeProject, flushPendingSaves, projects, selectProject, setActiveFilePath, setActiveProjectId, setOpenTabs, setProjects, user]);

  const handleAuthSuccess = useCallback(async (authedUser: User) => {
    setAuthModalOpen(false);
    setUser(authedUser);
    pendingSavesRef.current.clear();
    if (authedUser.role === "admin") {
      setAdminTab("overview");
      setViewMode("admin");
    } else setViewMode("ide");
    try {
      await loadAuthenticatedWorkspace();
      showToast(`Signed in as ${authedUser.name}`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Signed in, but could not load your workspace. Refresh to retry.");
    }
  }, [loadAuthenticatedWorkspace, pendingSavesRef, setAdminTab, setAuthModalOpen, setUser, setViewMode, showToast]);

  const handleLogout = useCallback(async () => {
    setProfileMenuOpen(false);
    await flushPendingSaves();
    await api.logout().catch(() => {});
    setUser(null);
    setViewMode("ide");
    const guest = loadGuestProjects();
    setProjects(guest);
    setActiveProjectId(guest[0]!.id);
    setOpenTabs([guest[0]!.entry_file]);
    setActiveFilePath(guest[0]!.entry_file);
    setDirtyPaths({});
    setSaveState("saved");
    showToast("Signed out. Cloud projects remain safely saved.");
  }, [flushPendingSaves, setActiveFilePath, setActiveProjectId, setDirtyPaths, setOpenTabs, setProfileMenuOpen, setProjects, setSaveState, setUser, setViewMode, showToast]);

  const handleSaveGuestToCloud = useCallback(async () => {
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
          name: `${target.name} (Guest Import)`, language: target.language,
          entry_file: target.entry_file, notes: target.notes || "",
          nodes: (target.nodes || []).map((node) => ({ path: node.path, is_folder: node.is_folder, content: node.content })),
        });
        importedCount++;
        lastImported = imported;
        setProjects((previous) => [imported, ...previous]);
      }
      if (lastImported) {
        setActiveProjectId(lastImported.id);
        setOpenTabs([lastImported.entry_file]);
        setActiveFilePath(lastImported.entry_file);
      }
      showToast(`Imported ${importedCount} guest workspace(s) into your cloud account!`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Failed to import guest files");
    }
  }, [setActiveFilePath, setActiveProjectId, setAuthInitialMode, setAuthModalOpen, setOpenTabs, setProjects, showToast, user]);

  const createProjectAction = useCallback(async (name: string, language: Language, folderId?: string | null) => {
    await flushPendingSaves();
    if (user) {
      try {
        const created = await api.createProject({ name, language, folder_id: folderId || null });
        setProjects((previous) => [created, ...previous]);
        setActiveProjectId(created.id);
        setOpenTabs([created.entry_file]);
        setActiveFilePath(created.entry_file);
        showToast(`Created '${created.name}'`);
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Failed to create project");
      }
    } else {
      const defaults = loadGuestProjects();
      const base = defaults.find((project) => project.language === language) || defaults[0]!;
      const nowIso = new Date().toISOString();
      const newProject: Project = {
        ...base, id: `guest-${Date.now()}`, name, created_at: nowIso, updated_at: nowIso,
        nodes: (base.nodes || []).map((node) => ({ ...node, id: `${node.id}-${Date.now()}` })),
      };
      setProjects((previous) => [newProject, ...previous]);
      setActiveProjectId(newProject.id);
      setOpenTabs([newProject.entry_file]);
      setActiveFilePath(newProject.entry_file);
    }
  }, [flushPendingSaves, setActiveFilePath, setActiveProjectId, setOpenTabs, setProjects, showToast, user]);

  const refreshCloudProjects = useCallback(async () => {
    if (!user) return;
    const list = await api.listProjects();
    setProjects((prev) => {
      const prevById = new Map(prev.map((p) => [p.id, p]));
      return list.map((item) => {
        const existing = prevById.get(item.id);
        return existing?.nodes ? { ...item, nodes: existing.nodes } : item;
      });
    });
  }, [setProjects, user]);

  const handleDuplicateProject = useCallback(async (projectId: string) => {
    if (user) {
      try {
        const clone = await api.duplicateProject(projectId);
        setProjects((prev) => [clone, ...prev]);
        showToast(`Duplicated as "${clone.name}"`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Duplicate failed");
      }
    } else {
      const src = projects.find((p) => p.id === projectId);
      if (!src) return;
      const nowIso = new Date().toISOString();
      const clone: Project = {
        ...src,
        id: `guest-${Date.now()}`,
        name: `${src.name} (Copy)`,
        created_at: nowIso,
        updated_at: nowIso,
        nodes: (src.nodes || []).map((n, idx) => ({ ...n, id: `${n.id}-dup-${Date.now()}-${idx}` })),
      };
      setProjects((prev) => [clone, ...prev]);
      showToast(`Duplicated as "${clone.name}"`);
    }
  }, [projects, setProjects, showToast, user]);

  const handleMoveProject = useCallback(async (projectId: string, folderId: string | null) => {
    if (!user) return;
    const updated = await api.updateProject(projectId, { folder_id: folderId });
    setProjects((prev) =>
      prev.map((p) => (p.id === updated.id ? { ...p, folder_id: updated.folder_id, updated_at: updated.updated_at } : p))
    );
  }, [setProjects, user]);

  const handleCreateProject = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    const name = newProjName.trim() || `${newProjLang === "java" ? "Java" : "Python"} Project`;
    setNewProjModal(false);
    setNewProjName("");
    await createProjectAction(name, newProjLang);
  }, [createProjectAction, newProjLang, newProjName, setNewProjModal, setNewProjName]);

  const handleDeleteProject = useCallback(async (projectId: string) => {
    if (projects.length <= 1) {
      showToast("Keep at least one workspace");
      return;
    }
    const targetName = projects.find((p) => p.id === projectId)?.name || "project";
    if (user) {
      await api.deleteProject(projectId, false);
      showToast(`Moved "${targetName}" to Bin.`);
    } else {
      showToast(`Deleted "${targetName}".`);
    }
    const remaining = projects.filter((project) => project.id !== projectId);
    setProjects(remaining);
    if (activeProjectId === projectId) await selectProject(remaining[0]!.id);
  }, [activeProjectId, projects, selectProject, setProjects, showToast, user]);

  const handleImportSingleGuest = useCallback(async (target: Project) => {
    if (!user) return;
    setProjectMenuOpen(false);
    try {
      const imported = await api.importWorkspace({
        name: `${target.name} (Guest Import)`, language: target.language,
        entry_file: target.entry_file, notes: target.notes || "",
        nodes: (target.nodes || []).map((node) => ({ path: node.path, is_folder: node.is_folder, content: node.content })),
      });
      setProjects((previous) => [imported, ...previous]);
      setActiveProjectId(imported.id);
      setOpenTabs([imported.entry_file]);
      setActiveFilePath(imported.entry_file);
      showToast(`Imported '${target.name}' to your cloud projects!`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Import failed");
    }
  }, [setActiveFilePath, setActiveProjectId, setOpenTabs, setProjectMenuOpen, setProjects, showToast, user]);

  return {
    loadAuthenticatedWorkspace, selectProject, handleLanguageSwitch, handleAuthSuccess, handleLogout,
    handleSaveGuestToCloud, createProjectAction, handleCreateProject, handleDeleteProject,
    handleDuplicateProject, handleMoveProject, refreshCloudProjects, handleImportSingleGuest,
  };
}
