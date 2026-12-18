import React from "react";
import { CheckCircle2, FileCode2, Folder, FolderKanban, Pencil, Plus, Sparkles } from "lucide-react";
import { Avatar, Badge, Button, SurfaceCard } from "./ui/Primitives";
import { formatActivityItem, formatLocalDateTime, formatRelativeTime } from "../utils/activityLabels";
import { CodingHeatmap } from "./CodingHeatmap";
import type { DashboardTab } from "./profileTypes";
import type { CodingPeriod, DashboardData, Language } from "../types";

interface ProfileOverviewPanelProps {
  tab: DashboardTab;
  data: DashboardData;
  browserTz: string;
  setPeriod: React.Dispatch<React.SetStateAction<CodingPeriod>>;
  periodLoading: boolean;
  setTab: React.Dispatch<React.SetStateAction<DashboardTab>>;
  setNewProjOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setNewProjLang: React.Dispatch<React.SetStateAction<Language>>;
  setLangFilter: React.Dispatch<React.SetStateAction<"all" | Language>>;
  setProjectsPage: React.Dispatch<React.SetStateAction<number>>;
  setFilesSubTab: React.Dispatch<React.SetStateAction<"files" | "folders">>;
  onOpenProject: (projectId: string) => void;
  onBackToIde: () => void;
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export const ProfileOverviewPanel: React.FC<ProfileOverviewPanelProps> = ({
  tab, data, browserTz, setPeriod, periodLoading, setTab,
  setNewProjOpen, setNewProjLang, setLangFilter, setProjectsPage, setFilesSubTab,
  onOpenProject, onBackToIde,
}) => {

  return (
    <>
              {/* MY DASHBOARD OVERVIEW */}
              {tab === "overview" && (
                <div className="space-y-5 animate-fade-in">
                  {/* Profile Hero Banner */}
                  <div className="relative overflow-hidden rounded-3xl border border-border/10 bg-gradient-to-br from-primary/60 via-card to-info/35 p-6 sm:p-7 shadow-2xl">
                    <div className="bg-dev-grid absolute inset-0 opacity-40 pointer-events-none" />
                    <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                      <div className="flex items-center gap-4">
                        <Avatar name={data.user.name} src={data.user.avatar_url} size="lg" />
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h1 className="text-2xl font-bold text-foreground tracking-tight">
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
                          <p className="text-xs text-foreground mt-1">
                            {data.user.email || "No email"} · {data.user.profession || "Developer"}
                          </p>
                          <p className="text-[11px] text-muted-foreground mt-1">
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
                        icon: <FolderKanban className="h-4 w-4 text-primary" />,
                        accent: "from-primary/20 to-transparent border-t-primary/60",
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
                        icon: <span className="text-xs font-bold text-warning">J</span>,
                        accent: "from-warning/20 to-transparent border-t-warning/60",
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
                        icon: <span className="text-xs font-bold text-info">Py</span>,
                        accent: "from-info/20 to-transparent border-t-info/60",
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
                        icon: <FileCode2 className="h-4 w-4 text-success" />,
                        accent: "from-success/20 to-transparent border-t-success/60",
                        onClick: () => {
                          setFilesSubTab("files");
                          setTab("files");
                        },
                      },
                      {
                        label: "Folders",
                        value: data.stats.total_folders,
                        sub: "Folders inside your projects.",
                        icon: <Folder className="h-4 w-4 text-primary" />,
                        accent: "from-primary/20 to-transparent border-t-primary/60",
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
                          className={`p-4 border-t-2 h-full ${s.accent} group-hover:border-primary/50`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-medium text-muted-foreground">{s.label}</span>
                            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-card/[0.05]">
                              {s.icon}
                            </div>
                          </div>
                          <div className="text-2xl font-extrabold text-foreground mt-2 tabular-nums">
                            {s.value}
                          </div>
                          <div className="text-[10px] text-muted-foreground mt-0.5">{s.sub}</div>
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
                          <Sparkles className="h-4 w-4 text-info" />
                          <h2 className="text-sm font-semibold text-foreground">Quick Launch</h2>
                        </div>
                        <div className="space-y-2 text-xs">
                          <div className="rounded-xl border border-border/[0.07] bg-card/[0.02] px-3 py-2">
                            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                              Last opened project
                            </div>
                            <div className="font-medium text-foreground mt-0.5 truncate">
                              {data.stats.last_opened_project || "None yet"}
                            </div>
                          </div>
                          <div className="rounded-xl border border-border/[0.07] bg-card/[0.02] px-3 py-2">
                            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                              Last saved project
                            </div>
                            <div className="font-medium text-foreground mt-0.5 truncate">
                              {data.stats.last_saved_project || "None yet"}
                            </div>
                            <div className="text-[10px] text-muted-foreground mt-0.5">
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
                        <h2 className="text-sm font-semibold text-foreground">Recent Projects</h2>
                        <button
                          type="button"
                          onClick={() => setTab("projects")}
                          className="text-xs text-primary hover:text-primary"
                        >
                          View all →
                        </button>
                      </div>
                      <div className="space-y-2">
                        {data.projects.slice(0, 4).map((p) => (
                          <div
                            key={p.id}
                            className="flex items-center justify-between rounded-xl border border-border/[0.07] bg-card/[0.02] hover:bg-card/[0.05] px-3 py-2.5 transition"
                          >
                            <div className="min-w-0 pr-3">
                              <div className="flex items-center gap-2">
                                <Badge tone={p.language === "java" ? "amber" : "cyan"}>
                                  {p.language.toUpperCase()}
                                </Badge>
                                <span className="text-xs font-semibold text-foreground truncate">{p.name}</span>
                              </div>
                              <div className="text-[11px] text-muted-foreground mt-1">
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
                            <p className="text-xs text-muted-foreground">You have no projects yet.</p>
                            <Button variant="primary" size="xs" onClick={() => setNewProjOpen(true)}>
                              Create your first project
                            </Button>
                          </div>
                        )}
                      </div>
                    </SurfaceCard>

                    <SurfaceCard className="p-5">
                      <div className="flex items-center justify-between mb-3">
                        <h2 className="text-sm font-semibold text-foreground">Recent Activity</h2>
                        <button
                          type="button"
                          onClick={() => setTab("activity")}
                          className="text-xs text-primary hover:text-primary"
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
                              className="flex items-start gap-2.5 rounded-xl border border-border/[0.06] bg-card/[0.02] px-3 py-2 text-xs"
                            >
                              <div
                                className={`flex h-7 w-7 items-center justify-center rounded-lg border shrink-0 mt-0.5 ${meta.tone}`}
                              >
                                {meta.icon}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="font-medium text-foreground truncate">{meta.title}</div>
                                <div className="text-[11px] text-muted-foreground truncate">{meta.description}</div>
                                <div className="text-[10px] text-muted-foreground mt-0.5">
                                  {formatRelativeTime(a.created_at)} · {formatLocalDateTime(a.created_at, browserTz)}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {data.recent_activity.length === 0 && (
                          <p className="text-xs text-muted-foreground py-8 text-center">
                            Your coding and project activity will appear here.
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
