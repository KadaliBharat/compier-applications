import React from "react";
import { Activity, Search } from "lucide-react";
import { Badge, SurfaceCard } from "./ui/Primitives";
import { formatAuditActionLabel, formatAuthEventLabel, formatLocalDateTime, summarizeDevice } from "../utils/activityLabels";
import type { AdminLanguageFilter, AdminTab as PanelTab } from "./adminTypes";
import type { AdminDashboardData, AdminProjectOverviewItem } from "../types";

interface AdminActivityPanelsProps {
  tab: PanelTab;
  data: AdminDashboardData;
  tz: string;
  projSearch: string;
  setProjSearch: React.Dispatch<React.SetStateAction<string>>;
  projLangFilter: AdminLanguageFilter;
  setProjLangFilter: React.Dispatch<React.SetStateAction<AdminLanguageFilter>>;
  filteredPlatformProjects: AdminProjectOverviewItem[];
  logsSubTab: "auth" | "audit";
  setLogsSubTab: React.Dispatch<React.SetStateAction<"auth" | "audit">>;
  maxSeriesDay: number;
  openUserDetail: (userId: string) => Promise<void>;
}

function parseLanguageFilter(value: string): AdminLanguageFilter {
  return value === "python" || value === "java" ? value : "all";
}

export const AdminActivityPanels: React.FC<AdminActivityPanelsProps> = ({
  tab, data, tz, projSearch, setProjSearch, projLangFilter, setProjLangFilter,
  filteredPlatformProjects, logsSubTab, setLogsSubTab, maxSeriesDay, openUserDetail,
}) => {

  return (
    <>
              {/* PROJECT OVERVIEW TAB */}
              {tab === "projects" && (
                <SurfaceCard className="overflow-hidden animate-fade-in">
                  <div className="p-4 sm:p-5 border-b border-border/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-foreground">Platform Project Overview</h2>
                      <p className="text-xs text-muted-foreground">
                        {data.stats.total_projects} total projects ({data.stats.python_projects} Python,{" "}
                        {data.stats.java_projects} Java).
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="relative">
                        <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={projSearch}
                          onChange={(e) => setProjSearch(e.target.value)}
                          placeholder="Search project or owner..."
                          aria-label="Search projects or owners"
                          className="rounded-xl border border-border/10 bg-card/[0.03] pl-8 pr-3 py-1.5 text-xs text-foreground focus:outline-none w-52"
                        />
                      </div>
                      <select
                        aria-label="Filter projects by language"
                        value={projLangFilter}
                        onChange={(e) => setProjLangFilter(parseLanguageFilter(e.target.value))}
                        className="rounded-xl border border-border/10 bg-card px-2.5 py-1.5 text-xs text-foreground focus:outline-none"
                      >
                        <option value="all">All Languages</option>
                        <option value="python">Python</option>
                        <option value="java">Java</option>
                      </select>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-card/[0.02] text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border/[0.07]">
                        <tr>
                          <th className="px-4 py-3 font-semibold">Project Name</th>
                          <th className="px-4 py-3 font-semibold">Language</th>
                          <th className="px-4 py-3 font-semibold">Owner</th>
                          <th className="px-4 py-3 font-semibold">Files / Folders</th>
                          <th className="px-4 py-3 font-semibold">Last Updated</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {filteredPlatformProjects.map((p) => (
                          <tr key={p.id} className="hover:bg-card/[0.02]">
                            <td className="px-4 py-3 font-medium text-foreground">{p.name}</td>
                            <td className="px-4 py-3">
                              <Badge tone={p.language === "java" ? "amber" : "cyan"}>
                                {p.language.toUpperCase()}
                              </Badge>
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => openUserDetail(p.owner_id)}
                                className="text-primary hover:underline"
                              >
                                {p.owner_name} (@{p.owner_username})
                              </button>
                            </td>
                            <td className="px-4 py-3 text-foreground">
                              {p.file_count} files · {p.folder_count} folders
                            </td>
                            <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                              {formatLocalDateTime(p.updated_at, tz)}
                            </td>
                          </tr>
                        ))}
                        {filteredPlatformProjects.length === 0 && (
                          <tr>
                            <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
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
                  <div className="p-4 sm:p-5 border-b border-border/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-foreground">
                        {logsSubTab === "auth"
                          ? "Login & Authentication History"
                          : "Administrator Action Audit Trail"}
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        {logsSubTab === "auth"
                          ? "Successful logins, failed sign-in attempts, and logouts. Passwords and tokens are never stored."
                          : "Audited administrative actions including logins, user views, role/status updates, security controls, and support file inspections."}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 rounded-xl border border-border/10 bg-card/[0.03] p-1 text-xs shrink-0">
                      <button
                        type="button"
                        onClick={() => setLogsSubTab("auth")}
                        className={`px-3 py-1 rounded-lg font-medium transition ${
                          logsSubTab === "auth" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Login History ({data.recent_auth_events.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setLogsSubTab("audit")}
                        className={`px-3 py-1 rounded-lg font-medium transition ${
                          logsSubTab === "audit" ? "bg-warning text-warning-foreground" : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Admin Audit ({data.audit_logs.length})
                      </button>
                    </div>
                  </div>
                  {logsSubTab === "auth" ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-card/[0.02] text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border/[0.07]">
                          <tr>
                            <th className="px-4 py-3 font-semibold">Date &amp; Time</th>
                            <th className="px-4 py-3 font-semibold">Event</th>
                            <th className="px-4 py-3 font-semibold">Account</th>
                            <th className="px-4 py-3 font-semibold">Device / Browser</th>
                            <th className="px-4 py-3 font-semibold">Source IP</th>
                            <th className="px-4 py-3 font-semibold">Result</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {data.recent_auth_events.map((ev) => (
                            <tr key={ev.id} className="hover:bg-card/[0.02]">
                              <td className="px-4 py-3 text-foreground whitespace-nowrap">
                                {formatLocalDateTime(ev.created_at, tz)}
                              </td>
                              <td className="px-4 py-3 font-medium text-foreground">
                                {formatAuthEventLabel(ev.event_type)}
                              </td>
                              <td className="px-4 py-3 text-foreground">
                                {ev.email || ev.username || "—"}
                                {ev.failure_reason && (
                                  <div className="text-[10px] text-destructive">{ev.failure_reason}</div>
                                )}
                              </td>
                              <td className="px-4 py-3 text-foreground">{summarizeDevice(ev.user_agent)}</td>
                              <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">{ev.ip_address}</td>
                              <td className="px-4 py-3">
                                <Badge tone={ev.success ? "emerald" : "rose"}>
                                  {ev.success ? "Successful" : "Failed"}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                          {data.recent_auth_events.length === 0 && (
                            <tr>
                              <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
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
                        <thead className="bg-card/[0.02] text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border/[0.07]">
                          <tr>
                            <th className="px-4 py-3 font-semibold">Date &amp; Time</th>
                            <th className="px-4 py-3 font-semibold">Administrator</th>
                            <th className="px-4 py-3 font-semibold">Action</th>
                            <th className="px-4 py-3 font-semibold">Affected User</th>
                            <th className="px-4 py-3 font-semibold">Details</th>
                            <th className="px-4 py-3 font-semibold">Result</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {data.audit_logs.map((al) => (
                            <tr key={al.id} className="hover:bg-card/[0.02]">
                              <td className="px-4 py-3 text-foreground whitespace-nowrap">
                                {formatLocalDateTime(al.created_at, tz)}
                              </td>
                              <td className="px-4 py-3 text-warning font-medium whitespace-nowrap">
                                {al.admin_username ? `@${al.admin_username}` : "System"}
                              </td>
                              <td className="px-4 py-3 font-medium text-foreground whitespace-nowrap">
                                {formatAuditActionLabel(al.action)}
                              </td>
                              <td className="px-4 py-3 text-foreground whitespace-nowrap">
                                {al.target_username ? `@${al.target_username}` : "—"}
                              </td>
                              <td className="px-4 py-3 text-muted-foreground max-w-md">
                                <div>{al.details}</div>
                                <div className="text-[10px] text-muted-foreground font-mono">IP: {al.ip_address}</div>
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
                              <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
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
                        <h2 className="text-base font-semibold text-foreground">14-Day Platform Code Executions</h2>
                        <p className="text-xs text-muted-foreground">
                          Python 3 ({data.stats.python_executions} runs) and Java 21 ({data.stats.java_executions} runs) across all workspaces.
                        </p>
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        <Badge tone="cyan">Python: {data.stats.python_executions}</Badge>
                        <Badge tone="amber">Java: {data.stats.java_executions}</Badge>
                        <Badge tone="rose">Non-zero exits: {data.stats.failed_executions}</Badge>
                      </div>
                    </div>

                    <div className="overflow-x-auto pb-2">
                      <div className="flex h-36 min-w-[560px] items-end justify-between gap-1.5 pt-4">
                        {data.execution_series.map((b) => {
                        const total = b.python_count + b.java_count;
                        const pct = total === 0 ? 6 : Math.max(14, Math.round((total / maxSeriesDay) * 100));
                        return (
                          <div key={b.date} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                            <span className="text-[10px] text-muted-foreground tabular-nums">{total > 0 ? total : ""}</span>
                            <div className="w-full max-w-[32px] flex-1 flex items-end">
                              <div
                                style={{ height: `${pct}%` }}
                                title={`${b.date}: ${total} runs (Python ${b.python_count}, Java ${b.java_count})`}
                                className={`w-full rounded-t-md ${
                                  total > 0
                                    ? "bg-gradient-to-t from-warning to-primary"
                                    : "bg-card/[0.06]"
                                }`}
                              />
                            </div>
                            <span className="text-[9px] text-muted-foreground truncate max-w-full">{b.label}</span>
                          </div>
                        );
                        })}
                      </div>
                    </div>
                  </SurfaceCard>

                  <SurfaceCard className="p-5">
                    <h3 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
                      <Activity className="h-4 w-4 text-success" /> Recent Compiler Executions
                    </h3>
                    <div className="space-y-2">
                      {data.recent_executions.map((ex) => (
                        <div
                          key={ex.id}
                          className="flex items-center justify-between rounded-xl border border-border/[0.06] bg-card/[0.02] px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Badge tone={ex.language === "java" ? "amber" : "cyan"}>
                              {ex.language.toUpperCase()}
                            </Badge>
                            <span className="text-foreground truncate">
                              {ex.username ? `@${ex.username}` : "Guest"}
                            </span>
                            <span className="text-[10px] uppercase text-muted-foreground">{ex.mode}</span>
                            <span className="text-[10px] text-muted-foreground">
                              {formatLocalDateTime(ex.created_at, tz)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Badge tone={ex.exit_code === 0 ? "emerald" : "rose"}>
                              {ex.outcome === "infra_error" ? "Infra error" : `exit ${ex.exit_code}`}
                            </Badge>
                            <span className="text-[11px] text-muted-foreground font-mono">{ex.duration_ms}ms</span>
                          </div>
                        </div>
                      ))}
                      {data.recent_executions.length === 0 && (
                        <p className="py-8 text-center text-xs text-muted-foreground">No executions recorded yet.</p>
                      )}
                    </div>
                  </SurfaceCard>
                </div>
              )}

    </>
  );
};
