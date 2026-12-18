import React from "react";
import { Code2, FileCode2, FolderKanban, Shield, Terminal, UserCheck, UserX, Users } from "lucide-react";
import { Badge, Button, SurfaceCard } from "./ui/Primitives";
import { formatAuthEventLabel, formatLocalDateTime, summarizeDevice } from "../utils/activityLabels";
import type { AdminTab as PanelTab } from "./adminTypes";
import type { AdminDashboardData } from "../types";

interface AdminOverviewPanelProps {
  tab: PanelTab;
  data: AdminDashboardData;
  tz: string;
  setTab: (tab: PanelTab) => void;
  setStatusFilter: React.Dispatch<React.SetStateAction<"all" | "active" | "disabled">>;
  onOpenUser: (userId: string) => void;
  onBackToIde: () => void;
}

export const AdminOverviewPanel: React.FC<AdminOverviewPanelProps> = ({ tab, data, tz, setTab, setStatusFilter, onOpenUser, onBackToIde }) => {

  return (
    <>
              {/* OVERVIEW TAB */}
              {tab === "overview" && (
                <div className="space-y-5 animate-fade-in">
                  <div className="relative overflow-hidden rounded-3xl border border-warning/20 bg-gradient-to-br from-warning/30 via-card to-primary/35 p-6 shadow-2xl">
                    <div className="bg-dev-grid absolute inset-0 opacity-35 pointer-events-none" />
                    <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="inline-flex items-center gap-2">
                          <Badge tone="amber">
                            <Shield className="h-3 w-3" /> Administrator Console
                          </Badge>
                        </div>
                        <h1 className="text-2xl font-bold tracking-tight text-foreground">
                          Platform Administration &amp; Analytics
                        </h1>
                        <p className="text-xs text-muted-foreground">
                          Monitor registered accounts, login history, saved projects, and Java/Python sandbox executions.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button variant="secondary" size="sm" onClick={() => setTab("users")}>
                          <Users className="h-3.5 w-3.5 text-primary" />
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
                        <div className="flex items-center justify-between text-muted-foreground mb-2">
                          <span className="text-[11px] font-medium uppercase tracking-wider">Registered Users</span>
                          <Users className="h-4 w-4 text-primary" />
                        </div>
                        <div className="text-2xl font-bold text-foreground">{data.stats.total_users}</div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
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
                        <div className="flex items-center justify-between text-muted-foreground mb-2">
                          <span className="text-[11px] font-medium uppercase tracking-wider">Active Users</span>
                          <UserCheck className="h-4 w-4 text-success" />
                        </div>
                        <div className="text-2xl font-bold text-success">{data.stats.active_users}</div>
                        <div className="mt-1 text-[11px] text-muted-foreground">Enabled accounts</div>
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
                        <div className="flex items-center justify-between text-muted-foreground mb-2">
                          <span className="text-[11px] font-medium uppercase tracking-wider">Disabled Users</span>
                          <UserX className="h-4 w-4 text-destructive" />
                        </div>
                        <div className="text-2xl font-bold text-destructive">{data.stats.disabled_users}</div>
                        <div className="mt-1 text-[11px] text-muted-foreground">Deactivated accounts</div>
                      </SurfaceCard>
                    </button>

                    <button type="button" onClick={() => setTab("projects")} className="text-left focus:outline-none">
                      <SurfaceCard hover className="p-4 h-full">
                        <div className="flex items-center justify-between text-muted-foreground mb-2">
                          <span className="text-[11px] font-medium uppercase tracking-wider">Total Projects</span>
                          <FolderKanban className="h-4 w-4 text-info" />
                        </div>
                        <div className="text-2xl font-bold text-foreground">{data.stats.total_projects}</div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
                          {data.stats.python_projects} Python · {data.stats.java_projects} Java
                        </div>
                      </SurfaceCard>
                    </button>

                    <button type="button" onClick={() => setTab("projects")} className="text-left focus:outline-none">
                      <SurfaceCard hover className="p-4 h-full">
                        <div className="flex items-center justify-between text-muted-foreground mb-2">
                          <span className="text-[11px] font-medium uppercase tracking-wider">Saved Files</span>
                          <FileCode2 className="h-4 w-4 text-primary" />
                        </div>
                        <div className="text-2xl font-bold text-foreground">{data.stats.total_files}</div>
                        <div className="mt-1 text-[11px] text-muted-foreground">Across user projects</div>
                      </SurfaceCard>
                    </button>

                    <button
                      type="button"
                      onClick={() => setTab("analytics")}
                      className="text-left focus:outline-none"
                    >
                      <SurfaceCard hover className="p-4 h-full">
                        <div className="flex items-center justify-between text-muted-foreground mb-2">
                          <span className="text-[11px] font-medium uppercase tracking-wider">Code Runs</span>
                          <Terminal className="h-4 w-4 text-warning" />
                        </div>
                        <div className="text-2xl font-bold text-foreground">{data.stats.total_executions}</div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
                          Py {data.stats.python_executions} · Java {data.stats.java_executions} · 24h: {data.stats.executions_last_24h}
                        </div>
                      </SurfaceCard>
                    </button>
                  </div>

                  {/* Quick Summary Panels */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <SurfaceCard className="p-5">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-semibold text-foreground">Recent Registrations</h3>
                        <button
                          type="button"
                          onClick={() => setTab("users")}
                          className="text-xs text-primary hover:text-primary"
                        >
                          All users →
                        </button>
                      </div>
                      <div className="space-y-2">
                        {data.recent_registrations.map((u) => (
                          <div
                            key={u.id}
                            className="flex items-center justify-between rounded-xl border border-border/[0.06] bg-card/[0.02] px-3 py-2 text-xs"
                          >
                            <div className="min-w-0 pr-2">
                              <div className="font-medium text-foreground truncate">
                                {u.name} <span className="text-muted-foreground font-normal">(@{u.username})</span>
                              </div>
                              <div className="text-[11px] text-muted-foreground truncate">{u.email || "—"}</div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <Badge tone={u.role === "admin" ? "amber" : "cyan"}>{u.role.toUpperCase()}</Badge>
                              <Button variant="secondary" size="xs" onClick={() => onOpenUser(u.id)}>
                                Details
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </SurfaceCard>

                    <SurfaceCard className="p-5">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-semibold text-foreground">Latest Login Activity</h3>
                        <button
                          type="button"
                          onClick={() => setTab("logs")}
                          className="text-xs text-primary hover:text-primary"
                        >
                          Full logs →
                        </button>
                      </div>
                      <div className="space-y-2">
                        {data.recent_auth_events.slice(0, 6).map((ev) => (
                          <div
                            key={ev.id}
                            className="flex items-center justify-between rounded-xl border border-border/[0.06] bg-card/[0.02] px-3 py-2 text-xs"
                          >
                            <div className="min-w-0 pr-2">
                              <div className="font-medium text-foreground truncate">
                                {formatAuthEventLabel(ev.event_type)} · {ev.email || ev.username || "Unknown"}
                              </div>
                              <div className="text-[11px] text-muted-foreground truncate">
                                {summarizeDevice(ev.user_agent)} · {formatLocalDateTime(ev.created_at, tz)}
                              </div>
                            </div>
                            <Badge tone={ev.success ? "emerald" : "rose"}>
                              {ev.success ? "Successful" : "Failed"}
                            </Badge>
                          </div>
                        ))}
                        {data.recent_auth_events.length === 0 && (
                          <p className="text-xs text-muted-foreground py-8 text-center">
                            Login history not available before tracking was enabled.
                          </p>
                        )}
                      </div>
                    </SurfaceCard>
                  </div>
                </div>
              )}


    </>
  );
};
