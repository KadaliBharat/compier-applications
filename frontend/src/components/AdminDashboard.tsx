import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  FolderKanban,
  KeyRound,
  LayoutDashboard,
  LogOut,
  RefreshCw,
  Settings,
  ShieldAlert,
  Users,
} from "lucide-react";
import { api } from "../api";
import type {
  AdminDashboardData,
  AdminFileContentData,
  AdminProjectNodeItem,
  AdminUserDetailData,
  AdminUserItem,
  User,
  UserRole,
} from "../types";
import { detectBrowserTimezone } from "../utils/activityLabels";
import { BrandLogo } from "./ui/BrandLogo";
import { Avatar, Button, Skeleton } from "./ui/Primitives";

import { AdminOverviewPanel } from "./AdminOverviewPanel";
import { AdminUsersPanel } from "./AdminUsersPanel";
import { AdminActivityPanels } from "./AdminActivityPanels";
import { AdminUserDetailModal } from "./AdminUserDetailModal";
import type { AdminRoleFilter, AdminStatusFilter, AdminTab, AdminUserSort } from "./adminTypes";
export type { AdminTab } from "./adminTypes";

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
  const [roleFilter, setRoleFilter] = useState<AdminRoleFilter>("all");
  const [statusFilter, setStatusFilter] = useState<AdminStatusFilter>("all");
  const [sortBy, setSortBy] = useState<AdminUserSort>("created_at");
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
        search: search.trim(),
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
      void loadAdminData();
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
    <div className="min-h-screen bg-editor text-foreground flex flex-col">
      {/* Admin Header */}
      <header className="sticky top-0 z-30 border-b border-border/[0.07] bg-background/95 backdrop-blur-md px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="secondary" size="sm" onClick={onBackToIde}>
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Open IDE Workspace</span>
          </Button>
          <div className="h-5 w-px bg-card/10 hidden sm:block" />
          <div className="hidden sm:flex items-center gap-2">
            <BrandLogo size="sm" />
            <span className="text-xs text-muted-foreground">/ Admin Dashboard</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden md:flex items-center gap-2 rounded-xl border border-warning/25 bg-warning/[0.06] px-2.5 py-1.5 text-xs">
            <Avatar name={currentUser.name} src={currentUser.avatar_url} size="xs" />
            <span className="font-medium text-foreground max-w-[140px] truncate">{currentUser.name}</span>
            <span className="text-muted-foreground">|</span>
            <span className="rounded-md bg-warning/20 border border-warning/40 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-warning">
              ADMIN
            </span>
          </div>

          <Button variant="secondary" size="sm" onClick={onOpenSettings}>
            <Settings className="h-3.5 w-3.5 text-info" />
            <span className="hidden sm:inline">Account Settings</span>
          </Button>
          <Button variant="secondary" size="sm" onClick={loadAdminData} title="Refresh metrics">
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
                      ? "bg-gradient-to-r from-warning/80 to-primary/90 text-primary-foreground shadow-glow"
                      : "text-muted-foreground hover:bg-card/[0.05] hover:text-foreground"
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
              onClick={onOpenSettings}
              className="hidden lg:flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium text-muted-foreground hover:bg-card/[0.05] hover:text-foreground transition-all"
            >
              <Settings className="h-4 w-4 text-info" />
              <span>Account Settings</span>
            </button>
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

        {/* Main Content */}
        <main className="flex-1 min-w-0 space-y-5">
          {error && (
            <div className="rounded-xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-xs text-destructive flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {statusMsg && (
            <div className="rounded-xl border border-success/35 bg-success/10 px-4 py-3 text-xs text-success flex items-center gap-2">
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
              <AdminOverviewPanel
                tab={tab}
                data={data}
                tz={tz}
                setTab={setTab}
                setStatusFilter={setStatusFilter}
                onOpenUser={(userId) => { void openUserDetail(userId); }}
                onBackToIde={onBackToIde}
              />
              <AdminUsersPanel
                tab={tab}
                data={data}
                currentUserId={currentUser.id}
                tz={tz}
                search={search}
                setSearch={setSearch}
                roleFilter={roleFilter}
                setRoleFilter={setRoleFilter}
                statusFilter={statusFilter}
                setStatusFilter={setStatusFilter}
                sortBy={sortBy}
                setSortBy={setSortBy}
                page={page}
                setPage={setPage}
                totalPages={totalPages}
                busyUserId={busyUserId}
                onOpenUser={(userId) => { void openUserDetail(userId); }}
                onToggleActive={(target) => { void handleToggleActive(target); }}
                onChangeRole={(target, role) => { void handleChangeRole(target, role); }}
              />
              <AdminActivityPanels
                tab={tab}
                data={data}
                tz={tz}
                projSearch={projSearch}
                setProjSearch={setProjSearch}
                projLangFilter={projLangFilter}
                setProjLangFilter={setProjLangFilter}
                filteredPlatformProjects={filteredPlatformProjects}
                logsSubTab={logsSubTab}
                setLogsSubTab={setLogsSubTab}
                maxSeriesDay={maxSeriesDay}
                openUserDetail={openUserDetail}
              />
            </>
          ) : null}
        </main>
      </div>

      <AdminUserDetailModal
        detailModalOpen={detailModalOpen}
        setDetailModalOpen={setDetailModalOpen}
        detailLoading={detailLoading}
        selectedDetail={selectedDetail}
        currentUser={currentUser}
        tz={tz}
        busyUserId={busyUserId}
        securityBusy={securityBusy}
        inspectedProjectId={inspectedProjectId}
        projectNodes={projectNodes}
        nodesLoading={nodesLoading}
        inspectedFile={inspectedFile}
        setInspectedFile={setInspectedFile}
        fileLoading={fileLoading}
        handleToggleActive={handleToggleActive}
        handleAdminSecurityAction={handleAdminSecurityAction}
        handleInspectProject={handleInspectProject}
        handleViewSupportFile={handleViewSupportFile}
      />
    </div>
  );
};
