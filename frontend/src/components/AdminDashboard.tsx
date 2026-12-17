import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  Code2,
  FolderKanban,
  LogOut,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Terminal,
  UserCheck,
  UserCog,
  UserX,
  Users,
} from "lucide-react";
import { api } from "../api";
import { AdminDashboardData, AdminUserItem, User, UserRole } from "../types";
import { BrandLogo } from "./ui/BrandLogo";
import { Avatar, Badge, Button, Skeleton, SurfaceCard } from "./ui/Primitives";

interface AdminDashboardProps {
  currentUser: User;
  onBackToIde: () => void;
  onOpenProfile: () => void;
  onLogout: () => void;
}

function formatDate(iso?: string | null): string {
  if (!iso) return "—";
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso);
  const d = new Date(hasTz ? iso : `${iso}Z`);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  currentUser,
  onBackToIde,
  onOpenProfile,
  onLogout,
}) => {
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | "user" | "admin">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "disabled">("all");
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminDashboard({
        search: search.trim() || undefined,
        role: roleFilter,
        account_status: statusFilter,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin dashboard");
    } finally {
      setLoading(false);
    }
  }, [search, roleFilter, statusFilter]);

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

  const handleToggleActive = async (target: AdminUserItem) => {
    setBusyUserId(target.id);
    setError(null);
    try {
      const updated = await api.updateAdminUser(target.id, { is_active: !target.is_active });
      flash(`@${updated.username} is now ${updated.is_active ? "Active" : "Disabled"}.`);
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user status");
    } finally {
      setBusyUserId(null);
    }
  };

  const handleChangeRole = async (target: AdminUserItem, nextRole: UserRole) => {
    setBusyUserId(target.id);
    setError(null);
    try {
      const updated = await api.updateAdminUser(target.id, { role: nextRole });
      flash(`@${updated.username} role set to ${updated.role.toUpperCase()}.`);
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user role");
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#07090e] text-slate-100 flex flex-col">
      {/* Admin Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#0b0e15]/95 backdrop-blur-md px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="secondary" size="sm" onClick={onBackToIde}>
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Workspace</span>
          </Button>
          <div className="h-5 w-px bg-white/10 hidden sm:block" />
          <div className="hidden sm:flex items-center gap-2">
            <BrandLogo size="sm" />
            <span className="text-xs text-slate-400">/ Admin Dashboard</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenProfile}
            className="hidden md:flex items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] hover:bg-amber-500/[0.12] px-2.5 py-1.5 text-xs transition"
          >
            <Avatar name={currentUser.name} src={currentUser.avatar_url} size="xs" />
            <span className="font-medium text-slate-100 max-w-[140px] truncate">{currentUser.name}</span>
            <span className="text-slate-500">|</span>
            <span className="rounded-md bg-amber-500/20 border border-amber-500/40 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-amber-300">
              ADMIN
            </span>
          </button>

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

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Hero Header */}
        <div className="relative overflow-hidden rounded-3xl border border-amber-500/20 bg-gradient-to-br from-amber-950/35 via-[#0e1320] to-indigo-950/40 p-6 shadow-2xl">
          <div className="bg-dev-grid absolute inset-0 opacity-35 pointer-events-none" />
          <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2">
                <Badge tone="amber">
                  <Shield className="h-3 w-3" /> Administrator Control Center
                </Badge>
                <Badge tone="emerald">RBAC Enforced</Badge>
              </div>
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Platform Users, Projects &amp; Compiler Telemetry
              </h1>
              <p className="text-xs text-slate-400">
                Manage registered accounts, monitor Python 3 &amp; Java 21 sandbox runs, and review platform totals.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button variant="secondary" size="sm" onClick={onOpenProfile}>
                <UserCog className="h-3.5 w-3.5 text-indigo-400" />
                My Profile Settings
              </Button>
              <Button variant="primary" size="sm" onClick={onBackToIde}>
                <Code2 className="h-3.5 w-3.5" />
                Open IDE
              </Button>
            </div>
          </div>
        </div>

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
            {/* KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
              <SurfaceCard className="p-4 hover:border-indigo-500/40 transition">
                <div className="flex items-center justify-between text-slate-400 mb-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider">Total Users</span>
                  <Users className="h-4 w-4 text-indigo-400" />
                </div>
                <div className="text-2xl font-bold text-white">{data.stats.total_users}</div>
                <div className="mt-1 text-[11px] text-slate-400">
                  {data.stats.admin_users} admin · {data.stats.total_users - data.stats.admin_users} standard
                </div>
              </SurfaceCard>

              <SurfaceCard className="p-4 hover:border-emerald-500/40 transition">
                <div className="flex items-center justify-between text-slate-400 mb-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider">Active Users</span>
                  <UserCheck className="h-4 w-4 text-emerald-400" />
                </div>
                <div className="text-2xl font-bold text-emerald-300">{data.stats.active_users}</div>
                <div className="mt-1 text-[11px] text-slate-400">Enabled accounts</div>
              </SurfaceCard>

              <SurfaceCard className="p-4 hover:border-rose-500/40 transition">
                <div className="flex items-center justify-between text-slate-400 mb-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider">Disabled</span>
                  <UserX className="h-4 w-4 text-rose-400" />
                </div>
                <div className="text-2xl font-bold text-rose-300">{data.stats.disabled_users}</div>
                <div className="mt-1 text-[11px] text-slate-400">Deactivated accounts</div>
              </SurfaceCard>

              <SurfaceCard className="p-4 hover:border-cyan-500/40 transition">
                <div className="flex items-center justify-between text-slate-400 mb-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider">Cloud Projects</span>
                  <FolderKanban className="h-4 w-4 text-cyan-400" />
                </div>
                <div className="text-2xl font-bold text-white">{data.stats.total_projects}</div>
                <div className="mt-1 text-[11px] text-slate-400">
                  {data.stats.python_projects} Python · {data.stats.java_projects} Java
                </div>
              </SurfaceCard>

              <SurfaceCard className="p-4 col-span-2 lg:col-span-1 hover:border-amber-500/40 transition">
                <div className="flex items-center justify-between text-slate-400 mb-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider">Compiler Runs</span>
                  <Terminal className="h-4 w-4 text-amber-400" />
                </div>
                <div className="text-2xl font-bold text-white">{data.stats.total_executions}</div>
                <div className="mt-1 text-[11px] text-slate-400">
                  Py {data.stats.python_executions} · Java {data.stats.java_executions} · 24h: {data.stats.executions_last_24h}
                </div>
              </SurfaceCard>
            </div>

            {/* User Management Table */}
            <SurfaceCard className="overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-white/[0.07] flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-white">User Management</h2>
                  <p className="text-xs text-slate-400">
                    Search, filter, activate/deactivate accounts, or assign roles. Passwords and tokens are never shown.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search name, @user, email..."
                      className="rounded-xl border border-white/10 bg-white/[0.03] pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none w-56"
                    />
                  </div>

                  <select
                    value={roleFilter}
                    onChange={(e) => setRoleFilter(e.target.value as "all" | "user" | "admin")}
                    className="rounded-xl border border-white/10 bg-[#101521] px-2.5 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="all">All Roles</option>
                    <option value="user">User</option>
                    <option value="admin">Admin</option>
                  </select>

                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as "all" | "active" | "disabled")}
                    className="rounded-xl border border-white/10 bg-[#101521] px-2.5 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="all">All Status</option>
                    <option value="active">Active</option>
                    <option value="disabled">Disabled</option>
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-white/[0.02] text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/[0.07]">
                    <tr>
                      <th className="px-4 py-3 font-semibold">User</th>
                      <th className="px-4 py-3 font-semibold">Email &amp; Auth</th>
                      <th className="px-4 py-3 font-semibold">Registered</th>
                      <th className="px-4 py-3 font-semibold">Projects / Runs</th>
                      <th className="px-4 py-3 font-semibold">Role</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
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
                            <div className="flex items-center gap-2.5">
                              <Avatar name={u.name} size="sm" />
                              <div>
                                <div className="font-medium text-white flex items-center gap-1.5">
                                  {u.name}
                                  {isSelf && (
                                    <span className="text-[10px] text-indigo-400 font-normal">(You)</span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-400">@{u.username}</div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="text-slate-200">{u.email || "—"}</div>
                            <div className="text-[10px] text-slate-400 capitalize">
                              {u.auth_provider} · {u.email_verified ? "Verified" : "Unverified"}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-400 whitespace-nowrap">{formatDate(u.created_at)}</td>
                          <td className="px-4 py-3 text-slate-300 whitespace-nowrap">
                            {u.project_count} proj · {u.execution_count} runs
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={u.role === "admin" ? "amber" : "cyan"}>
                              {u.role.toUpperCase()}
                            </Badge>
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={u.is_active ? "emerald" : "rose"}>
                              {u.is_active ? "Active" : "Disabled"}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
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
                                className="rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] px-2.5 py-1 text-[11px] text-slate-200 transition disabled:opacity-40 disabled:cursor-not-allowed"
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
                        <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                          No users match the selected filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </SurfaceCard>

            {/* Bottom Split: Recent Registrations & Compiler Monitoring */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <SurfaceCard className="p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                    <Users className="h-4 w-4 text-indigo-400" /> Recent Registrations
                  </h3>
                  <span className="text-[11px] text-slate-500">{data.recent_registrations.length} latest</span>
                </div>
                <div className="space-y-2.5">
                  {data.recent_registrations.map((u) => (
                    <div
                      key={u.id}
                      className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-white truncate">
                          {u.name}{" "}
                          <span className="text-slate-400 font-normal">(@{u.username})</span>
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">{u.email || "—"}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge tone={u.role === "admin" ? "amber" : "slate"}>{u.role.toUpperCase()}</Badge>
                        <span className="text-[10px] text-slate-500">{formatDate(u.created_at)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </SurfaceCard>

              <SurfaceCard className="p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                    <Activity className="h-4 w-4 text-emerald-400" /> Recent Compiler Executions
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    {data.stats.failed_executions} non-zero exits total
                  </span>
                </div>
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
                          {ex.username ? `@${ex.username}` : "guest"}
                        </span>
                        <span className="text-[10px] uppercase text-slate-500">{ex.mode}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge tone={ex.exit_code === 0 ? "emerald" : "rose"}>
                          exit {ex.exit_code}
                        </Badge>
                        <span className="text-[11px] text-slate-400 font-mono">{ex.duration_ms}ms</span>
                      </div>
                    </div>
                  ))}
                  {data.recent_executions.length === 0 && (
                    <div className="py-8 text-center text-xs text-slate-500">
                      No compiler executions recorded yet.
                    </div>
                  )}
                </div>
              </SurfaceCard>
            </div>
          </>
        ) : null}
      </main>
    </div>
  );
};
