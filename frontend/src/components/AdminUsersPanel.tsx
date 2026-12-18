import React from "react";
import { Eye, Search } from "lucide-react";
import { Avatar, Badge, Button, SurfaceCard } from "./ui/Primitives";
import { formatLocalDateTime, formatRelativeTime } from "../utils/activityLabels";
import type { AdminRoleFilter, AdminStatusFilter, AdminTab, AdminUserSort } from "./adminTypes";
import type { AdminDashboardData, AdminUserItem, UserRole } from "../types";

interface AdminUsersPanelProps {
  tab: AdminTab;
  data: AdminDashboardData;
  currentUserId: string;
  tz: string;
  search: string;
  setSearch: React.Dispatch<React.SetStateAction<string>>;
  roleFilter: AdminRoleFilter;
  setRoleFilter: React.Dispatch<React.SetStateAction<AdminRoleFilter>>;
  statusFilter: AdminStatusFilter;
  setStatusFilter: React.Dispatch<React.SetStateAction<AdminStatusFilter>>;
  sortBy: AdminUserSort;
  setSortBy: React.Dispatch<React.SetStateAction<AdminUserSort>>;
  page: number;
  setPage: React.Dispatch<React.SetStateAction<number>>;
  totalPages: number;
  busyUserId: string | null;
  onOpenUser: (userId: string) => void;
  onToggleActive: (target: AdminUserItem) => void;
  onChangeRole: (target: AdminUserItem, role: UserRole) => void;
}

function parseRoleFilter(value: string): AdminRoleFilter {
  return value === "user" || value === "admin" ? value : "all";
}
function parseStatusFilter(value: string): AdminStatusFilter {
  return value === "active" || value === "disabled" ? value : "all";
}
function parseUserSort(value: string): AdminUserSort {
  switch (value) {
    case "name":
    case "projects":
    case "last_login":
    case "last_activity":
      return value;
    default:
      return "created_at";
  }
}

export const AdminUsersPanel: React.FC<AdminUsersPanelProps> = (props) => {
  const {
    tab, data, currentUserId, tz, search, setSearch, roleFilter, setRoleFilter,
    statusFilter, setStatusFilter, sortBy, setSortBy, page, setPage, totalPages,
    busyUserId, onOpenUser, onToggleActive, onChangeRole,
  } = props;

  return (
    <>
              {/* USER MANAGEMENT TAB */}
              {tab === "users" && (
                <SurfaceCard className="overflow-hidden animate-fade-in">
                  <div className="p-4 sm:p-5 border-b border-border/[0.07] space-y-3">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-semibold text-foreground">User Management</h2>
                        <p className="text-xs text-muted-foreground">
                          Click any user to inspect their projects, recent activity, and full login history.
                        </p>
                      </div>
                      <span className="text-xs text-muted-foreground">{data.total_users_matching} matching users</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={search}
                          onChange={(e) => {
                            setSearch(e.target.value);
                            setPage(1);
                          }}
                          placeholder="Search name, @username, or email..."
                          aria-label="Search users"
                          className="w-full rounded-xl border border-border/10 bg-card/[0.03] pl-8 pr-3 py-1.5 text-xs text-foreground placeholder-muted-foreground focus:border-primary focus:outline-none"
                        />
                      </div>

                      <select
                        aria-label="Filter users by role"
                        value={roleFilter}
                        onChange={(e) => {
                          setRoleFilter(parseRoleFilter(e.target.value));
                          setPage(1);
                        }}
                        className="rounded-xl border border-border/10 bg-card px-2.5 py-1.5 text-xs text-foreground focus:outline-none"
                      >
                        <option value="all">All Roles</option>
                        <option value="user">USER</option>
                        <option value="admin">ADMIN</option>
                      </select>

                      <select
                        aria-label="Filter users by status"
                        value={statusFilter}
                        onChange={(e) => {
                          setStatusFilter(parseStatusFilter(e.target.value));
                          setPage(1);
                        }}
                        className="rounded-xl border border-border/10 bg-card px-2.5 py-1.5 text-xs text-foreground focus:outline-none"
                      >
                        <option value="all">All Status</option>
                        <option value="active">Active</option>
                        <option value="disabled">Disabled</option>
                      </select>

                      <select
                        aria-label="Sort users"
                        value={sortBy}
                        onChange={(e) =>
                          setSortBy(parseUserSort(e.target.value))
                        }
                        className="rounded-xl border border-border/10 bg-card px-2.5 py-1.5 text-xs text-foreground focus:outline-none"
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
                      <thead className="bg-card/[0.02] text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/[0.07]">
                        <tr>
                          <th className="px-3 py-2.5 font-semibold">User</th>
                          <th className="px-3 py-2.5 font-semibold">Email</th>
                          <th className="px-3 py-2.5 font-semibold">Role &amp; Status</th>
                          <th className="px-3 py-2.5 font-semibold">Registered / Login</th>
                          <th className="px-3 py-2.5 font-semibold">Last Activity</th>
                          <th className="px-3 py-2.5 font-semibold">Projects</th>
                          <th className="px-3 py-2.5 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {data.users.map((u) => {
                          const isSelf = u.id === currentUserId;
                          const isBusy = busyUserId === u.id;
                          return (
                            <tr key={u.id} className="hover:bg-card/[0.02] transition">
                              <td className="px-3 py-2.5">
                                <button
                                  type="button"
                                  onClick={() => onOpenUser(u.id)}
                                  className="flex items-center gap-2 text-left group"
                                >
                                  <Avatar name={u.name} size="sm" />
                                  <div className="min-w-0">
                                    <div className="font-medium text-foreground group-hover:text-primary transition flex items-center gap-1 truncate max-w-[140px]">
                                      {u.name}
                                      {isSelf && <span className="text-[10px] text-primary">(You)</span>}
                                    </div>
                                    <div className="text-[11px] text-muted-foreground truncate max-w-[140px]">@{u.username}</div>
                                  </div>
                                </button>
                              </td>
                              <td className="px-3 py-2.5 text-foreground">
                                <div className="truncate max-w-[175px]" title={u.email || undefined}>{u.email || "—"}</div>
                                <div className="text-[10px] text-muted-foreground capitalize">
                                  {u.auth_provider} · {u.email_verified ? "Verified" : "Unverified"}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <div className="flex items-center gap-1 flex-wrap">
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
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <div className="text-[11px] text-foreground">
                                  {u.last_login_at ? formatLocalDateTime(u.last_login_at, tz) : "Not recorded yet"}
                                </div>
                                <div className="text-[10px] text-muted-foreground">
                                  Reg: {formatLocalDateTime(u.created_at, tz)}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-muted-foreground whitespace-nowrap">
                                {u.last_activity_at ? formatRelativeTime(u.last_activity_at) : "—"}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <div className="font-semibold text-foreground">
                                  {u.project_count} projects · {u.file_count} files
                                </div>
                                <div className="text-[10px] text-muted-foreground">
                                  {u.java_projects} Java · {u.python_projects} Python
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => onOpenUser(u.id)}
                                    title="View details & login history"
                                    className="rounded-lg border border-border/10 bg-card/[0.04] hover:bg-card/[0.1] px-2 py-1 text-[11px] text-foreground inline-flex items-center gap-1"
                                  >
                                    <Eye className="h-3 w-3" />
                                    View
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSelf || isBusy}
                                    onClick={() => onToggleActive(u)}
                                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-40 disabled:cursor-not-allowed ${
                                      u.is_active
                                        ? "border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20"
                                        : "border-success/30 bg-success/10 text-success hover:bg-success/20"
                                    }`}
                                  >
                                    {u.is_active ? "Deactivate" : "Activate"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSelf || isBusy}
                                    onClick={() => onChangeRole(u, u.role === "admin" ? "user" : "admin")}
                                    className="rounded-lg border border-border/10 bg-card/[0.04] hover:bg-card/[0.09] px-2 py-1 text-[11px] text-foreground transition disabled:opacity-40 disabled:cursor-not-allowed"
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
                            <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                              No users match the selected filters.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {totalPages > 1 && (
                    <div className="p-4 border-t border-border/[0.07] flex items-center justify-between text-xs text-muted-foreground">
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


    </>
  );
};
