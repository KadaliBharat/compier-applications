import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileCode2,
  Folder,
  FolderKanban,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  Monitor,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "../api";
import { CodingPeriod, DashboardData, Language, ProjectSummary, User } from "../types";
import {
  detectBrowserTimezone,
  formatActivityItem,
  formatLocalDateTime,
  formatRelativeTime,
  summarizeDevice,
} from "../utils/activityLabels";
import { CodingHeatmap } from "./CodingHeatmap";
import { BrandLogo } from "./ui/BrandLogo";
import {
  Avatar,
  Badge,
  Button,
  ModalShell,
  Skeleton,
  SurfaceCard,
  evaluatePasswordStrength,
} from "./ui/Primitives";

export type DashboardTab = "overview" | "projects" | "files" | "activity" | "settings" | "security";

interface ProfileDashboardProps {
  initialTab?: DashboardTab;
  currentUser: User;
  lastOpenedProjectId?: string | null;
  isDark: boolean;
  fontSize: number;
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

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function comparePathHierarchy(pathA: string, pathB: string): number {
  const segsA = pathA ? pathA.split("/").filter(Boolean) : [];
  const segsB = pathB ? pathB.split("/").filter(Boolean) : [];
  const len = Math.min(segsA.length, segsB.length);
  for (let i = 0; i < len; i += 1) {
    const cmp = naturalCollator.compare(segsA[i], segsB[i]);
    if (cmp !== 0) return cmp;
  }
  return segsA.length - segsB.length;
}

export const ProfileDashboard: React.FC<ProfileDashboardProps> = ({
  initialTab = "overview",
  currentUser,
  lastOpenedProjectId,
  isDark,
  fontSize,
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
  const [sortBy, setSortBy] = useState<"updated" | "created" | "name">("updated");
  const [projectsPage, setProjectsPage] = useState(1);
  const projectsPerPage = 9;

  // Saved Files & Folders view filters
  const [filesSubTab, setFilesSubTab] = useState<"files" | "folders">("files");
  const [filesSearch, setFilesSearch] = useState("");
  const [filesProjectFilter, setFilesProjectFilter] = useState<string>("all");
  const [filesSortBy, setFilesSortBy] = useState<"hierarchy" | "name" | "updated">("hierarchy");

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
          last_project_id: lastOpenedProjectId || undefined,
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
    loadDashboard({ silent: Boolean(data) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, activityPage]);

  const flash = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg((cur) => (cur === msg ? null : cur)), 3500);
  };

  const filteredProjects = useMemo(() => {
    if (!data) return [];
    return data.projects
      .filter((p) => (langFilter === "all" ? true : p.language === langFilter))
      .filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()))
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
    reader.onload = () => {
      if (typeof reader.result === "string") setEditAvatar(reader.result);
    };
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
    <div className="min-h-screen bg-[#07090e] text-slate-100 flex flex-col">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#0b0e15]/90 backdrop-blur-md px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="secondary" size="sm" onClick={onBackToIde}>
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to IDE</span>
          </Button>
          <div className="h-5 w-px bg-white/10 hidden sm:block" />
          <div className="hidden sm:flex items-center gap-2">
            <BrandLogo size="sm" />
            <span className="text-xs text-slate-400">/ My Dashboard</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden md:flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs">
            <span className="font-medium text-slate-200 max-w-[140px] truncate">{currentUser.name}</span>
            <span className="text-slate-600">|</span>
            <span
              className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${
                currentUser.role === "admin"
                  ? "bg-amber-500/20 text-amber-300 border border-amber-500/35"
                  : "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
              }`}
            >
              {currentUser.role === "admin" ? "ADMIN" : "USER"}
            </span>
          </div>
          {currentUser.role === "admin" && onOpenAdminDashboard && (
            <Button variant="secondary" size="sm" onClick={onOpenAdminDashboard}>
              <Shield className="h-3.5 w-3.5 text-amber-400" />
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
            className="hover:border-rose-500/40 hover:text-rose-300"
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
                  className={`flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium whitespace-nowrap transition-all ${
                    active
                      ? "bg-gradient-to-r from-indigo-600/90 to-violet-600/90 text-white shadow-glow"
                      : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-100"
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
            <div className="hidden lg:block my-1.5 border-t border-white/[0.07]" />
            <button
              type="button"
              onClick={onLogout}
              className="hidden lg:flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium text-rose-400 hover:bg-rose-500/10 transition-all"
            >
              <LogOut className="h-4 w-4" />
              <span>Logout</span>
            </button>
          </div>
        </aside>

        {/* Main Panel */}
        <main className="flex-1 min-w-0 space-y-5">
          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-300 animate-slide-up">
              {error}
            </div>
          )}
          {statusMsg && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2 animate-slide-up">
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
              {/* MY DASHBOARD OVERVIEW */}
              {tab === "overview" && (
                <div className="space-y-5 animate-fade-in">
                  {/* Profile Hero Banner */}
                  <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-indigo-950/60 via-[#0f131d] to-cyan-950/35 p-6 sm:p-7 shadow-2xl">
                    <div className="bg-dev-grid absolute inset-0 opacity-40 pointer-events-none" />
                    <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                      <div className="flex items-center gap-4">
                        <Avatar name={data.user.name} src={data.user.avatar_url} size="lg" />
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h1 className="text-2xl font-bold text-white tracking-tight">
                              {data.user.name}
                            </h1>
                            <Badge tone="slate">@{data.user.username}</Badge>
                            {data.user.email_verified ? (
                              <Badge tone="emerald">
                                <CheckCircle2 className="h-3 w-3" /> Verified
                              </Badge>
                            ) : (
                              <Badge tone="amber">Email Unverified</Badge>
                            )}
                          </div>
                          <p className="text-xs text-slate-300 mt-1">
                            {data.user.email || "No email"} · {data.user.profession || "Developer"}
                          </p>
                          <p className="text-[11px] text-slate-400 mt-1">
                            Member since {formatLocalDateTime(data.user.created_at, browserTz)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 self-start sm:self-center">
                        <Button variant="secondary" size="sm" onClick={() => setTab("settings")}>
                          <Pencil className="h-3.5 w-3.5" />
                          Edit Profile
                        </Button>
                        <Button variant="primary" size="sm" onClick={() => setNewProjOpen(true)}>
                          <Plus className="h-3.5 w-3.5" />
                          New Project
                        </Button>
                      </div>
                    </div>
                  </div>

                  {/* 5 Clickable Summary Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                    {[
                      {
                        label: "Total Projects",
                        value: data.stats.total_projects,
                        sub: "Total projects created.",
                        icon: <FolderKanban className="h-4 w-4 text-indigo-400" />,
                        accent: "from-indigo-500/20 to-transparent border-t-indigo-500/60",
                        onClick: () => {
                          setLangFilter("all");
                          setProjectsPage(1);
                          setTab("projects");
                        },
                      },
                      {
                        label: "Java Projects",
                        value: data.stats.java_projects,
                        sub: "Java workspaces saved.",
                        icon: <span className="text-xs font-bold text-amber-400">J</span>,
                        accent: "from-amber-500/20 to-transparent border-t-amber-500/60",
                        onClick: () => {
                          setLangFilter("java");
                          setProjectsPage(1);
                          setTab("projects");
                        },
                      },
                      {
                        label: "Python Projects",
                        value: data.stats.python_projects,
                        sub: "Python workspaces saved.",
                        icon: <span className="text-xs font-bold text-cyan-400">Py</span>,
                        accent: "from-cyan-500/20 to-transparent border-t-cyan-500/60",
                        onClick: () => {
                          setLangFilter("python");
                          setProjectsPage(1);
                          setTab("projects");
                        },
                      },
                      {
                        label: "Saved Files",
                        value: data.stats.total_files,
                        sub: "Saved securely to your account.",
                        icon: <FileCode2 className="h-4 w-4 text-emerald-400" />,
                        accent: "from-emerald-500/20 to-transparent border-t-emerald-500/60",
                        onClick: () => {
                          setFilesSubTab("files");
                          setTab("files");
                        },
                      },
                      {
                        label: "Folders",
                        value: data.stats.total_folders,
                        sub: "Folders inside your projects.",
                        icon: <Folder className="h-4 w-4 text-violet-400" />,
                        accent: "from-violet-500/20 to-transparent border-t-violet-500/60",
                        onClick: () => {
                          setFilesSubTab("folders");
                          setTab("files");
                        },
                      },
                    ].map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        onClick={s.onClick}
                        className="text-left focus:outline-none group"
                      >
                        <SurfaceCard
                          hover
                          className={`p-4 border-t-2 h-full ${s.accent} group-hover:border-indigo-400/50`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-medium text-slate-400">{s.label}</span>
                            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.05]">
                              {s.icon}
                            </div>
                          </div>
                          <div className="text-2xl font-extrabold text-white mt-2 tabular-nums">
                            {s.value}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">{s.sub}</div>
                        </SurfaceCard>
                      </button>
                    ))}
                  </div>

                  {/* Coding Activity Heatmap + Period Chart */}
                  <CodingHeatmap
                    activity={data.coding_activity}
                    onChangePeriod={(p) => setPeriod(p)}
                    loading={periodLoading}
                  />

                  {/* Quick Launch + Recent Projects & Latest Activity */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    <SurfaceCard className="p-5 flex flex-col justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2 mb-3">
                          <Sparkles className="h-4 w-4 text-cyan-400" />
                          <h2 className="text-sm font-semibold text-white">Quick Launch</h2>
                        </div>
                        <div className="space-y-2 text-xs">
                          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                            <div className="text-[10px] uppercase tracking-wider text-slate-500">
                              Last opened project
                            </div>
                            <div className="font-medium text-slate-100 mt-0.5 truncate">
                              {data.stats.last_opened_project || "None yet"}
                            </div>
                          </div>
                          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                            <div className="text-[10px] uppercase tracking-wider text-slate-500">
                              Last saved project
                            </div>
                            <div className="font-medium text-slate-100 mt-0.5 truncate">
                              {data.stats.last_saved_project || "None yet"}
                            </div>
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              Active {formatRelativeTime(data.stats.last_active_at) || "—"}
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Button variant="primary" size="sm" className="w-full" onClick={onBackToIde}>
                          Open Active Workspace
                        </Button>
                        <div className="grid grid-cols-2 gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setNewProjLang("java");
                              setNewProjOpen(true);
                            }}
                          >
                            + New Java
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setNewProjLang("python");
                              setNewProjOpen(true);
                            }}
                          >
                            + New Python
                          </Button>
                        </div>
                      </div>
                    </SurfaceCard>

                    <SurfaceCard className="p-5">
                      <div className="flex items-center justify-between mb-3">
                        <h2 className="text-sm font-semibold text-white">Recent Projects</h2>
                        <button
                          type="button"
                          onClick={() => setTab("projects")}
                          className="text-xs text-indigo-400 hover:text-indigo-300"
                        >
                          View all →
                        </button>
                      </div>
                      <div className="space-y-2">
                        {data.projects.slice(0, 4).map((p) => (
                          <div
                            key={p.id}
                            className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.05] px-3 py-2.5 transition"
                          >
                            <div className="min-w-0 pr-3">
                              <div className="flex items-center gap-2">
                                <Badge tone={p.language === "java" ? "amber" : "cyan"}>
                                  {p.language.toUpperCase()}
                                </Badge>
                                <span className="text-xs font-semibold text-white truncate">{p.name}</span>
                              </div>
                              <div className="text-[11px] text-slate-400 mt-1">
                                {pluralize(p.file_count, "file")} · {pluralize(p.folder_count, "folder")} ·{" "}
                                {formatRelativeTime(p.updated_at)}
                              </div>
                            </div>
                            <Button variant="secondary" size="xs" onClick={() => onOpenProject(p.id)}>
                              Open Project
                            </Button>
                          </div>
                        ))}
                        {data.projects.length === 0 && (
                          <div className="py-8 text-center space-y-2">
                            <p className="text-xs text-slate-400">You have no projects yet.</p>
                            <Button variant="primary" size="xs" onClick={() => setNewProjOpen(true)}>
                              Create your first project
                            </Button>
                          </div>
                        )}
                      </div>
                    </SurfaceCard>

                    <SurfaceCard className="p-5">
                      <div className="flex items-center justify-between mb-3">
                        <h2 className="text-sm font-semibold text-white">Recent Activity</h2>
                        <button
                          type="button"
                          onClick={() => setTab("activity")}
                          className="text-xs text-indigo-400 hover:text-indigo-300"
                        >
                          View All Activity →
                        </button>
                      </div>
                      <div className="space-y-2">
                        {data.recent_activity.slice(0, 5).map((a) => {
                          const meta = formatActivityItem(a.action, a.details, a.status);
                          return (
                            <div
                              key={a.id}
                              className="flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-xs"
                            >
                              <div
                                className={`flex h-7 w-7 items-center justify-center rounded-lg border shrink-0 mt-0.5 ${meta.tone}`}
                              >
                                {meta.icon}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="font-medium text-white truncate">{meta.title}</div>
                                <div className="text-[11px] text-slate-400 truncate">{meta.description}</div>
                                <div className="text-[10px] text-slate-500 mt-0.5">
                                  {formatRelativeTime(a.created_at)} · {formatLocalDateTime(a.created_at, browserTz)}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {data.recent_activity.length === 0 && (
                          <p className="text-xs text-slate-500 py-8 text-center">
                            Your coding and project activity will appear here.
                          </p>
                        )}
                      </div>
                    </SurfaceCard>
                  </div>
                </div>
              )}

              {/* MY PROJECTS */}
              {tab === "projects" && (
                <div className="space-y-5 animate-fade-in">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold text-white tracking-tight">My Projects</h2>
                      <p className="text-xs text-slate-400">
                        {pluralize(data.stats.total_projects, "project")} saved securely to your account.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setNewProjLang("java");
                          setNewProjOpen(true);
                        }}
                      >
                        <Plus className="h-3.5 w-3.5 text-amber-400" />
                        New Java Project
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          setNewProjLang("python");
                          setNewProjOpen(true);
                        }}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        New Python Project
                      </Button>
                    </div>
                  </div>

                  {/* Filter Bar */}
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <div className="relative flex-1">
                      <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-slate-500" />
                      <input
                        type="text"
                        placeholder="Search your projects..."
                        value={search}
                        onChange={(e) => {
                          setSearch(e.target.value);
                          setProjectsPage(1);
                        }}
                        className="w-full rounded-xl border border-white/10 bg-white/[0.03] pl-10 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1 text-xs">
                      {(["all", "python", "java"] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => {
                            setLangFilter(f);
                            setProjectsPage(1);
                          }}
                          className={`px-3 py-1 rounded-lg font-medium capitalize transition ${
                            langFilter === f ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
                          }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as "updated" | "created" | "name")}
                      className="rounded-xl border border-white/10 bg-[#0f131d] px-3 py-2 text-xs text-slate-200 focus:outline-none"
                    >
                      <option value="updated">Recently Updated</option>
                      <option value="created">Recently Created</option>
                      <option value="name">Name (A-Z)</option>
                    </select>
                  </div>

                  {/* Cards Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {pagedProjects.map((p) => {
                      const isJava = p.language === "java";
                      return (
                        <SurfaceCard key={p.id} hover className="overflow-hidden flex flex-col justify-between">
                          <div
                            className={`h-16 px-4 py-3 flex items-center justify-between ${
                              isJava
                                ? "bg-gradient-to-br from-amber-600/25 via-orange-950/40 to-[#0f131d]"
                                : "bg-gradient-to-br from-cyan-600/25 via-indigo-950/40 to-[#0f131d]"
                            }`}
                          >
                            <Badge tone={isJava ? "amber" : "cyan"}>
                              {isJava ? "JAVA" : "PYTHON"}
                            </Badge>
                            <span className="font-mono text-[10px] text-slate-300 bg-black/30 px-2 py-0.5 rounded-md">
                              {p.entry_file}
                            </span>
                          </div>

                          <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                            <div>
                              <h3 className="text-sm font-bold text-white truncate">{p.name}</h3>
                              <div className="flex items-center gap-2 mt-2 text-xs text-slate-300">
                                <span className="font-semibold text-[11px] uppercase text-slate-400">
                                  {p.language.toUpperCase()}
                                </span>
                                <span className="text-slate-600">|</span>
                                <span>{pluralize(p.file_count, "file")}</span>
                                <span className="text-slate-600">|</span>
                                <span>{pluralize(p.folder_count, "folder")}</span>
                              </div>
                              <div className="mt-2.5 text-[11px] text-slate-400 flex items-center gap-1.5">
                                <Clock className="h-3 w-3 shrink-0" />
                                <span>Last updated: {formatLocalDateTime(p.updated_at, browserTz)}</span>
                              </div>
                            </div>

                            <div className="flex items-center justify-between pt-3 border-t border-white/[0.07]">
                              <Button variant="primary" size="xs" onClick={() => onOpenProject(p.id)}>
                                Open Project
                              </Button>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  title="Rename project"
                                  onClick={() => {
                                    setRenamingProj(p);
                                    setRenameVal(p.name);
                                  }}
                                  className="p-1.5 rounded-lg text-slate-400 hover:bg-white/[0.08] hover:text-white"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Delete project"
                                  onClick={() => setDeletingProj(p)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-500/20 hover:text-rose-400"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        </SurfaceCard>
                      );
                    })}
                    {pagedProjects.length === 0 && (
                      <SurfaceCard className="col-span-full p-10 text-center space-y-3">
                        <FolderKanban className="h-8 w-8 text-slate-500 mx-auto" />
                        <p className="text-sm font-medium text-slate-300">No projects found</p>
                        <p className="text-xs text-slate-500">
                          Try clearing your search filter or create a new Java or Python project.
                        </p>
                      </SurfaceCard>
                    )}
                  </div>

                  {totalProjPages > 1 && (
                    <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
                      <span>
                        Page {projectsPage} of {totalProjPages}
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          size="xs"
                          disabled={projectsPage <= 1}
                          onClick={() => setProjectsPage((p) => Math.max(1, p - 1))}
                        >
                          Previous
                        </Button>
                        <Button
                          variant="secondary"
                          size="xs"
                          disabled={projectsPage >= totalProjPages}
                          onClick={() => setProjectsPage((p) => Math.min(totalProjPages, p + 1))}
                        >
                          Next
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* SAVED FILES & FOLDERS */}
              {tab === "files" && (
                <div className="space-y-5 animate-fade-in">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold text-white tracking-tight">Saved Files &amp; Folders</h2>
                      <p className="text-xs text-slate-400">
                        Browse all {pluralize(data.saved_files.length, "file")} and{" "}
                        {pluralize(data.saved_folders.length, "folder")} across your projects.
                      </p>
                    </div>
                    <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1 text-xs">
                      <button
                        type="button"
                        onClick={() => setFilesSubTab("files")}
                        className={`px-3 py-1 rounded-lg font-medium transition ${
                          filesSubTab === "files" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
                        }`}
                      >
                        Saved Files ({data.saved_files.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setFilesSubTab("folders")}
                        className={`px-3 py-1 rounded-lg font-medium transition ${
                          filesSubTab === "folders" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
                        }`}
                      >
                        Folders ({data.saved_folders.length})
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <div className="relative flex-1">
                      <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-slate-500" />
                      <input
                        type="text"
                        placeholder="Search by file name, folder path, or project..."
                        value={filesSearch}
                        onChange={(e) => setFilesSearch(e.target.value)}
                        className="w-full rounded-xl border border-white/10 bg-white/[0.03] pl-10 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                    <select
                      value={filesProjectFilter}
                      onChange={(e) => setFilesProjectFilter(e.target.value)}
                      className="rounded-xl border border-white/10 bg-[#0f131d] px-3 py-2 text-xs text-slate-200 focus:outline-none"
                    >
                      <option value="all">All Projects</option>
                      {data.projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={filesSortBy}
                      onChange={(e) => setFilesSortBy(e.target.value as "hierarchy" | "name" | "updated")}
                      className="rounded-xl border border-white/10 bg-[#0f131d] px-3 py-2 text-xs text-slate-200 focus:outline-none"
                    >
                      <option value="hierarchy">Folder Order (A–Z)</option>
                      <option value="name">Name (A–Z)</option>
                      <option value="updated">Recently Modified</option>
                    </select>
                  </div>

                  {filesSubTab === "files" ? (
                    <SurfaceCard className="overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-white/[0.02] text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/[0.07]">
                            <tr>
                              <th className="px-4 py-3 font-semibold">File Name</th>
                              <th className="px-4 py-3 font-semibold">Type</th>
                              <th className="px-4 py-3 font-semibold">Parent Project</th>
                              <th className="px-4 py-3 font-semibold">Folder Path</th>
                              <th className="px-4 py-3 font-semibold">Last Modified</th>
                              <th className="px-4 py-3 font-semibold text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.06]">
                            {filteredFiles.map((f) => (
                              <tr key={f.id} className="hover:bg-white/[0.02] transition">
                                <td className="px-4 py-3 font-medium text-white whitespace-nowrap">
                                  <div className="flex items-center gap-2">
                                    <FileCode2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                                    <span>{f.name}</span>
                                    <span className="text-[10px] text-slate-500 font-normal shrink-0">
                                      ({formatBytes(f.size_bytes)})
                                    </span>
                                  </div>
                                </td>
                                <td className="px-4 py-3 whitespace-nowrap">
                                  <Badge tone={f.file_type === "JAVA" ? "amber" : f.file_type === "PY" ? "cyan" : "slate"}>
                                    {f.file_type}
                                  </Badge>
                                </td>
                                <td className="px-4 py-3 text-slate-200 whitespace-nowrap">{f.project_name}</td>
                                <td className="px-4 py-3 font-mono text-[11px] text-slate-400">
                                  {f.folder_path ? `${f.folder_path}/` : "Project root (/)"}
                                </td>
                                <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                                  {formatLocalDateTime(f.updated_at, browserTz)}
                                </td>
                                <td className="px-4 py-3 text-right whitespace-nowrap">
                                  <Button variant="secondary" size="xs" onClick={() => onOpenProject(f.project_id)}>
                                    Open Project
                                  </Button>
                                </td>
                              </tr>
                            ))}
                            {filteredFiles.length === 0 && (
                              <tr>
                                <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                                  No saved files match your filter.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </SurfaceCard>
                  ) : (
                    <SurfaceCard className="overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-white/[0.02] text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/[0.07]">
                            <tr>
                              <th className="px-4 py-3 font-semibold">Folder Name</th>
                              <th className="px-4 py-3 font-semibold">Folder Path</th>
                              <th className="px-4 py-3 font-semibold">Parent Project</th>
                              <th className="px-4 py-3 font-semibold">Updated</th>
                              <th className="px-4 py-3 font-semibold text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.06]">
                            {filteredFolders.map((d) => {
                              const depth = Math.min(4, Math.max(0, d.path.split("/").filter(Boolean).length - 1));
                              return (
                                <tr key={d.id} className="hover:bg-white/[0.02] transition">
                                  <td className="px-4 py-3 font-medium text-white whitespace-nowrap">
                                    <div
                                      className="flex items-center gap-2"
                                      style={filesSortBy === "hierarchy" && depth > 0 ? { paddingLeft: `${depth * 18}px` } : undefined}
                                    >
                                      {filesSortBy === "hierarchy" && depth > 0 && (
                                        <span className="text-slate-600 select-none font-mono text-[11px]">└</span>
                                      )}
                                      <Folder className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                                      <span>{d.name}</span>
                                    </div>
                                  </td>
                                  <td className="px-4 py-3 font-mono text-[11px] text-slate-400">{d.path}/</td>
                                  <td className="px-4 py-3 text-slate-200 whitespace-nowrap">
                                  <span className="mr-2">{d.project_name}</span>
                                  <Badge tone={d.project_language === "java" ? "amber" : "cyan"}>
                                    {d.project_language.toUpperCase()}
                                  </Badge>
                                </td>
                                <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                                  {formatLocalDateTime(d.updated_at, browserTz)}
                                </td>
                                <td className="px-4 py-3 text-right whitespace-nowrap">
                                  <Button variant="secondary" size="xs" onClick={() => onOpenProject(d.project_id)}>
                                    Open Project
                                  </Button>
                                </td>
                              </tr>
                              );
                            })}
                            {filteredFolders.length === 0 && (
                              <tr>
                                <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                                  No folders created yet.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </SurfaceCard>
                  )}
                </div>
              )}

              {/* CODING ACTIVITY & READABLE TIMELINE */}
              {tab === "activity" && (
                <div className="space-y-5 animate-fade-in">
                  <CodingHeatmap
                    activity={data.coding_activity}
                    onChangePeriod={(p) => setPeriod(p)}
                    loading={periodLoading}
                  />

                  <SurfaceCard className="p-6 space-y-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-bold text-white">Activity Timeline</h2>
                        <p className="text-xs text-slate-400">
                          A clear history of your sign-ins, projects, saved files, and code runs ({data.total_activity_count} events).
                        </p>
                      </div>
                    </div>

                    <div className="relative pl-6 space-y-4 before:absolute before:left-[13px] before:top-2 before:bottom-2 before:w-px before:bg-white/10">
                      {data.recent_activity.map((a) => {
                        const meta = formatActivityItem(a.action, a.details, a.status);
                        return (
                          <div key={a.id} className="relative flex items-start justify-between gap-4">
                            <div
                              className={`absolute -left-6 mt-0.5 flex h-7 w-7 items-center justify-center rounded-full border ${meta.tone}`}
                            >
                              {meta.icon}
                            </div>
                            <div className="pl-3 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-semibold text-white">{meta.title}</span>
                                {meta.statusLabel && (
                                  <Badge tone={meta.statusLabel === "Failed" ? "rose" : "emerald"}>
                                    {meta.statusLabel}
                                  </Badge>
                                )}
                              </div>
                              <div className="text-xs text-slate-300 mt-0.5">{meta.description}</div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {formatLocalDateTime(a.created_at, browserTz)}
                              </div>
                            </div>
                            <span className="text-[11px] text-slate-400 shrink-0 whitespace-nowrap">
                              {formatRelativeTime(a.created_at)}
                            </span>
                          </div>
                        );
                      })}
                      {data.recent_activity.length === 0 && (
                        <p className="text-xs text-slate-500 py-4">No activity recorded yet.</p>
                      )}
                    </div>

                    {totalActivityPages > 1 && (
                      <div className="flex items-center justify-between pt-3 border-t border-white/[0.07] text-xs text-slate-400">
                        <span>
                          Page {activityPage} of {totalActivityPages}
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            variant="secondary"
                            size="xs"
                            disabled={activityPage <= 1}
                            onClick={() => setActivityPage((p) => Math.max(1, p - 1))}
                          >
                            Previous
                          </Button>
                          <Button
                            variant="secondary"
                            size="xs"
                            disabled={activityPage >= totalActivityPages}
                            onClick={() => setActivityPage((p) => Math.min(totalActivityPages, p + 1))}
                          >
                            Next
                          </Button>
                        </div>
                      </div>
                    )}
                  </SurfaceCard>
                </div>
              )}

              {/* ACCOUNT SETTINGS */}
              {tab === "settings" && (
                <div className="space-y-5 animate-fade-in">
                  <SurfaceCard className="p-6">
                    <form onSubmit={handleSaveProfile} className="space-y-5">
                      <div className="flex items-center justify-between">
                        <div>
                          <h2 className="text-base font-bold text-white">Personal Information</h2>
                          <p className="text-xs text-slate-400">Update your profile details and avatar.</p>
                        </div>
                        <Avatar name={editName || data.user.name} src={editAvatar || data.user.avatar_url} size="md" />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs text-slate-400 mb-1.5">Full Name</label>
                          <input
                            type="text"
                            required
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1.5">Username</label>
                          <input
                            type="text"
                            required
                            value={editUsername}
                            onChange={(e) => setEditUsername(e.target.value)}
                            className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1.5">Profession / Bio</label>
                          <input
                            type="text"
                            value={editProfession}
                            onChange={(e) => setEditProfession(e.target.value)}
                            className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1.5">Avatar URL or Upload</label>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              placeholder="https://..."
                              value={editAvatar}
                              onChange={(e) => setEditAvatar(e.target.value)}
                              className="flex-1 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                            />
                            <label className="cursor-pointer rounded-xl border border-white/10 bg-white/[0.06] hover:bg-white/[0.1] px-3 py-2 text-xs text-slate-200 flex items-center">
                              Upload
                              <input type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
                            </label>
                          </div>
                        </div>
                      </div>

                      <Button type="submit" variant="primary" size="sm" disabled={savingProfile}>
                        {savingProfile ? "Saving..." : "Save Profile"}
                      </Button>
                    </form>
                  </SurfaceCard>

                  <SurfaceCard className="p-6 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Mail className="h-4 w-4 text-indigo-400" />
                        <h3 className="text-sm font-semibold text-white">Email Verification</h3>
                      </div>
                      {data.user.email_verified ? (
                        <Badge tone="emerald">Verified</Badge>
                      ) : (
                        <Button variant="primary" size="xs" onClick={handleResendVerification}>
                          Send Verification Link
                        </Button>
                      )}
                    </div>
                    <p className="text-xs text-slate-400">
                      Registered email: <span className="text-slate-200">{data.user.email}</span>
                    </p>
                    {!data.user.email_verified && (
                      <form onSubmit={handleVerifyToken} className="flex gap-2 pt-1">
                        <input
                          type="text"
                          required
                          placeholder="Paste verification token"
                          value={verifyTokenInput}
                          onChange={(e) => setVerifyTokenInput(e.target.value)}
                          className="flex-1 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white focus:outline-none"
                        />
                        <Button type="submit" variant="secondary" size="sm">
                          Verify
                        </Button>
                      </form>
                    )}
                  </SurfaceCard>

                  <SurfaceCard className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h3 className="text-sm font-semibold text-white">IDE Preferences</h3>
                      <p className="text-xs text-slate-400">Customize theme and editor font size.</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <Button variant="secondary" size="sm" onClick={onToggleTheme}>
                        Theme: {isDark ? "Obsidian Dark" : "Light"}
                      </Button>
                      <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] px-2 py-1 text-xs">
                        <button
                          type="button"
                          onClick={() => onChangeFontSize(Math.max(11, fontSize - 1))}
                          className="px-1.5 hover:text-white"
                        >
                          A-
                        </button>
                        <span className="px-1 font-mono text-indigo-300">{fontSize}px</span>
                        <button
                          type="button"
                          onClick={() => onChangeFontSize(Math.min(22, fontSize + 1))}
                          className="px-1.5 hover:text-white"
                        >
                          A+
                        </button>
                      </div>
                    </div>
                  </SurfaceCard>
                </div>
              )}

              {/* SECURITY & SESSIONS */}
              {tab === "security" && (
                <div className="space-y-5 animate-fade-in">
                  <SurfaceCard className="p-6">
                    <form onSubmit={handleChangePassword} className="space-y-4">
                      <div className="flex items-center gap-2">
                        <KeyRound className="h-4 w-4 text-indigo-400" />
                        <h2 className="text-sm font-bold text-white">Change Password</h2>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="password"
                          required
                          placeholder="Current password"
                          value={curPw}
                          onChange={(e) => setCurPw(e.target.value)}
                          className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                        />
                        <input
                          type="password"
                          required
                          minLength={8}
                          placeholder="New password (min 8 chars)"
                          value={newPw}
                          onChange={(e) => setNewPw(e.target.value)}
                          className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                        />
                      </div>
                      {newPw && (
                        <div className="grid grid-cols-4 gap-1.5 max-w-xs">
                          {[1, 2, 3, 4].map((i) => (
                            <div
                              key={i}
                              className={`h-1 rounded-full ${pwStrength.score >= i ? pwStrength.color : "bg-white/10"}`}
                            />
                          ))}
                        </div>
                      )}
                      <Button type="submit" variant="primary" size="sm">
                        Update Password
                      </Button>
                    </form>
                  </SurfaceCard>

                  <SurfaceCard className="p-6 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Monitor className="h-4 w-4 text-cyan-400" />
                        <h3 className="text-sm font-bold text-white">Active Sessions</h3>
                      </div>
                      <Badge tone="slate">{data.active_sessions.length} active</Badge>
                    </div>
                    <div className="space-y-2">
                      {data.active_sessions.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 text-xs"
                        >
                          <div className="min-w-0 pr-3">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-200">{summarizeDevice(s.user_agent)}</span>
                              {s.is_current && <Badge tone="emerald">Current Session</Badge>}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              Signed in {formatLocalDateTime(s.created_at, browserTz)} · Last active{" "}
                              {formatRelativeTime(s.last_seen_at)}
                            </div>
                          </div>
                          {!s.is_current && (
                            <Button
                              variant="secondary"
                              size="xs"
                              onClick={() => handleRevokeSession(s.id)}
                              className="hover:border-rose-500/40 hover:text-rose-300"
                            >
                              Sign out
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  </SurfaceCard>

                  <SurfaceCard className="p-6 border-rose-500/30 bg-rose-950/10 space-y-3">
                    <div className="flex items-center gap-2 text-rose-400">
                      <AlertTriangle className="h-4 w-4" />
                      <h3 className="text-sm font-bold">Danger Zone — Delete Account</h3>
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Permanently deletes your account, all projects, files, folders, and sessions. Type{" "}
                      <span className="font-mono text-rose-300">DELETE</span> to confirm.
                    </p>
                    <form onSubmit={handleDeleteAccount} className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="text"
                          required
                          placeholder='Type "DELETE"'
                          value={delConfirm}
                          onChange={(e) => setDelConfirm(e.target.value)}
                          className="rounded-xl border border-rose-500/30 bg-[#07090e] px-3.5 py-2 text-xs text-white focus:outline-none"
                        />
                        {data.user.auth_provider === "email" && (
                          <input
                            type="password"
                            required
                            placeholder="Confirm current password"
                            value={delPassword}
                            onChange={(e) => setDelPassword(e.target.value)}
                            className="rounded-xl border border-rose-500/30 bg-[#07090e] px-3.5 py-2 text-xs text-white focus:outline-none"
                          />
                        )}
                      </div>
                      <Button type="submit" variant="danger" size="sm">
                        Delete My Account Permanently
                      </Button>
                    </form>
                  </SurfaceCard>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Create Project Modal */}
      <ModalShell isOpen={newProjOpen} onClose={() => setNewProjOpen(false)} title="Create New Project">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const nm = newProjName.trim() || `${newProjLang === "java" ? "Java" : "Python"} Project`;
            setNewProjOpen(false);
            setNewProjName("");
            await onCreateProject(nm, newProjLang);
            await loadDashboard({ silent: true });
          }}
          className="space-y-4"
        >
          <input
            autoFocus
            type="text"
            placeholder="Project name (e.g. Java Practice)"
            value={newProjName}
            onChange={(e) => setNewProjName(e.target.value)}
            className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
          />
          <div className="grid grid-cols-2 gap-2">
            {(["python", "java"] as Language[]).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setNewProjLang(l)}
                className={`rounded-xl border py-2.5 text-xs font-semibold transition ${
                  newProjLang === l
                    ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                    : "border-white/10 text-slate-400 hover:text-white"
                }`}
              >
                {l === "python" ? "Python 3" : "Java 21"}
              </button>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setNewProjOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create Project
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* Rename Project Modal */}
      <ModalShell isOpen={Boolean(renamingProj)} onClose={() => setRenamingProj(null)} title="Rename Project">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!renamingProj) return;
            const target = renamingProj;
            setRenamingProj(null);
            if (renameVal.trim() && renameVal.trim() !== target.name) {
              await onRenameProject(target.id, renameVal.trim());
              await loadDashboard({ silent: true });
            }
          }}
          className="space-y-4"
        >
          <input
            autoFocus
            type="text"
            required
            value={renameVal}
            onChange={(e) => setRenameVal(e.target.value)}
            className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setRenamingProj(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Save Name
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* Delete Project Confirmation */}
      <ModalShell
        isOpen={Boolean(deletingProj)}
        onClose={() => setDeletingProj(null)}
        title={`Delete "${deletingProj?.name || ""}"?`}
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-400 leading-relaxed">
            This will permanently delete {pluralize(deletingProj?.file_count ?? 0, "file")} and{" "}
            {pluralize(deletingProj?.folder_count ?? 0, "folder")} from your account.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setDeletingProj(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={async () => {
                if (!deletingProj) return;
                const target = deletingProj;
                setDeletingProj(null);
                await onDeleteProject(target.id);
                await loadDashboard({ silent: true });
              }}
            >
              Delete Project
            </Button>
          </div>
        </div>
      </ModalShell>
    </div>
  );
};
