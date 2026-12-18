import React from "react";
import { Eye, FileCode2, Folder, KeyRound, Lock, Mail } from "lucide-react";
import { Avatar, Badge, Button, ModalShell, Skeleton } from "./ui/Primitives";
import { formatActivityItem, formatAuthEventLabel, formatLocalDateTime, formatRelativeTime, summarizeDevice } from "../utils/activityLabels";
import { api } from "../api";
import type { AdminFileContentData, AdminProjectNodeItem, AdminUserDetailData, AdminUserItem, User } from "../types";

interface AdminUserDetailModalProps {
  detailModalOpen: boolean;
  setDetailModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  detailLoading: boolean;
  selectedDetail: AdminUserDetailData | null;
  currentUser: User;
  tz: string;
  busyUserId: string | null;
  securityBusy: boolean;
  inspectedProjectId: string | null;
  projectNodes: AdminProjectNodeItem[];
  nodesLoading: boolean;
  inspectedFile: AdminFileContentData | null;
  setInspectedFile: React.Dispatch<React.SetStateAction<AdminFileContentData | null>>;
  fileLoading: boolean;
  handleToggleActive: (target: AdminUserItem) => Promise<void>;
  handleAdminSecurityAction: (actionFn: () => Promise<{ message: string; user: AdminUserItem }>) => Promise<void>;
  handleInspectProject: (userId: string, projectId: string) => Promise<void>;
  handleViewSupportFile: (userId: string, projectId: string, nodeId: string) => Promise<void>;
}

export const AdminUserDetailModal: React.FC<AdminUserDetailModalProps> = (props) => {
  const {
    detailModalOpen, setDetailModalOpen, detailLoading, selectedDetail, currentUser, tz,
    busyUserId, securityBusy, inspectedProjectId, projectNodes, nodesLoading, inspectedFile,
    setInspectedFile, fileLoading, handleToggleActive, handleAdminSecurityAction,
    handleInspectProject, handleViewSupportFile,
  } = props;

  return (
    <>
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
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-border/10 bg-card/[0.02] p-4">
              <div className="flex items-center gap-3">
                <Avatar name={selectedDetail.user.name} size="md" />
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-foreground">{selectedDetail.user.name}</span>
                    <Badge tone={selectedDetail.user.role === "admin" ? "amber" : "cyan"}>
                      {selectedDetail.user.role.toUpperCase()}
                    </Badge>
                    <Badge tone={selectedDetail.user.is_active ? "emerald" : "rose"}>
                      {selectedDetail.user.is_active ? "Active" : "Disabled"}
                    </Badge>
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    @{selectedDetail.user.username} · {selectedDetail.user.email || "No email"}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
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
              <h4 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                Login History
              </h4>
              {!selectedDetail.has_login_history ? (
                <div className="rounded-xl border border-border/10 bg-card/[0.02] p-4 text-xs text-muted-foreground">
                  Login history not available before tracking was enabled.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border/10">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-card/[0.03] text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/[0.07]">
                      <tr>
                        <th className="px-3 py-2">Date &amp; Time</th>
                        <th className="px-3 py-2">Event</th>
                        <th className="px-3 py-2">Device / Browser</th>
                        <th className="px-3 py-2">Source IP</th>
                        <th className="px-3 py-2">Result</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {selectedDetail.login_history.map((ev) => (
                        <tr key={ev.id}>
                          <td className="px-3 py-2 text-foreground whitespace-nowrap">
                            {formatLocalDateTime(ev.created_at, tz)}
                          </td>
                          <td className="px-3 py-2 font-medium text-foreground">
                            {formatAuthEventLabel(ev.event_type)}
                          </td>
                          <td className="px-3 py-2 text-foreground">{summarizeDevice(ev.user_agent)}</td>
                          <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">{ev.ip_address}</td>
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
            <div className="rounded-2xl border border-border/10 bg-card/[0.02] p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-info" /> Account Security &amp; Password Controls
                </h4>
                <span className="text-[10px] text-muted-foreground">
                  Stored securely with one-way bcrypt hashing · passwords are never revealed
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="rounded-xl border border-border/[0.06] bg-card/[0.02] p-2.5">
                  <div className="text-[10px] text-muted-foreground">Password Updated</div>
                  <div className="font-medium text-foreground mt-0.5">
                    {selectedDetail.user.password_changed_at
                      ? formatLocalDateTime(selectedDetail.user.password_changed_at, tz)
                      : "Not recorded"}
                  </div>
                </div>
                <div className="rounded-xl border border-border/[0.06] bg-card/[0.02] p-2.5">
                  <div className="text-[10px] text-muted-foreground">Reset Email Pending</div>
                  <div className="font-medium text-foreground mt-0.5">
                    {selectedDetail.user.password_reset_pending ? "Yes (active token)" : "No"}
                  </div>
                </div>
                <div className="rounded-xl border border-border/[0.06] bg-card/[0.02] p-2.5">
                  <div className="text-[10px] text-muted-foreground">Next-Login Change</div>
                  <div className="font-medium text-foreground mt-0.5">
                    {selectedDetail.user.must_change_password ? "Required" : "Not required"}
                  </div>
                </div>
                <div className="rounded-xl border border-border/[0.06] bg-card/[0.02] p-2.5">
                  <div className="text-[10px] text-muted-foreground">Active Sessions</div>
                  <div className="font-medium text-foreground mt-0.5">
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
                  <Mail className="h-3.5 w-3.5 text-info" />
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
                  <KeyRound className="h-3.5 w-3.5 text-warning" />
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
                <h4 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                  Projects &amp; Files ({selectedDetail.projects.length} projects · {selectedDetail.user.file_count} files)
                </h4>
                <span className="text-[10px] text-muted-foreground">Support inspection actions are audit-logged</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {selectedDetail.projects.map((p) => (
                  <div
                    key={p.id}
                    className={`rounded-xl border px-3 py-2 text-xs flex items-center justify-between transition ${
                      inspectedProjectId === p.id
                        ? "border-primary/50 bg-primary/[0.07]"
                        : "border-border/[0.07] bg-card/[0.02]"
                    }`}
                  >
                    <div className="min-w-0 pr-2">
                      <div className="font-semibold text-foreground truncate">{p.name}</div>
                      <div className="text-[11px] text-muted-foreground">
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
                  <p className="text-xs text-muted-foreground">No saved projects.</p>
                )}
              </div>

              {inspectedProjectId && (
                <div className="rounded-xl border border-primary/25 bg-editor p-3 space-y-2.5">
                  <div className="text-[11px] font-semibold text-primary">
                    Project Structure (Read-Only Support View)
                  </div>
                  {nodesLoading ? (
                    <Skeleton className="h-20 w-full" />
                  ) : (
                    <div className="max-h-48 overflow-y-auto divide-y divide-border text-xs">
                      {projectNodes.map((n) => (
                        <div key={n.id} className="py-1.5 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {n.is_folder ? (
                              <Folder className="h-3.5 w-3.5 text-primary shrink-0" />
                            ) : (
                              <FileCode2 className="h-3.5 w-3.5 text-success shrink-0" />
                            )}
                            <span className="font-mono text-[11px] text-foreground truncate">
                              {n.path}
                              {n.is_folder ? "/" : ""}
                            </span>
                            {!n.is_folder && (
                              <span className="text-[10px] text-muted-foreground shrink-0">
                                ({n.size_bytes} B)
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[10px] text-muted-foreground hidden sm:inline">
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
                        <p className="text-xs text-muted-foreground py-2">No files or folders in this project.</p>
                      )}
                    </div>
                  )}

                  {inspectedFile && (
                    <div className="rounded-xl border border-border/10 bg-background overflow-hidden">
                      <div className="px-3 py-2 border-b border-border/[0.07] flex items-center justify-between text-[11px] text-foreground">
                        <span className="font-mono">
                          {inspectedFile.project_name} / {inspectedFile.path} ({inspectedFile.size_bytes} B)
                        </span>
                        <button
                          type="button"
                          onClick={() => setInspectedFile(null)}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          Close
                        </button>
                      </div>
                      <pre className="p-3 font-mono text-[11px] leading-relaxed text-foreground max-h-60 overflow-auto whitespace-pre-wrap break-words">
                        {inspectedFile.content || "(empty file)"}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Recent Account Activity */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                Recent Account Activity
              </h4>
              <div className="space-y-1.5">
                {selectedDetail.recent_activity.slice(0, 12).map((a) => {
                  const meta = formatActivityItem(a.action, a.details, a.status);
                  return (
                    <div
                      key={a.id}
                      className="flex items-center justify-between rounded-xl border border-border/[0.06] bg-card/[0.02] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 pr-3">
                        <span className="font-medium text-foreground">{meta.title}: </span>
                        <span className="text-foreground">{meta.description}</span>
                      </div>
                      <span className="text-[10px] text-muted-foreground shrink-0">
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

    </>
  );
};
