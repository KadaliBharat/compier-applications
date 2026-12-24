import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, ArrowLeft, CheckCircle2, FileCode2, FolderKanban, LayoutDashboard, LogOut, RefreshCw, Settings, Shield } from "lucide-react";
import { api } from "../api";
import type { CodingPeriod, DashboardData, Language, ProjectSummary, User } from "../types";
import type { DarkThemeVariant } from "../workspaceStorage";
import { detectBrowserTimezone } from "../utils/activityLabels";
import { BrandLogo } from "./ui/BrandLogo";
import { Button, Skeleton, evaluatePasswordStrength } from "./ui/Primitives";
import { ProfileOverviewPanel } from "./ProfileOverviewPanel";
import { ProfileLibraryPanels } from "./ProfileLibraryPanels";
import { ProfileAccountPanels } from "./ProfileAccountPanels";
import { ProfileProjectModals } from "./ProfileProjectModals";
import type { DashboardTab, FilesSort, ProjectSort } from "./profileTypes";
export type { DashboardTab } from "./profileTypes";

interface ProfileDashboardProps {
  initialTab?: DashboardTab;
  currentUser: User;
  lastOpenedProjectId?: string | null;
  isDark: boolean;
  darkTheme: DarkThemeVariant;
  fontSize: number;
  onSelectTheme: (mode: "cloud-dark" | "codz-dark" | "light") => void;
  onToggleTheme: () => void;
  onChangeFontSize: (size: number) => void;
  onBackToIde: () => void;
  onOpenAdminDashboard?: () => void;
  onOpenProject: (projectId: string) => void;
  onCreateProject: (name: string, language: Language) => Promise<void>;
  onRenameProject: (projectId: string, newName: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onUserUpdated: (user: User) => void;
  onLogout: () => void;
  onAccountDeleted: () => void;
}

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function comparePathHierarchy(pathA: string, pathB: string): number {
  const segsA = pathA ? pathA.split("/").filter(Boolean) : [];
  const segsB = pathB ? pathB.split("/").filter(Boolean) : [];
  const len = Math.min(segsA.length, segsB.length);
  for (let i = 0; i < len; i += 1) {
    const cmp = naturalCollator.compare(segsA[i]!, segsB[i]!);
    if (cmp !== 0) return cmp;
  }
  return segsA.length - segsB.length;
}

export const ProfileDashboard: React.FC<ProfileDashboardProps> = ({
  initialTab = "overview",
  currentUser,
  lastOpenedProjectId,
  isDark,
  darkTheme,
  fontSize,
  onSelectTheme,
  onToggleTheme,
  onChangeFontSize,
  onBackToIde,
  onOpenAdminDashboard,
  onOpenProject,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
  onUserUpdated,
  onLogout,
  onAccountDeleted,
}) => {
  const browserTz = useMemo(() => detectBrowserTimezone(), []);
  const [tab, setTab] = useState<DashboardTab>(initialTab);
  const [period, setPeriod] = useState<CodingPeriod>("7d");
  const [activityPage, setActivityPage] = useState(1);
  const activityLimit = 25;

  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [periodLoading, setPeriodLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Projects filters & pagination
  const [search, setSearch] = useState("");
  const [langFilter, setLangFilter] = useState<"all" | Language>("all");
  const [sortBy, setSortBy] = useState<ProjectSort>("updated");
  const [projectsPage, setProjectsPage] = useState(1);
  const projectsPerPage = 9;

  // Saved Files & Folders view filters
  const [filesSubTab, setFilesSubTab] = useState<"files" | "folders">("files");
  const [filesSearch, setFilesSearch] = useState("");
  const [filesProjectFilter, setFilesProjectFilter] = useState<string>("all");
  const [filesSortBy, setFilesSortBy] = useState<FilesSort>("hierarchy");

  // Modals
  const [newProjOpen, setNewProjOpen] = useState(false);
  const [newProjName, setNewProjName] = useState("");
  const [newProjLang, setNewProjLang] = useState<Language>("python");
  const [renamingProj, setRenamingProj] = useState<ProjectSummary | null>(null);
  const [renameVal, setRenameVal] = useState("");
  const [deletingProj, setDeletingProj] = useState<ProjectSummary | null>(null);

  // Edit profile form
  const [editName, setEditName] = useState("");
  const [editUsername, setEditUsername] = useState("");
  const [editProfession, setEditProfession] = useState("");
  const [editAvatar, setEditAvatar] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  // Security forms
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [verifyTokenInput, setVerifyTokenInput] = useState("");
  const [delConfirm, setDelConfirm] = useState("");
  const [delPassword, setDelPassword] = useState("");

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadDashboard = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (opts?.silent) {
        setPeriodLoading(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await api.getDashboard({
          period,
          tz: browserTz,
          last_project_id: lastOpenedProjectId || null,
          activity_page: activityPage,
          activity_limit: activityLimit,
        });
        setData(res);
        setEditName(res.user.name);
        setEditUsername(res.user.username);
        setEditProfession(res.user.profession || "");
        setEditAvatar(res.user.avatar_url || "");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load My Dashboard");
      } finally {
        setLoading(false);
        setPeriodLoading(false);
      }
    },
    [period, browserTz, lastOpenedProjectId, activityPage]
  );

  useEffect(() => {
    void loadDashboard({ silent: true });
  }, [loadDashboard]);

  const flash = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg((cur) => (cur === msg ? null : cur)), 3500);
  };

  const filteredProjects = useMemo(() => {
    if (!data) return [];
    return [...data.projects
      .filter((p) => (langFilter === "all" ? true : p.language === langFilter))
      .filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()))]
      .sort((a, b) => {
        if (sortBy === "name") return a.name.localeCompare(b.name);
        if (sortBy === "created") return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
      });
  }, [data, langFilter, search, sortBy]);

  const totalProjPages = Math.max(1, Math.ceil(filteredProjects.length / projectsPerPage));
  const pagedProjects = filteredProjects.slice(
    (projectsPage - 1) * projectsPerPage,
    projectsPage * projectsPerPage
  );

  const filteredFiles = useMemo(() => {
    if (!data) return [];
    const q = filesSearch.trim().toLowerCase();
    const list = data.saved_files.filter(
      (f) =>
        (filesProjectFilter === "all" || f.project_id === filesProjectFilter) &&
        (!q ||
          f.name.toLowerCase().includes(q) ||
          f.path.toLowerCase().includes(q) ||
          f.project_name.toLowerCase().includes(q))
    );
    return [...list].sort((a, b) => {
      if (filesSortBy === "updated") {
        const diff = new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
        if (diff !== 0) return diff;
      }
      if (filesSortBy === "name") {
        const nCmp = naturalCollator.compare(a.name, b.name);
        if (nCmp !== 0) return nCmp;
      }
      const pCmp = naturalCollator.compare(a.project_name, b.project_name);
      if (pCmp !== 0) return pCmp;
      const dirCmp = comparePathHierarchy(a.folder_path, b.folder_path);
      if (dirCmp !== 0) return dirCmp;
      return naturalCollator.compare(a.name, b.name);
    });
  }, [data, filesSearch, filesProjectFilter, filesSortBy]);

  const filteredFolders = useMemo(() => {
    if (!data) return [];
    const q = filesSearch.trim().toLowerCase();
    const list = data.saved_folders.filter(
      (d) =>
        (filesProjectFilter === "all" || d.project_id === filesProjectFilter) &&
        (!q ||
          d.name.toLowerCase().includes(q) ||
          d.path.toLowerCase().includes(q) ||
          d.project_name.toLowerCase().includes(q))
    );
    return [...list].sort((a, b) => {
      if (filesSortBy === "updated") {
        const diff = new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
        if (diff !== 0) return diff;
      }
      if (filesSortBy === "name") {
        const nCmp = naturalCollator.compare(a.name, b.name);
        if (nCmp !== 0) return nCmp;
      }
      const pCmp = naturalCollator.compare(a.project_name, b.project_name);
      if (pCmp !== 0) return pCmp;
      return comparePathHierarchy(a.path, b.path);
    });
  }, [data, filesSearch, filesProjectFilter, filesSortBy]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setError(null);
    try {
      const updated = await api.updateProfile({
        name: editName.trim(),
        username: editUsername.trim(),
        profession: editProfession.trim(),
        avatar_url: editAvatar.trim(),
      });
      onUserUpdated(updated);
      await loadDashboard({ silent: true });
      flash("Profile updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update profile");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 180 * 1024) {
      setError("Profile image must be under 180 KB.");
      return;
    }
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result === "string") setEditAvatar(reader.result);
    }, { once: true });
    reader.readAsDataURL(file);
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.changePassword(curPw, newPw);
      setCurPw("");
      setNewPw("");
      await loadDashboard({ silent: true });
      flash("Password updated and other active sessions signed out.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password change failed");
    }
  };

  const handleResendVerification = async () => {
    setError(null);
    try {
      const res = await api.resendVerification();
      flash(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send verification email");
    }
  };

  const handleVerifyToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.verifyEmail(verifyTokenInput.trim());
      setVerifyTokenInput("");
      await loadDashboard({ silent: true });
      flash("Email verified!");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    try {
      await api.revokeSession(sessionId);
      await loadDashboard({ silent: true });
      flash("Session signed out.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to sign out session");
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.deleteAccount(delConfirm.trim(), delPassword || undefined);
      onAccountDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Account deletion failed");
    }
  };

  const navItems: { id: DashboardTab; label: string; icon: React.ReactNode }[] = [
    { id: "overview", label: "My Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: "projects", label: "My Projects", icon: <FolderKanban className="h-4 w-4" /> },
    { id: "files", label: "Files & Folders", icon: <FileCode2 className="h-4 w-4" /> },
    { id: "activity", label: "Coding Activity", icon: <Activity className="h-4 w-4" /> },
    { id: "settings", label: "Account Settings", icon: <Settings className="h-4 w-4" /> },
    { id: "security", label: "Security & Sessions", icon: <Shield className="h-4 w-4" /> },
  ];

  const pwStrength = evaluatePasswordStrength(newPw);
  const totalActivityPages = data ? Math.max(1, Math.ceil(data.total_activity_count / activityLimit)) : 1;

  return (
    <div className="min-h-screen bg-editor text-foreground flex flex-col">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-border/[0.07] bg-background/90 backdrop-blur-md px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="secondary" size="sm" onClick={onBackToIde}>
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to IDE</span>
          </Button>
          <div className="h-5 w-px bg-card/10 hidden sm:block" />
          <div className="hidden sm:flex items-center gap-2">
            <BrandLogo size="sm" />
            <span className="text-xs text-muted-foreground">/ My Dashboard</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden md:flex items-center gap-2 rounded-xl border border-border/10 bg-card/[0.03] px-2.5 py-1.5 text-xs">
            <span className="font-medium text-foreground max-w-[140px] truncate">{currentUser.name}</span>
            <span className="text-muted-foreground">|</span>
            <span
              className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${
                currentUser.role === "admin"
                  ? "bg-warning/20 text-warning border border-warning/35"
                  : "bg-info/15 text-info border border-info/30"
              }`}
            >
              {currentUser.role === "admin" ? "ADMIN" : "USER"}
            </span>
          </div>
          {currentUser.role === "admin" && onOpenAdminDashboard && (
            <Button variant="secondary" size="sm" onClick={onOpenAdminDashboard}>
              <Shield className="h-3.5 w-3.5 text-warning" />
              <span className="hidden sm:inline">Admin Dashboard</span>
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => loadDashboard()} title="Refresh data">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={onLogout}
            className="hover:border-destructive/40 hover:text-destructive"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Logout</span>
          </Button>
        </div>
      </header>

      {/* Body Layout */}
      <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex flex-col lg:flex-row gap-6">
        {/* Sidebar Navigation */}
        <aside className="w-full lg:w-60 shrink-0">
          <div className="flex lg:flex-col gap-1.5 overflow-x-auto pb-2 lg:pb-0 lg:sticky lg:top-20">
            {navItems.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? "bg-primary text-primary-foreground font-semibold"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground"
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
            <div className="hidden lg:block my-1.5 border-t border-border/[0.07]" />
            <button
              type="button"
              onClick={onLogout}
              className="hidden lg:flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium text-destructive hover:bg-destructive/10 transition-all"
            >
              <LogOut className="h-4 w-4" />
              <span>Logout</span>
            </button>
          </div>
        </aside>

        {/* Main Panel */}
        <main className="flex-1 min-w-0 space-y-5">
          {error && (
            <div className="rounded-xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-xs text-destructive animate-slide-up">
              {error}
            </div>
          )}
          {statusMsg && (
            <div className="rounded-xl border border-success/35 bg-success/10 px-4 py-3 text-xs text-success flex items-center gap-2 animate-slide-up">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {loading || !data ? (
            <div className="space-y-4">
              <Skeleton className="h-36 w-full" />
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {[1, 2, 3, 4, 5].map((i) => (
                  <Skeleton key={i} className="h-24" />
                ))}
              </div>
              <Skeleton className="h-64 w-full" />
            </div>
          ) : (
            <>
              <ProfileOverviewPanel
                tab={tab} data={data} browserTz={browserTz} setPeriod={setPeriod}
                periodLoading={periodLoading} setTab={setTab} setNewProjOpen={setNewProjOpen}
                setNewProjLang={setNewProjLang} setLangFilter={setLangFilter}
                setProjectsPage={setProjectsPage} setFilesSubTab={setFilesSubTab}
                onOpenProject={onOpenProject} onBackToIde={onBackToIde}
              />
              <ProfileLibraryPanels
                tab={tab} data={data} browserTz={browserTz} search={search} setSearch={setSearch}
                langFilter={langFilter} setLangFilter={setLangFilter} sortBy={sortBy} setSortBy={setSortBy}
                projectsPage={projectsPage} setProjectsPage={setProjectsPage} totalProjPages={totalProjPages}
                pagedProjects={pagedProjects} periodLoading={periodLoading}
                setNewProjOpen={setNewProjOpen} setNewProjLang={setNewProjLang} onOpenProject={onOpenProject}
                setRenamingProj={setRenamingProj} setRenameVal={setRenameVal} setDeletingProj={setDeletingProj}
                filesSubTab={filesSubTab} setFilesSubTab={setFilesSubTab}
                filesSearch={filesSearch} setFilesSearch={setFilesSearch}
                filesProjectFilter={filesProjectFilter} setFilesProjectFilter={setFilesProjectFilter}
                filesSortBy={filesSortBy} setFilesSortBy={setFilesSortBy}
                filteredFiles={filteredFiles} filteredFolders={filteredFolders}
                activityPage={activityPage} setActivityPage={setActivityPage} totalActivityPages={totalActivityPages}
                setPeriod={setPeriod}
              />
              <ProfileAccountPanels
                tab={tab} data={data} browserTz={browserTz} isDark={isDark} darkTheme={darkTheme} fontSize={fontSize}
                onSelectTheme={onSelectTheme}
                onToggleTheme={onToggleTheme} onChangeFontSize={onChangeFontSize}
                editName={editName} setEditName={setEditName} editUsername={editUsername} setEditUsername={setEditUsername}
                editProfession={editProfession} setEditProfession={setEditProfession}
                editAvatar={editAvatar} setEditAvatar={setEditAvatar} savingProfile={savingProfile}
                handleSaveProfile={handleSaveProfile} handleAvatarUpload={handleAvatarUpload}
                handleResendVerification={handleResendVerification} verifyTokenInput={verifyTokenInput}
                setVerifyTokenInput={setVerifyTokenInput} handleVerifyToken={handleVerifyToken}
                curPw={curPw} setCurPw={setCurPw} newPw={newPw} setNewPw={setNewPw}
                pwStrength={pwStrength} handleChangePassword={handleChangePassword}
                handleRevokeSession={handleRevokeSession} delConfirm={delConfirm} setDelConfirm={setDelConfirm}
                delPassword={delPassword} setDelPassword={setDelPassword} handleDeleteAccount={handleDeleteAccount}
              />
            </>
          )}
        </main>
      </div>

      <ProfileProjectModals
        newProjOpen={newProjOpen} setNewProjOpen={setNewProjOpen}
        newProjName={newProjName} setNewProjName={setNewProjName}
        newProjLang={newProjLang} setNewProjLang={setNewProjLang} onCreateProject={onCreateProject}
        renamingProj={renamingProj} setRenamingProj={setRenamingProj}
        renameVal={renameVal} setRenameVal={setRenameVal} onRenameProject={onRenameProject}
        deletingProj={deletingProj} setDeletingProj={setDeletingProj} onDeleteProject={onDeleteProject}
        loadDashboard={loadDashboard}
      />
    </div>
  );
};
