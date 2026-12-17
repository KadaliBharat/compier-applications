import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Code2,
  Eye,
  FileCode2,
  Folder,
  FolderKanban,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Terminal,
  UserCheck,
  UserX,
  Users,
} from "lucide-react";
import { api } from "../api";
import {
  AdminDashboardData,
  AdminFileContentData,
  AdminProjectNodeItem,
  AdminUserDetailData,
  AdminUserItem,
  User,
  UserRole,
} from "../types";
import {
  detectBrowserTimezone,
  formatActivityItem,
  formatAuditActionLabel,
  formatAuthEventLabel,
  formatLocalDateTime,
  formatRelativeTime,
  summarizeDevice,
} from "../utils/activityLabels";
import { BrandLogo } from "./ui/BrandLogo";
import { Avatar, Badge, Button, ModalShell, Skeleton, SurfaceCard } from "./ui/Primitives";

export type AdminTab = "overview" | "users" | "projects" | "logs" | "analytics";

interface AdminDashboardProps {
  initialTab?: AdminTab;
  currentUser: User;
  onBackToIde: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  initialTab = "overview",
  currentUser,
  onBackToIde,
  onOpenSettings,
  onLogout,
}) => {
  const tz = useMemo(() => detectBrowserTimezone(), []);
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | "user" | "admin">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "disabled">("all");
  const [sortBy, setSortBy] = useState<"created_at" | "name" | "projects" | "last_login" | "last_activity">("created_at");
  const [page, setPage] = useState(1);
  const limit = 25;
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  // Detailed user view modal/panel
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedDetail, setSelectedDetail] = useState<AdminUserDetailData | null>(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [inspectedProjectId, setInspectedProjectId] = useState<string | null>(null);
  const [projectNodes, setProjectNodes] = useState<AdminProjectNodeItem[]>([]);
  const [nodesLoading, setNodesLoading] = useState(false);
  const [inspectedFile, setInspectedFile] = useState<AdminFileContentData | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [logsSubTab, setLogsSubTab] = useState<"auth" | "audit">("auth");

  // Project Overview search filter
  const [projSearch, setProjSearch] = useState("");
  const [projLangFilter, setProjLangFilter] = useState<"all" | "python" | "java">("all");

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminDashboard({
        search: search.trim() || undefined,
        role: roleFilter,
        account_status: statusFilter,
        sort_by: sortBy,
        page,
        limit,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Admin Dashboard");
    } finally {
      setLoading(false);
    }
  }, [search, roleFilter, statusFilter, sortBy, page]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadAdminData();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [loadAdminData]);

  const flash = (msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => setStatusMsg((cur) => (cur === msg ? null : cur)), 3500);
  };

  const openUserDetail = async (userId: string) => {
    setDetailModalOpen(true);
    setDetailLoading(true);
    setSelectedDetail(null);
    setInspectedProjectId(null);
    setProjectNodes([]);
    setInspectedFile(null);
    try {
      const res = await api.getAdminUserDetails(userId);
      setSelectedDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load user details");
      setDetailModalOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleInspectProject = async (userId: string, projectId: string) => {
    if (inspectedProjectId === projectId) {
      setInspectedProjectId(null);
      setProjectNodes([]);
      setInspectedFile(null);
      return;
    }
    setInspectedProjectId(projectId);
    setInspectedFile(null);
    setNodesLoading(true);
    try {
      const nodes = await api.inspectAdminProjectNodes(userId, projectId);
      setProjectNodes(nodes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to inspect project files");
    } finally {
      setNodesLoading(false);
    }
  };

  const handleViewSupportFile = async (userId: string, projectId: string, nodeId: string) => {
    setFileLoading(true);
    try {
      const content = await api.inspectAdminFileContent(userId, projectId, nodeId);
      setInspectedFile(content);
      const refreshed = await api.getAdminUserDetails(userId);
      setSelectedDetail(refreshed);
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to read file content");
    } finally {
      setFileLoading(false);
    }
  };

  const handleAdminSecurityAction = async (
    actionFn: () => Promise<{ message: string; user: AdminUserItem }>
  ) => {
    if (!selectedDetail) return;
    setSecurityBusy(true);
    setError(null);
    try {
      const res = await actionFn();
      flash(res.message);
      const refreshed = await api.getAdminUserDetails(selectedDetail.user.id);
      setSelectedDetail(refreshed);
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Security action failed");
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleToggleActive = async (target: AdminUserItem) => {
    setBusyUserId(target.id);
    setError(null);
    try {
      const updated = await api.updateAdminUser(target.id, { is_active: !target.is_active });
      flash(`@${updated.username} is now ${updated.is_active ? "Active" : "Disabled"}.`);
      await loadAdminData();
      if (selectedDetail?.user.id === target.id) {
        const refreshed = await api.getAdminUserDetails(target.id);
        setSelectedDetail(refreshed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update account status");
    } finally {
      setBusyUserId(null);
    }
  };

  const handleChangeRole = async (target: AdminUserItem, nextRole: UserRole) => {
    setBusyUserId(target.id);
    setError(null);
    try {
      const updated = await api.updateAdminUser(target.id, { role: nextRole });
      flash(`@${updated.username} role changed to ${updated.role.toUpperCase()}.`);
      await loadAdminData();
      if (selectedDetail?.user.id === target.id) {
        const refreshed = await api.getAdminUserDetails(target.id);
        setSelectedDetail(refreshed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user role");
    } finally {
      setBusyUserId(null);
    }
  };

  const filteredPlatformProjects = useMemo(() => {
    if (!data) return [];
    const q = projSearch.trim().toLowerCase();
    return data.projects_overview.filter(
      (p) =>
        (projLangFilter === "all" || p.language === projLangFilter) &&
        (!q ||
          p.name.toLowerCase().includes(q) ||
          p.owner_name.toLowerCase().includes(q) ||
          p.owner_username.toLowerCase().includes(q))
    );
  }, [data, projSearch, projLangFilter]);

  const maxSeriesDay = useMemo(() => {
    if (!data?.execution_series?.length) return 1;
    return Math.max(1, ...data.execution_series.map((b) => b.python_count + b.java_count));
  }, [data]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total_users_matching / limit)) : 1;

  const navItems: { id: AdminTab; label: string; icon: React.ReactNode }[] = [
    { id: "overview", label: "Admin Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: "users", label: "User Management", icon: <Users className="h-4 w-4" /> },
    { id: "projects", label: "Project Overview", icon: <FolderKanban className="h-4 w-4" /> },
    { id: "logs", label: "Login & Activity Logs", icon: <KeyRound className="h-4 w-4" /> },
    { id: "analytics", label: "Platform Analytics", icon: <BarChart3 className="h-4 w-4" /> },
  ];

  return (
    <div className="min-h-screen bg-[#07090e] text-slate-100 flex flex-col">
      {/* Admin Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#0b0e15]/95 backdrop-blur-md px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="secondary" size="sm" onClick={onBackToIde}>
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Open IDE Workspace</span>
          </Button>
          <div className="h-5 w-px bg-white/10 hidden sm:block" />
          <div className="hidden sm:flex items-center gap-2">
            <BrandLogo size="sm" />
            <span className="text-xs text-slate-400">/ Admin Dashboard</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden md:flex items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-2.5 py-1.5 text-xs">
            <Avatar name={currentUser.name} src={currentUser.avatar_url} size="xs" />
            <span className="font-medium text-slate-100 max-w-[140px] truncate">{currentUser.name}</span>
            <span className="text-slate-500">|</span>
            <span className="rounded-md bg-amber-500/20 border border-amber-500/40 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-amber-300">
              ADMIN
            </span>
          </div>

          <Button variant="secondary" size="sm" onClick={onOpenSettings}>
            <Settings className="h-3.5 w-3.5 text-cyan-400" />
            <span className="hidden sm:inline">Account Settings</span>
          </Button>
          <Button variant="secondary" size="sm" onClick={loadAdminData} title="Refresh metrics">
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

      <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex flex-col lg:flex-row gap-6">
        {/* Admin Sidebar Navigation */}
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
                      ? "bg-gradient-to-r from-amber-600/80 to-indigo-600/90 text-white shadow-glow"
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
              onClick={onOpenSettings}
              className="hidden lg:flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium text-slate-400 hover:bg-white/[0.05] hover:text-slate-100 transition-all"
            >
              <Settings className="h-4 w-4 text-cyan-400" />
              <span>Account Settings</span>
            </button>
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

        {/* Main Content */}
        <main className="flex-1 min-w-0 space-y-5">
          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-300 flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {statusMsg && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {!data && loading ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                {[1, 2, 3, 4, 5].map((i) => (
                  <Skeleton key={i} className="h-28" />
                ))}
              </div>
              <Skeleton className="h-80 w-full" />
            </div>
          ) : data ? (
            <>
              {/* OVERVIEW TAB */}
              {tab === "overview" && (
                <div className="space-y-5 animate-fade-in">
                  <div className="relative overflow-hidden rounded-3xl border border-amber-500/20 bg-gradient-to-br from-amber-950/35 via-[#0e1320] to-indigo-950/40 p-6 shadow-2xl">
                    <div className="bg-dev-grid absolute inset-0 opacity-35 pointer-events-none" />
                    <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="inline-flex items-center gap-2">
                          <Badge tone="amber">
                            <Shield className="h-3 w-3" /> Administrator Console
                          </Badge>
                        </div>
                        <h1 className="text-2xl font-bold text-white tracking-tight">
                          Platform Administration &amp; Analytics
                        </h1>
                        <p className="text-xs text-slate-400">
                          Monitor registered accounts, login history, saved projects, and Java/Python sandbox executions.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button variant="secondary" size="sm" onClick={() => setTab("users")}>
                          <Users className="h-3.5 w-3.5 text-indigo-400" />
                          Manage Users
                        </Button>
                        <Button variant="primary" size="sm" onClick={onBackToIde}>
                          <Code2 className="h-3.5 w-3.5" />
                          IDE Workspace
                        </Button>
                      </div>
                    </div>
                  </div>

                  {/* Platform KPI Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
                    <button type="button" onClick={() => setTab("users")} className="text-left focus:outline-none">
                      <SurfaceCard hover className="p-4 h-full">
                        <div className="flex items-center justify-between text-slate-400 mb-2">
                          <span className="text-[11px] font-medium uppercase tracking-wider">Registered Users</span>
                          <Users className="h-4 w-4 text-indigo-400" />
                        </div>
                        <div className="text-2xl font-bold text-white">{data.stats.total_users}</div>
                        <div className="mt-1 text-[11px] text-slate-400">
                          {data.stats.admin_users} admin · {data.stats.total_users - data.stats.admin_users} standard
                        </div>
                      </SurfaceCard>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setStatusFilter("active");
                        setTab("users");
                      }}
                      className="text-left focus:outline-none"
                    >
                      <SurfaceCard hover className="p-4 h-full">
                        <div className="flex items-center justify-between text-slate-400 mb-2">
                          <span className="text-[11px] font-medium uppercase tracking-wider">Active Users</span>
                          <UserCheck className="h-4 w-4 text-emerald-400" />
                        </div>
                        <div className="text-2xl font-bold text-emerald-300">{data.stats.active_users}</div>
                        <div className="mt-1 text-[11px] text-slate-400">Enabled accounts</div>
                      </SurfaceCard>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setStatusFilter("disabled");
                        setTab("users");
                      }}
                      className="text-left focus:outline-none"
                    >
                      <SurfaceCard hover className="p-4 h-full">
                        <div className="flex items-center justify-between text-slate-400 mb-2">
                          <span className="text-[11px] font-medium uppercase tracking-wider">Disabled Users</span>
                          <UserX className="h-4 w-4 text-rose-400" />
                        </div>
                        <div className="text-2xl font-bold text-rose-300">{data.stats.disabled_users}</div>
                        <div className="mt-1 text-[11px] text-slate-400">Deactivated accounts</div>
                      </SurfaceCard>
                    </button>

                    <button type="button" onClick={() => setTab("projects")} className="text-left focus:outline-none">
                      <SurfaceCard hover className="p-4 h-full">
                        <div className="flex items-center justify-between text-slate-400 mb-2">
                          <span className="text-[11px] font-medium uppercase tracking-wider">Total Projects</span>
                          <FolderKanban className="h-4 w-4 text-cyan-400" />
                        </div>
                        <div className="text-2xl font-bold text-white">{data.stats.total_projects}</div>
                        <div className="mt-1 text-[11px] text-slate-400">
                          {data.stats.python_projects} Python · {data.stats.java_projects} Java
                        </div>
                      </SurfaceCard>
                    </button>

                    <button type="button" onClick={() => setTab("projects")} className="text-left focus:outline-none">
                      <SurfaceCard hover className="p-4 h-full">
                        <div className="flex items-center justify-between text-slate-400 mb-2">
                          <span className="text-[11px] font-medium uppercase tracking-wider">Saved Files</span>
                          <FileCode2 className="h-4 w-4 text-violet-400" />
                        </div>
                        <div className="text-2xl font-bold text-white">{data.stats.total_files}</div>
                        <div className="mt-1 text-[11px] text-slate-400">Across user projects</div>
                      </SurfaceCard>
                    </button>

                    <button
                      type="button"
                      onClick={() => setTab("analytics")}
                      className="text-left focus:outline-none"
                    >
                      <SurfaceCard hover className="p-4 h-full">
                        <div className="flex items-center justify-between text-slate-400 mb-2">
                          <span className="text-[11px] font-medium uppercase tracking-wider">Code Runs</span>
                          <Terminal className="h-4 w-4 text-amber-400" />
                        </div>
                        <div className="text-2xl font-bold text-white">{data.stats.total_executions}</div>
                        <div className="mt-1 text-[11px] text-slate-400">
                          Py {data.stats.python_executions} · Java {data.stats.java_executions} · 24h: {data.stats.executions_last_24h}
                        </div>
                      </SurfaceCard>
                    </button>
                  </div>

                  {/* Quick Summary Panels */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <SurfaceCard className="p-5">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-semibold text-white">Recent Registrations</h3>
                        <button
                          type="button"
                          onClick={() => setTab("users")}
                          className="text-xs text-indigo-400 hover:text-indigo-300"
                        >
                          All users →
                        </button>
                      </div>
                      <div className="space-y-2">
                        {data.recent_registrations.map((u) => (
                          <div
                            key={u.id}
                            className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-xs"
                          >
                            <div className="min-w-0 pr-2">
                              <div className="font-medium text-white truncate">
                                {u.name} <span className="text-slate-400 font-normal">(@{u.username})</span>
                              </div>
                              <div className="text-[11px] text-slate-400 truncate">{u.email || "—"}</div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <Badge tone={u.role === "admin" ? "amber" : "cyan"}>{u.role.toUpperCase()}</Badge>
                              <Button variant="secondary" size="xs" onClick={() => openUserDetail(u.id)}>
                                Details
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </SurfaceCard>

                    <SurfaceCard className="p-5">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-semibold text-white">Latest Login Activity</h3>
                        <button
                          type="button"
                          onClick={() => setTab("logs")}
                          className="text-xs text-indigo-400 hover:text-indigo-300"
                        >
                          Full logs →
                        </button>
                      </div>
                      <div className="space-y-2">
                        {data.recent_auth_events.slice(0, 6).map((ev) => (
                          <div
                            key={ev.id}
                            className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-xs"
                          >
                            <div className="min-w-0 pr-2">
                              <div className="font-medium text-white truncate">
                                {formatAuthEventLabel(ev.event_type)} · {ev.email || ev.username || "Unknown"}
                              </div>
                              <div className="text-[11px] text-slate-400 truncate">
                                {summarizeDevice(ev.user_agent)} · {formatLocalDateTime(ev.created_at, tz)}
                              </div>
                            </div>
                            <Badge tone={ev.success ? "emerald" : "rose"}>
                              {ev.success ? "Successful" : "Failed"}
                            </Badge>
                          </div>
                        ))}
                        {data.recent_auth_events.length === 0 && (
                          <p className="text-xs text-slate-500 py-8 text-center">
                            Login history not available before tracking was enabled.
                          </p>
                        )}
                      </div>
                    </SurfaceCard>
                  </div>
                </div>
              )}

              {/* USER MANAGEMENT TAB */}
              {tab === "users" && (
                <SurfaceCard className="overflow-hidden animate-fade-in">
                  <div className="p-4 sm:p-5 border-b border-white/[0.07] space-y-3">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-semibold text-white">User Management</h2>
                        <p className="text-xs text-slate-400">
                          Click any user to inspect their projects, recent activity, and full login history.
                        </p>
                      </div>
                      <span className="text-xs text-slate-400">{data.total_users_matching} matching users</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={search}
                          onChange={(e) => {
                            setSearch(e.target.value);
                            setPage(1);
                          }}
                          placeholder="Search name, @username, or email..."
                          className="w-full rounded-xl border border-white/10 bg-white/[0.03] pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                        />
                      </div>

                      <select
                        value={roleFilter}
                        onChange={(e) => {
                          setRoleFilter(e.target.value as "all" | "user" | "admin");
                          setPage(1);
                        }}
                        className="rounded-xl border border-white/10 bg-[#101521] px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none"
                      >
                        <option value="all">All Roles</option>
                        <option value="user">USER</option>
                        <option value="admin">ADMIN</option>
                      </select>

                      <select
                        value={statusFilter}
                        onChange={(e) => {
                          setStatusFilter(e.target.value as "all" | "active" | "disabled");
                          setPage(1);
                        }}
                        className="rounded-xl border border-white/10 bg-[#101521] px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none"
                      >
                        <option value="all">All Status</option>
                        <option value="active">Active</option>
                        <option value="disabled">Disabled</option>
                      </select>

                      <select
                        value={sortBy}
                        onChange={(e) =>
                          setSortBy(
                            e.target.value as "created_at" | "name" | "projects" | "last_login" | "last_activity"
                          )
                        }
                        className="rounded-xl border border-white/10 bg-[#101521] px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none"
                      >
                        <option value="created_at">Sort: Newest Registered</option>
                        <option value="last_login">Sort: Last Login</option>
                        <option value="last_activity">Sort: Last Activity</option>
                        <option value="projects">Sort: Most Projects</option>
                        <option value="name">Sort: Name (A-Z)</option>
                      </select>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-white/[0.02] text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/[0.07]">
                        <tr>
                          <th className="px-4 py-3 font-semibold">User</th>
                          <th className="px-4 py-3 font-semibold">Email</th>
                          <th className="px-4 py-3 font-semibold">Role &amp; Status</th>
                          <th className="px-4 py-3 font-semibold">Registered</th>
                          <th className="px-4 py-3 font-semibold">Last Login</th>
                          <th className="px-4 py-3 font-semibold">Last Activity</th>
                          <th className="px-4 py-3 font-semibold">Projects</th>
                          <th className="px-4 py-3 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {data.users.map((u) => {
                          const isSelf = u.id === currentUser.id;
                          const isBusy = busyUserId === u.id;
                          return (
                            <tr key={u.id} className="hover:bg-white/[0.02] transition">
                              <td className="px-4 py-3">
                                <button
                                  type="button"
                                  onClick={() => openUserDetail(u.id)}
                                  className="flex items-center gap-2.5 text-left group"
                                >
                                  <Avatar name={u.name} size="sm" />
                                  <div>
                                    <div className="font-medium text-white group-hover:text-indigo-300 transition flex items-center gap-1">
                                      {u.name}
                                      {isSelf && <span className="text-[10px] text-indigo-400">(You)</span>}
                                    </div>
                                    <div className="text-[11px] text-slate-400">@{u.username}</div>
                                  </div>
                                </button>
                              </td>
                              <td className="px-4 py-3 text-slate-200">
                                <div>{u.email || "—"}</div>
                                <div className="text-[10px] text-slate-500 capitalize">
                                  {u.auth_provider} · {u.email_verified ? "Verified" : "Unverified"}
                                </div>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <Badge tone={u.role === "admin" ? "amber" : "cyan"}>
                                    {u.role.toUpperCase()}
                                  </Badge>
                                  <Badge tone={u.is_active ? "emerald" : "rose"}>
                                    {u.is_active ? "Active" : "Disabled"}
                                  </Badge>
                                  {u.password_reset_pending && (
                                    <Badge tone="amber">Reset Pending</Badge>
                                  )}
                                  {u.must_change_password && (
                                    <Badge tone="rose">Pw Update Req</Badge>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                                {formatLocalDateTime(u.created_at, tz)}
                              </td>
                              <td className="px-4 py-3 text-slate-300 whitespace-nowrap">
                                {u.last_login_at ? formatLocalDateTime(u.last_login_at, tz) : "Not recorded yet"}
                              </td>
                              <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                                {u.last_activity_at ? formatRelativeTime(u.last_activity_at) : "—"}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <div className="font-semibold text-white">
                                  {u.project_count} projects · {u.file_count} files
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  {u.java_projects} Java · {u.python_projects} Python
                                </div>
                              </td>
                              <td className="px-4 py-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openUserDetail(u.id)}
                                    title="View details & login history"
                                    className="rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.1] px-2 py-1 text-[11px] text-slate-200 inline-flex items-center gap-1"
                                  >
                                    <Eye className="h-3 w-3" />
                                    View
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSelf || isBusy}
                                    onClick={() => handleToggleActive(u)}
                                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-40 disabled:cursor-not-allowed ${
                                      u.is_active
                                        ? "border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
                                        : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                                    }`}
                                  >
                                    {u.is_active ? "Deactivate" : "Activate"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSelf || isBusy}
                                    onClick={() => handleChangeRole(u, u.role === "admin" ? "user" : "admin")}
                                    className="rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] px-2 py-1 text-[11px] text-slate-200 transition disabled:opacity-40 disabled:cursor-not-allowed"
                                  >
                                    {u.role === "admin" ? "Set User" : "Set Admin"}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {data.users.length === 0 && (
                          <tr>
                            <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                              No users match the selected filters.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {totalPages > 1 && (
                    <div className="p-4 border-t border-white/[0.07] flex items-center justify-between text-xs text-slate-400">
                      <span>
                        Page {page} of {totalPages}
                      </span>
                      <div className="flex gap-2">
                        <Button variant="secondary" size="xs" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                          Previous
                        </Button>
                        <Button
                          variant="secondary"
                          size="xs"
                          disabled={page >= totalPages}
                          onClick={() => setPage((p) => p + 1)}
                        >
                          Next
                        </Button>
                      </div>
                    </div>
                  )}
                </SurfaceCard>
              )}

              {/* PROJECT OVERVIEW TAB */}
              {tab === "projects" && (
                <SurfaceCard className="overflow-hidden animate-fade-in">
                  <div className="p-4 sm:p-5 border-b border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-white">Platform Project Overview</h2>
                      <p className="text-xs text-slate-400">
                        {data.stats.total_projects} total projects ({data.stats.python_projects} Python,{" "}
                        {data.stats.java_projects} Java).
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="relative">
                        <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={projSearch}
                          onChange={(e) => setProjSearch(e.target.value)}
                          placeholder="Search project or owner..."
                          className="rounded-xl border border-white/10 bg-white/[0.03] pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none w-52"
                        />
                      </div>
                      <select
                        value={projLangFilter}
                        onChange={(e) => setProjLangFilter(e.target.value as "all" | "python" | "java")}
                        className="rounded-xl border border-white/10 bg-[#101521] px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none"
                      >
                        <option value="all">All Languages</option>
                        <option value="python">Python</option>
                        <option value="java">Java</option>
                      </select>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-white/[0.02] text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/[0.07]">
                        <tr>
                          <th className="px-4 py-3 font-semibold">Project Name</th>
                          <th className="px-4 py-3 font-semibold">Language</th>
                          <th className="px-4 py-3 font-semibold">Owner</th>
                          <th className="px-4 py-3 font-semibold">Files / Folders</th>
                          <th className="px-4 py-3 font-semibold">Last Updated</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {filteredPlatformProjects.map((p) => (
                          <tr key={p.id} className="hover:bg-white/[0.02]">
                            <td className="px-4 py-3 font-medium text-white">{p.name}</td>
                            <td className="px-4 py-3">
                              <Badge tone={p.language === "java" ? "amber" : "cyan"}>
                                {p.language.toUpperCase()}
                              </Badge>
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => openUserDetail(p.owner_id)}
                                className="text-indigo-300 hover:underline"
                              >
                                {p.owner_name} (@{p.owner_username})
                              </button>
                            </td>
                            <td className="px-4 py-3 text-slate-300">
                              {p.file_count} files · {p.folder_count} folders
                            </td>
                            <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                              {formatLocalDateTime(p.updated_at, tz)}
                            </td>
                          </tr>
                        ))}
                        {filteredPlatformProjects.length === 0 && (
                          <tr>
                            <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                              No matching projects found.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </SurfaceCard>
              )}

              {/* LOGIN & ACTIVITY LOGS TAB */}
              {tab === "logs" && (
                <SurfaceCard className="overflow-hidden animate-fade-in">
                  <div className="p-4 sm:p-5 border-b border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-white">
                        {logsSubTab === "auth"
                          ? "Login & Authentication History"
                          : "Administrator Action Audit Trail"}
                      </h2>
                      <p className="text-xs text-slate-400">
                        {logsSubTab === "auth"
                          ? "Successful logins, failed sign-in attempts, and logouts. Passwords and tokens are never stored."
                          : "Audited administrative actions including logins, user views, role/status updates, security controls, and support file inspections."}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1 text-xs shrink-0">
                      <button
                        type="button"
                        onClick={() => setLogsSubTab("auth")}
                        className={`px-3 py-1 rounded-lg font-medium transition ${
                          logsSubTab === "auth" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
                        }`}
                      >
                        Login History ({data.recent_auth_events.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setLogsSubTab("audit")}
                        className={`px-3 py-1 rounded-lg font-medium transition ${
                          logsSubTab === "audit" ? "bg-amber-600 text-white" : "text-slate-400 hover:text-white"
                        }`}
                      >
                        Admin Audit ({data.audit_logs.length})
                      </button>
                    </div>
                  </div>
                  {logsSubTab === "auth" ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-white/[0.02] text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/[0.07]">
                          <tr>
                            <th className="px-4 py-3 font-semibold">Date &amp; Time</th>
                            <th className="px-4 py-3 font-semibold">Event</th>
                            <th className="px-4 py-3 font-semibold">Account</th>
                            <th className="px-4 py-3 font-semibold">Device / Browser</th>
                            <th className="px-4 py-3 font-semibold">Source IP</th>
                            <th className="px-4 py-3 font-semibold">Result</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {data.recent_auth_events.map((ev) => (
                            <tr key={ev.id} className="hover:bg-white/[0.02]">
                              <td className="px-4 py-3 text-slate-300 whitespace-nowrap">
                                {formatLocalDateTime(ev.created_at, tz)}
                              </td>
                              <td className="px-4 py-3 font-medium text-white">
                                {formatAuthEventLabel(ev.event_type)}
                              </td>
                              <td className="px-4 py-3 text-slate-300">
                                {ev.email || ev.username || "—"}
                                {ev.failure_reason && (
                                  <div className="text-[10px] text-rose-400">{ev.failure_reason}</div>
                                )}
                              </td>
                              <td className="px-4 py-3 text-slate-300">{summarizeDevice(ev.user_agent)}</td>
                              <td className="px-4 py-3 font-mono text-[11px] text-slate-400">{ev.ip_address}</td>
                              <td className="px-4 py-3">
                                <Badge tone={ev.success ? "emerald" : "rose"}>
                                  {ev.success ? "Successful" : "Failed"}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                          {data.recent_auth_events.length === 0 && (
                            <tr>
                              <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                                Login history not available before tracking was enabled.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-white/[0.02] text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/[0.07]">
                          <tr>
                            <th className="px-4 py-3 font-semibold">Date &amp; Time</th>
                            <th className="px-4 py-3 font-semibold">Administrator</th>
                            <th className="px-4 py-3 font-semibold">Action</th>
                            <th className="px-4 py-3 font-semibold">Affected User</th>
                            <th className="px-4 py-3 font-semibold">Details</th>
                            <th className="px-4 py-3 font-semibold">Result</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {data.audit_logs.map((al) => (
                            <tr key={al.id} className="hover:bg-white/[0.02]">
                              <td className="px-4 py-3 text-slate-300 whitespace-nowrap">
                                {formatLocalDateTime(al.created_at, tz)}
                              </td>
                              <td className="px-4 py-3 text-amber-300 font-medium whitespace-nowrap">
                                {al.admin_username ? `@${al.admin_username}` : "System"}
                              </td>
                              <td className="px-4 py-3 font-medium text-white whitespace-nowrap">
                                {formatAuditActionLabel(al.action)}
                              </td>
                              <td className="px-4 py-3 text-slate-300 whitespace-nowrap">
                                {al.target_username ? `@${al.target_username}` : "—"}
                              </td>
                              <td className="px-4 py-3 text-slate-400 max-w-md">
                                <div>{al.details}</div>
                                <div className="text-[10px] text-slate-500 font-mono">IP: {al.ip_address}</div>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <Badge tone={al.result === "failed" ? "rose" : "emerald"}>
                                  {al.result === "failed" ? "Failed" : "Success"}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                          {data.audit_logs.length === 0 && (
                            <tr>
                              <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                                No administrative audit events recorded yet.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </SurfaceCard>
              )}

              {/* PLATFORM ANALYTICS TAB */}
              {tab === "analytics" && (
                <div className="space-y-5 animate-fade-in">
                  <SurfaceCard className="p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-semibold text-white">14-Day Platform Code Executions</h2>
                        <p className="text-xs text-slate-400">
                          Python 3 ({data.stats.python_executions} runs) and Java 21 ({data.stats.java_executions} runs) across all workspaces.
                        </p>
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        <Badge tone="cyan">Python: {data.stats.python_executions}</Badge>
                        <Badge tone="amber">Java: {data.stats.java_executions}</Badge>
                        <Badge tone="rose">Non-zero exits: {data.stats.failed_executions}</Badge>
                      </div>
                    </div>

                    <div className="h-36 flex items-end justify-between gap-1.5 pt-4">
                      {data.execution_series.map((b) => {
                        const total = b.python_count + b.java_count;
                        const pct = total === 0 ? 6 : Math.max(14, Math.round((total / maxSeriesDay) * 100));
                        return (
                          <div key={b.date} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                            <span className="text-[10px] text-slate-400 tabular-nums">{total > 0 ? total : ""}</span>
                            <div className="w-full max-w-[32px] flex-1 flex items-end">
                              <div
                                style={{ height: `${pct}%` }}
                                title={`${b.date}: ${total} runs (Python ${b.python_count}, Java ${b.java_count})`}
                                className={`w-full rounded-t-md ${
                                  total > 0
                                    ? "bg-gradient-to-t from-amber-500 to-indigo-500"
                                    : "bg-white/[0.06]"
                                }`}
                              />
                            </div>
                            <span className="text-[9px] text-slate-500 truncate max-w-full">{b.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </SurfaceCard>

                  <SurfaceCard className="p-5">
                    <h3 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
                      <Activity className="h-4 w-4 text-emerald-400" /> Recent Compiler Executions
                    </h3>
                    <div className="space-y-2">
                      {data.recent_executions.map((ex) => (
                        <div
                          key={ex.id}
                          className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Badge tone={ex.language === "java" ? "amber" : "cyan"}>
                              {ex.language.toUpperCase()}
                            </Badge>
                            <span className="text-slate-200 truncate">
                              {ex.username ? `@${ex.username}` : "Guest"}
                            </span>
                            <span className="text-[10px] uppercase text-slate-500">{ex.mode}</span>
                            <span className="text-[10px] text-slate-500">
                              {formatLocalDateTime(ex.created_at, tz)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Badge tone={ex.exit_code === 0 ? "emerald" : "rose"}>
                              {ex.outcome === "infra_error" ? "Infra error" : `exit ${ex.exit_code}`}
                            </Badge>
                            <span className="text-[11px] text-slate-400 font-mono">{ex.duration_ms}ms</span>
                          </div>
                        </div>
                      ))}
                      {data.recent_executions.length === 0 && (
                        <p className="py-8 text-center text-xs text-slate-500">No executions recorded yet.</p>
                      )}
                    </div>
                  </SurfaceCard>
                </div>
              )}
            </>
          ) : null}
        </main>
      </div>

      {/* User Account Detail & Login History Modal */}
      <ModalShell
        isOpen={detailModalOpen}
        onClose={() => setDetailModalOpen(false)}
        title={selectedDetail ? `Account Details — ${selectedDetail.user.name}` : "Loading account..."}
        maxWidth="max-w-4xl"
      >
        {detailLoading || !selectedDetail ? (
          <div className="space-y-3 py-4">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-44 w-full" />
          </div>
        ) : (
          <div className="space-y-5 max-h-[75vh] overflow-y-auto pr-1">
            {/* User Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.02] p-4">
              <div className="flex items-center gap-3">
                <Avatar name={selectedDetail.user.name} size="md" />
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-white">{selectedDetail.user.name}</span>
                    <Badge tone={selectedDetail.user.role === "admin" ? "amber" : "cyan"}>
                      {selectedDetail.user.role.toUpperCase()}
                    </Badge>
                    <Badge tone={selectedDetail.user.is_active ? "emerald" : "rose"}>
                      {selectedDetail.user.is_active ? "Active" : "Disabled"}
                    </Badge>
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    @{selectedDetail.user.username} · {selectedDetail.user.email || "No email"}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Registered: {formatLocalDateTime(selectedDetail.user.created_at, tz)} · Last login:{" "}
                    {selectedDetail.user.last_login_at
                      ? formatLocalDateTime(selectedDetail.user.last_login_at, tz)
                      : "Not recorded yet"}
                  </div>
                </div>
              </div>

              {selectedDetail.user.id !== currentUser.id && (
                <div className="flex items-center gap-2">
                  <Button
                    variant={selectedDetail.user.is_active ? "danger" : "emerald"}
                    size="xs"
                    disabled={busyUserId === selectedDetail.user.id}
                    onClick={() => handleToggleActive(selectedDetail.user)}
                  >
                    {selectedDetail.user.is_active ? "Deactivate" : "Activate"}
                  </Button>
                </div>
              )}
            </div>

            {/* Login History Table */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Login History
              </h4>
              {!selectedDetail.has_login_history ? (
                <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 text-xs text-slate-400">
                  Login history not available before tracking was enabled.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-white/10">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-white/[0.03] text-[10px] uppercase tracking-wider text-slate-400 border-b border-white/[0.07]">
                      <tr>
                        <th className="px-3 py-2">Date &amp; Time</th>
                        <th className="px-3 py-2">Event</th>
                        <th className="px-3 py-2">Device / Browser</th>
                        <th className="px-3 py-2">Source IP</th>
                        <th className="px-3 py-2">Result</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {selectedDetail.login_history.map((ev) => (
                        <tr key={ev.id}>
                          <td className="px-3 py-2 text-slate-300 whitespace-nowrap">
                            {formatLocalDateTime(ev.created_at, tz)}
                          </td>
                          <td className="px-3 py-2 font-medium text-white">
                            {formatAuthEventLabel(ev.event_type)}
                          </td>
                          <td className="px-3 py-2 text-slate-300">{summarizeDevice(ev.user_agent)}</td>
                          <td className="px-3 py-2 font-mono text-[11px] text-slate-400">{ev.ip_address}</td>
                          <td className="px-3 py-2">
                            <Badge tone={ev.success ? "emerald" : "rose"}>
                              {ev.success ? "Successful" : "Failed"}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Account Password Security & Session Controls (Never reveals passwords) */}
            <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-cyan-400" /> Account Security &amp; Password Controls
                </h4>
                <span className="text-[10px] text-slate-500">
                  Stored securely with one-way bcrypt hashing · passwords are never revealed
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-2.5">
                  <div className="text-[10px] text-slate-500">Password Updated</div>
                  <div className="font-medium text-slate-200 mt-0.5">
                    {selectedDetail.user.password_changed_at
                      ? formatLocalDateTime(selectedDetail.user.password_changed_at, tz)
                      : "Not recorded"}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-2.5">
                  <div className="text-[10px] text-slate-500">Reset Email Pending</div>
                  <div className="font-medium text-slate-200 mt-0.5">
                    {selectedDetail.user.password_reset_pending ? "Yes (active token)" : "No"}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-2.5">
                  <div className="text-[10px] text-slate-500">Next-Login Change</div>
                  <div className="font-medium text-slate-200 mt-0.5">
                    {selectedDetail.user.must_change_password ? "Required" : "Not required"}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-2.5">
                  <div className="text-[10px] text-slate-500">Active Sessions</div>
                  <div className="font-medium text-slate-200 mt-0.5">
                    {selectedDetail.user.active_session_count} device(s)
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={securityBusy || !selectedDetail.user.email}
                  onClick={() =>
                    handleAdminSecurityAction(() =>
                      api.triggerAdminPasswordReset(selectedDetail.user.id)
                    )
                  }
                >
                  <Mail className="h-3.5 w-3.5 text-cyan-400" />
                  Trigger Password Reset Email
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={securityBusy}
                  onClick={() =>
                    handleAdminSecurityAction(() =>
                      api.forceAdminPasswordChange(
                        selectedDetail.user.id,
                        !selectedDetail.user.must_change_password
                      )
                    )
                  }
                >
                  <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                  {selectedDetail.user.must_change_password
                    ? "Clear Forced Pw Change"
                    : "Require Pw Change on Next Login"}
                </Button>
                {selectedDetail.user.id !== currentUser.id && (
                  <Button
                    variant="danger"
                    size="xs"
                    disabled={securityBusy || selectedDetail.user.active_session_count === 0}
                    onClick={() =>
                      handleAdminSecurityAction(() =>
                        api.revokeAdminUserSessions(selectedDetail.user.id)
                      )
                    }
                  >
                    Revoke Active Sessions
                  </Button>
                )}
              </div>
            </div>

            {/* User Projects & Administrative File Inspection */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Projects &amp; Files ({selectedDetail.projects.length} projects · {selectedDetail.user.file_count} files)
                </h4>
                <span className="text-[10px] text-slate-500">Support inspection actions are audit-logged</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {selectedDetail.projects.map((p) => (
                  <div
                    key={p.id}
                    className={`rounded-xl border px-3 py-2 text-xs flex items-center justify-between transition ${
                      inspectedProjectId === p.id
                        ? "border-indigo-500/50 bg-indigo-500/[0.07]"
                        : "border-white/[0.07] bg-white/[0.02]"
                    }`}
                  >
                    <div className="min-w-0 pr-2">
                      <div className="font-semibold text-white truncate">{p.name}</div>
                      <div className="text-[11px] text-slate-400">
                        {p.language.toUpperCase()} · {p.file_count} files · {p.folder_count} folders ·{" "}
                        {formatRelativeTime(p.updated_at)}
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => handleInspectProject(selectedDetail.user.id, p.id)}
                    >
                      {inspectedProjectId === p.id ? "Hide Files" : "Inspect Files"}
                    </Button>
                  </div>
                ))}
                {selectedDetail.projects.length === 0 && (
                  <p className="text-xs text-slate-500">No saved projects.</p>
                )}
              </div>

              {inspectedProjectId && (
                <div className="rounded-xl border border-indigo-500/25 bg-[#090d16] p-3 space-y-2.5">
                  <div className="text-[11px] font-semibold text-indigo-300">
                    Project Structure (Read-Only Support View)
                  </div>
                  {nodesLoading ? (
                    <Skeleton className="h-20 w-full" />
                  ) : (
                    <div className="max-h-48 overflow-y-auto divide-y divide-white/[0.05] text-xs">
                      {projectNodes.map((n) => (
                        <div key={n.id} className="py-1.5 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {n.is_folder ? (
                              <Folder className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                            ) : (
                              <FileCode2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                            )}
                            <span className="font-mono text-[11px] text-slate-200 truncate">
                              {n.path}
                              {n.is_folder ? "/" : ""}
                            </span>
                            {!n.is_folder && (
                              <span className="text-[10px] text-slate-500 shrink-0">
                                ({n.size_bytes} B)
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[10px] text-slate-500 hidden sm:inline">
                              {formatLocalDateTime(n.updated_at, tz)}
                            </span>
                            {!n.is_folder && (
                              <Button
                                variant="secondary"
                                size="xs"
                                disabled={fileLoading}
                                onClick={() =>
                                  handleViewSupportFile(
                                    selectedDetail.user.id,
                                    inspectedProjectId,
                                    n.id
                                  )
                                }
                              >
                                <Eye className="h-3 w-3" />
                                View Code
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                      {projectNodes.length === 0 && (
                        <p className="text-xs text-slate-500 py-2">No files or folders in this project.</p>
                      )}
                    </div>
                  )}

                  {inspectedFile && (
                    <div className="rounded-xl border border-white/10 bg-[#05070c] overflow-hidden">
                      <div className="px-3 py-2 border-b border-white/[0.07] flex items-center justify-between text-[11px] text-slate-300">
                        <span className="font-mono">
                          {inspectedFile.project_name} / {inspectedFile.path} ({inspectedFile.size_bytes} B)
                        </span>
                        <button
                          type="button"
                          onClick={() => setInspectedFile(null)}
                          className="text-slate-400 hover:text-white"
                        >
                          Close
                        </button>
                      </div>
                      <pre className="p-3 font-mono text-[11px] leading-relaxed text-slate-200 max-h-60 overflow-auto whitespace-pre-wrap break-words">
                        {inspectedFile.content || "(empty file)"}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Recent Account Activity */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Recent Account Activity
              </h4>
              <div className="space-y-1.5">
                {selectedDetail.recent_activity.slice(0, 12).map((a) => {
                  const meta = formatActivityItem(a.action, a.details, a.status);
                  return (
                    <div
                      key={a.id}
                      className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 pr-3">
                        <span className="font-medium text-white">{meta.title}: </span>
                        <span className="text-slate-300">{meta.description}</span>
                      </div>
                      <span className="text-[10px] text-slate-500 shrink-0">
                        {formatLocalDateTime(a.created_at, tz)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
};
