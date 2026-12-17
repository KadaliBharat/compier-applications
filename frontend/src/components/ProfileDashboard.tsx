import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  Code2,
  FolderKanban,
  KeyRound,
  LogOut,
  Mail,
  Pencil,
  Plus,
  Search,
  Shield,
  Trash2,
  User as UserIcon,
  AlertTriangle,
  Clock,
  FileCode2,
  Folder,
  RefreshCw,
} from "lucide-react";
import { api } from "../api";
import { DashboardData, Language, ProjectSummary, User } from "../types";

export type DashboardTab = "overview" | "projects" | "activity" | "settings" | "security";

interface ProfileDashboardProps {
  initialTab?: DashboardTab;
  onBackToIde: () => void;
  onOpenProject: (projectId: string) => void;
  onCreateProject: (name: string, language: Language) => Promise<void>;
  onRenameProject: (projectId: string, newName: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onUserUpdated: (user: User) => void;
  onLogout: () => void;
  onAccountDeleted: () => void;
}

function formatDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export const ProfileDashboard: React.FC<ProfileDashboardProps> = ({
  initialTab = "overview",
  onBackToIde,
  onOpenProject,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
  onUserUpdated,
  onLogout,
  onAccountDeleted,
}) => {
  const [tab, setTab] = useState<DashboardTab>(initialTab);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Projects filters
  const [search, setSearch] = useState("");
  const [langFilter, setLangFilter] = useState<"all" | Language>("all");
  const [sortBy, setSortBy] = useState<"updated" | "created" | "name">("updated");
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

  const loadDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getDashboard();
      setData(res);
      setEditName(res.user.name);
      setEditUsername(res.user.username);
      setEditProfession(res.user.profession || "");
      setEditAvatar(res.user.avatar_url || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, []);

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
      await loadDashboard();
      flash("Profile updated successfully.");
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
      if (typeof reader.result === "string") {
        setEditAvatar(reader.result);
      }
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
      await loadDashboard();
      flash("Password updated and other sessions revoked.");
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
      setError(err instanceof Error ? err.message : "Failed to send verification");
    }
  };

  const handleVerifyToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.verifyEmail(verifyTokenInput.trim());
      setVerifyTokenInput("");
      await loadDashboard();
      flash("Email verified!");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    try {
      await api.revokeSession(sessionId);
      await loadDashboard();
      flash("Session revoked.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke session");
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
    { id: "overview", label: "Overview", icon: <UserIcon className="h-4 w-4" /> },
    { id: "projects", label: "My Projects", icon: <FolderKanban className="h-4 w-4" /> },
    { id: "activity", label: "Recent Activity", icon: <Activity className="h-4 w-4" /> },
    { id: "settings", label: "Account Settings", icon: <Pencil className="h-4 w-4" /> },
    { id: "security", label: "Security & Sessions", icon: <Shield className="h-4 w-4" /> },
  ];

  return (
    <div className="min-h-screen bg-[#080d1a] text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="border-b border-slate-800 bg-[#0d1323] px-4 sm:px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackToIde}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to IDE
          </button>
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Code2 className="h-4 w-4" />
            </div>
            <span className="font-bold text-sm tracking-tight">Codz Profile Dashboard</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadDashboard}
            title="Refresh dashboard stats"
            className="p-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-rose-950/50 hover:border-rose-500/40 px-3 py-1.5 text-xs font-medium text-slate-200 hover:text-rose-300 transition"
          >
            <LogOut className="h-3.5 w-3.5" />
            Logout
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 flex flex-col md:flex-row gap-6">
        {/* Sidebar Navigation */}
        <aside className="w-full md:w-56 shrink-0 space-y-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`w-full flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium transition ${
                tab === item.id
                  ? "bg-blue-600 text-white shadow-lg shadow-blue-600/20"
                  : "text-slate-400 hover:bg-slate-900 hover:text-slate-100"
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </aside>

        {/* Panel Body */}
        <main className="flex-1 min-w-0 space-y-5">
          {error && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-300">
              {error}
            </div>
          )}
          {statusMsg && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {statusMsg}
            </div>
          )}

          {loading || !data ? (
            <div className="rounded-2xl border border-slate-800 bg-[#0d1323] p-8 text-center text-sm text-slate-400">
              Loading your dashboard...
            </div>
          ) : (
            <>
              {/* OVERVIEW TAB */}
              {tab === "overview" && (
                <div className="space-y-5">
                  {/* Profile Header Card */}
                  <div className="rounded-2xl border border-slate-800 bg-[#0d1323] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      {data.user.avatar_url ? (
                        <img
                          src={data.user.avatar_url}
                          alt={data.user.name}
                          className="h-16 w-16 rounded-2xl object-cover border border-slate-700"
                        />
                      ) : (
                        <div className="h-16 w-16 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center text-xl font-bold text-white shadow-lg">
                          {getInitials(data.user.name)}
                        </div>
                      )}
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h1 className="text-xl font-bold text-white">{data.user.name}</h1>
                          <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] text-slate-300">
                            @{data.user.username}
                          </span>
                          {data.user.email_verified ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[11px] text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" /> Verified
                            </span>
                          ) : (
                            <span className="rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[11px] text-amber-300">
                              Email Unverified
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-400 mt-1">
                          {data.user.email || "No email"} · {data.user.profession || "Developer"} · Auth:{" "}
                          <span className="uppercase">{data.user.auth_provider}</span>
                        </p>
                        <p className="text-[11px] text-slate-500 mt-1">
                          Joined {formatDate(data.user.created_at)}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setTab("settings")}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 px-4 py-2 text-xs font-medium text-white self-start sm:self-center"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit Profile
                    </button>
                  </div>

                  {/* Real Database Stats Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                    {[
                      { label: "Total Projects", value: data.stats.total_projects, color: "text-blue-400" },
                      { label: "Java Projects", value: data.stats.java_projects, color: "text-orange-400" },
                      { label: "Python Projects", value: data.stats.python_projects, color: "text-sky-400" },
                      { label: "Saved Files", value: data.stats.total_files, color: "text-emerald-400" },
                      { label: "Saved Folders", value: data.stats.total_folders, color: "text-amber-400" },
                    ].map((s) => (
                      <div key={s.label} className="rounded-2xl border border-slate-800 bg-[#0d1323] p-4">
                        <div className="text-[11px] text-slate-400">{s.label}</div>
                        <div className={`text-2xl font-bold mt-1 ${s.color}`}>{s.value}</div>
                      </div>
                    ))}
                  </div>

                  {/* Recent Projects & Recent Activity split */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    <div className="rounded-2xl border border-slate-800 bg-[#0d1323] p-5">
                      <div className="flex items-center justify-between mb-3">
                        <h2 className="text-sm font-semibold text-white">Recent Projects</h2>
                        <button
                          type="button"
                          onClick={() => setTab("projects")}
                          className="text-xs text-blue-400 hover:text-blue-300"
                        >
                          View all
                        </button>
                      </div>
                      <div className="space-y-2">
                        {data.projects.slice(0, 5).map((p) => (
                          <div
                            key={p.id}
                            className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-900/50 px-3.5 py-2.5"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                    p.language === "java"
                                      ? "bg-orange-500/20 text-orange-400"
                                      : "bg-sky-500/20 text-sky-400"
                                  }`}
                                >
                                  {p.language.toUpperCase()}
                                </span>
                                <span className="text-xs font-medium text-white truncate">{p.name}</span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {p.file_count} files · {p.folder_count} folders · Updated {formatDate(p.updated_at)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => onOpenProject(p.id)}
                              className="rounded-lg bg-blue-600 hover:bg-blue-500 px-2.5 py-1 text-[11px] font-medium text-white shrink-0"
                            >
                              Open
                            </button>
                          </div>
                        ))}
                        {data.projects.length === 0 && (
                          <p className="text-xs text-slate-500 py-4 text-center">No saved projects yet.</p>
                        )}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-slate-800 bg-[#0d1323] p-5">
                      <div className="flex items-center justify-between mb-3">
                        <h2 className="text-sm font-semibold text-white">Recent Activity</h2>
                        <span className="text-[11px] text-slate-500">
                          Last active: {formatDate(data.stats.last_active_at)}
                        </span>
                      </div>
                      <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                        {data.recent_activity.slice(0, 8).map((a) => (
                          <div
                            key={a.id}
                            className="rounded-xl border border-slate-800/70 bg-slate-900/40 px-3 py-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-slate-200">{a.details}</span>
                              <span className="text-[10px] text-slate-500 shrink-0">
                                {formatDate(a.created_at)}
                              </span>
                            </div>
                          </div>
                        ))}
                        {data.recent_activity.length === 0 && (
                          <p className="text-xs text-slate-500 py-4 text-center">No activity logged yet.</p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* MY PROJECTS TAB */}
              {tab === "projects" && (
                <div className="rounded-2xl border border-slate-800 bg-[#0d1323] p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-white">My Cloud Projects</h2>
                      <p className="text-xs text-slate-400">
                        All projects, folders, and files permanently stored in your account.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setNewProjOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 px-3.5 py-2 text-xs font-semibold text-white self-start"
                    >
                      <Plus className="h-4 w-4" />
                      Create New Project
                    </button>
                  </div>

                  {/* Filters */}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                      <input
                        type="text"
                        placeholder="Search projects..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="w-full rounded-xl border border-slate-700 bg-slate-900 pl-9 pr-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <select
                      value={langFilter}
                      onChange={(e) => setLangFilter(e.target.value as "all" | Language)}
                      className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 focus:outline-none"
                    >
                      <option value="all">All Languages</option>
                      <option value="java">Java</option>
                      <option value="python">Python</option>
                    </select>
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as "updated" | "created" | "name")}
                      className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 focus:outline-none"
                    >
                      <option value="updated">Recently Modified</option>
                      <option value="created">Newest Created</option>
                      <option value="name">Name (A-Z)</option>
                    </select>
                  </div>

                  {/* Project Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {filteredProjects.map((p) => (
                      <div
                        key={p.id}
                        className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 flex flex-col justify-between gap-3"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                                p.language === "java"
                                  ? "bg-orange-500/20 text-orange-400"
                                  : "bg-sky-500/20 text-sky-400"
                              }`}
                            >
                              {p.language.toUpperCase()}
                            </span>
                            <span className="text-[11px] text-slate-500 flex items-center gap-1">
                              <Clock className="h-3 w-3" /> {formatDate(p.updated_at)}
                            </span>
                          </div>
                          <h3 className="text-sm font-semibold text-white mt-2 truncate">{p.name}</h3>
                          <div className="flex items-center gap-3 mt-1.5 text-[11px] text-slate-400">
                            <span className="flex items-center gap-1">
                              <FileCode2 className="h-3.5 w-3.5 text-emerald-400" /> {p.file_count} files
                            </span>
                            <span className="flex items-center gap-1">
                              <Folder className="h-3.5 w-3.5 text-amber-400" /> {p.folder_count} folders
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-1">
                            Created {formatDate(p.created_at)}
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-slate-800">
                          <button
                            type="button"
                            onClick={() => onOpenProject(p.id)}
                            className="rounded-lg bg-blue-600 hover:bg-blue-500 px-3 py-1.5 text-xs font-medium text-white"
                          >
                            Open Project
                          </button>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingProj(p);
                                setRenameVal(p.name);
                              }}
                              title="Rename project"
                              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingProj(p)}
                              title="Delete project"
                              className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-500/20 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                    {filteredProjects.length === 0 && (
                      <div className="col-span-full text-center py-8 text-xs text-slate-500">
                        No projects match your filter.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ACTIVITY TAB */}
              {tab === "activity" && (
                <div className="rounded-2xl border border-slate-800 bg-[#0d1323] p-5 space-y-3">
                  <h2 className="text-base font-bold text-white">Activity Log</h2>
                  <p className="text-xs text-slate-400">
                    Real actions recorded in SQLite for your account (last 30 events).
                  </p>
                  <div className="space-y-2">
                    {data.recent_activity.map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/50 px-3.5 py-2.5 text-xs"
                      >
                        <div>
                          <span className="inline-block rounded bg-slate-800 px-2 py-0.5 text-[10px] font-mono text-blue-300 mr-2">
                            {a.action}
                          </span>
                          <span className="text-slate-200">{a.details}</span>
                        </div>
                        <span className="text-[11px] text-slate-500 shrink-0">{formatDate(a.created_at)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ACCOUNT SETTINGS TAB */}
              {tab === "settings" && (
                <div className="space-y-5">
                  <form
                    onSubmit={handleSaveProfile}
                    className="rounded-2xl border border-slate-800 bg-[#0d1323] p-6 space-y-4"
                  >
                    <h2 className="text-base font-bold text-white">Profile Information</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Full Name</label>
                        <input
                          type="text"
                          required
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Username</label>
                        <input
                          type="text"
                          required
                          value={editUsername}
                          onChange={(e) => setEditUsername(e.target.value)}
                          className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Profession</label>
                        <input
                          type="text"
                          value={editProfession}
                          onChange={(e) => setEditProfession(e.target.value)}
                          className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Avatar URL or Upload Image</label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            placeholder="https://... or upload"
                            value={editAvatar}
                            onChange={(e) => setEditAvatar(e.target.value)}
                            className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
                          />
                          <label className="cursor-pointer rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs text-slate-200 flex items-center">
                            Upload
                            <input type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
                          </label>
                        </div>
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={savingProfile}
                      className="rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-5 py-2 text-xs font-semibold text-white"
                    >
                      {savingProfile ? "Saving..." : "Save Profile Changes"}
                    </button>
                  </form>

                  {/* Email Verification Card */}
                  <div className="rounded-2xl border border-slate-800 bg-[#0d1323] p-6 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Mail className="h-4 w-4 text-blue-400" />
                        <h3 className="text-sm font-semibold text-white">Email Verification</h3>
                      </div>
                      {data.user.email_verified ? (
                        <span className="text-xs text-emerald-400 font-medium">Verified</span>
                      ) : (
                        <button
                          type="button"
                          onClick={handleResendVerification}
                          className="rounded-lg bg-blue-600 hover:bg-blue-500 px-3 py-1.5 text-xs font-medium text-white"
                        >
                          Send Verification Link
                        </button>
                      )}
                    </div>
                    {!data.user.email_verified && (
                      <form onSubmit={handleVerifyToken} className="flex gap-2">
                        <input
                          type="text"
                          required
                          placeholder="Paste verification token"
                          value={verifyTokenInput}
                          onChange={(e) => setVerifyTokenInput(e.target.value)}
                          className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 px-4 py-2 text-xs font-medium text-white"
                        >
                          Verify
                        </button>
                      </form>
                    )}
                  </div>
                </div>
              )}

              {/* SECURITY TAB */}
              {tab === "security" && (
                <div className="space-y-5">
                  {/* Change Password */}
                  <form
                    onSubmit={handleChangePassword}
                    className="rounded-2xl border border-slate-800 bg-[#0d1323] p-6 space-y-3"
                  >
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-blue-400" />
                      <h2 className="text-sm font-bold text-white">Change Password</h2>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="password"
                        required
                        placeholder="Current password"
                        value={curPw}
                        onChange={(e) => setCurPw(e.target.value)}
                        className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:outline-none"
                      />
                      <input
                        type="password"
                        required
                        minLength={8}
                        placeholder="New password (min 8 chars)"
                        value={newPw}
                        onChange={(e) => setNewPw(e.target.value)}
                        className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      className="rounded-xl bg-blue-600 hover:bg-blue-500 px-4 py-2 text-xs font-semibold text-white"
                    >
                      Update Password
                    </button>
                  </form>

                  {/* Active Sessions */}
                  <div className="rounded-2xl border border-slate-800 bg-[#0d1323] p-6 space-y-3">
                    <h3 className="text-sm font-bold text-white">Active Sessions</h3>
                    <div className="space-y-2">
                      {data.active_sessions.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/50 px-3.5 py-2.5 text-xs"
                        >
                          <div className="min-w-0 pr-3">
                            <div className="font-medium text-slate-200 truncate">
                              {s.user_agent} {s.is_current && <span className="text-emerald-400">(Current)</span>}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              IP: {s.ip_address} · Last active {formatDate(s.last_seen_at)}
                            </div>
                          </div>
                          {!s.is_current && (
                            <button
                              type="button"
                              onClick={() => handleRevokeSession(s.id)}
                              className="rounded-lg border border-slate-700 hover:bg-rose-950/50 px-2.5 py-1 text-[11px] text-rose-300 shrink-0"
                            >
                              Revoke
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Delete Account */}
                  <form
                    onSubmit={handleDeleteAccount}
                    className="rounded-2xl border border-rose-500/30 bg-rose-950/10 p-6 space-y-3"
                  >
                    <div className="flex items-center gap-2 text-rose-400">
                      <AlertTriangle className="h-4 w-4" />
                      <h3 className="text-sm font-bold">Delete Account Permanently</h3>
                    </div>
                    <p className="text-xs text-slate-400">
                      This permanently deletes your account, all saved projects, files, and folders. Type{" "}
                      <span className="font-mono text-rose-300">DELETE</span> to confirm.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        required
                        placeholder='Type "DELETE"'
                        value={delConfirm}
                        onChange={(e) => setDelConfirm(e.target.value)}
                        className="rounded-xl border border-rose-500/30 bg-slate-900 px-3 py-2 text-xs text-white focus:outline-none"
                      />
                      {data.user.auth_provider === "email" && (
                        <input
                          type="password"
                          required
                          placeholder="Confirm password"
                          value={delPassword}
                          onChange={(e) => setDelPassword(e.target.value)}
                          className="rounded-xl border border-rose-500/30 bg-slate-900 px-3 py-2 text-xs text-white focus:outline-none"
                        />
                      )}
                    </div>
                    <button
                      type="submit"
                      className="rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 text-xs font-semibold text-white"
                    >
                      Delete My Account
                    </button>
                  </form>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Create New Project Modal */}
      {newProjOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const nm = newProjName.trim() || `${newProjLang.toUpperCase()} Project`;
              setNewProjOpen(false);
              setNewProjName("");
              await onCreateProject(nm, newProjLang);
              await loadDashboard();
            }}
            className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0d1323] p-5 space-y-4"
          >
            <h3 className="text-base font-semibold text-white">New Cloud Project</h3>
            <input
              autoFocus
              type="text"
              placeholder="Project Name"
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
            />
            <div className="grid grid-cols-2 gap-2">
              {(["python", "java"] as Language[]).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setNewProjLang(l)}
                  className={`rounded-xl border py-2 text-xs font-semibold ${
                    newProjLang === l
                      ? "border-blue-500 bg-blue-600/20 text-blue-400"
                      : "border-slate-700 text-slate-400"
                  }`}
                >
                  {l === "python" ? "Python 3" : "Java 21"}
                </button>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewProjOpen(false)}
                className="px-3 py-1.5 text-xs text-slate-400"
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

      {/* Rename Project Modal */}
      {renamingProj && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const target = renamingProj;
              setRenamingProj(null);
              if (renameVal.trim() && renameVal.trim() !== target.name) {
                await onRenameProject(target.id, renameVal.trim());
                await loadDashboard();
              }
            }}
            className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0d1323] p-5 space-y-4"
          >
            <h3 className="text-base font-semibold text-white">Rename Project</h3>
            <input
              autoFocus
              type="text"
              required
              value={renameVal}
              onChange={(e) => setRenameVal(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRenamingProj(null)} className="px-3 py-1.5 text-xs text-slate-400">
                Cancel
              </button>
              <button type="submit" className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingProj && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-rose-500/30 bg-[#0d1323] p-5 space-y-4">
            <h3 className="text-base font-semibold text-white">Delete "{deletingProj.name}"?</h3>
            <p className="text-xs text-slate-400">
              This will permanently remove {deletingProj.file_count} files and {deletingProj.folder_count} folders.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeletingProj(null)} className="px-3 py-1.5 text-xs text-slate-400">
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = deletingProj;
                  setDeletingProj(null);
                  await onDeleteProject(target.id);
                  await loadDashboard();
                }}
                className="rounded-lg bg-rose-600 hover:bg-rose-500 px-4 py-1.5 text-xs font-semibold text-white"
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
