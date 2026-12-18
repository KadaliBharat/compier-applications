import React from "react";
import { Clock, FileCode2, Folder, FolderKanban, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { CodingHeatmap } from "./CodingHeatmap";
import { Badge, Button, SurfaceCard } from "./ui/Primitives";
import { formatActivityItem, formatLocalDateTime, formatRelativeTime } from "../utils/activityLabels";
import type { DashboardTab, FilesSort, ProjectSort } from "./profileTypes";
import type { CodingPeriod, DashboardData, Language, ProjectSummary } from "../types";

interface ProfileLibraryPanelsProps {
  tab: DashboardTab;
  data: DashboardData;
  browserTz: string;
  search: string;
  setSearch: React.Dispatch<React.SetStateAction<string>>;
  langFilter: "all" | Language;
  setLangFilter: React.Dispatch<React.SetStateAction<"all" | Language>>;
  sortBy: ProjectSort;
  setSortBy: React.Dispatch<React.SetStateAction<ProjectSort>>;
  projectsPage: number;
  setProjectsPage: React.Dispatch<React.SetStateAction<number>>;
  totalProjPages: number;
  pagedProjects: ProjectSummary[];
  setNewProjOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setNewProjLang: React.Dispatch<React.SetStateAction<Language>>;
  onOpenProject: (projectId: string) => void;
  setRenamingProj: React.Dispatch<React.SetStateAction<ProjectSummary | null>>;
  setRenameVal: React.Dispatch<React.SetStateAction<string>>;
  setDeletingProj: React.Dispatch<React.SetStateAction<ProjectSummary | null>>;
  filesSubTab: "files" | "folders";
  setFilesSubTab: React.Dispatch<React.SetStateAction<"files" | "folders">>;
  filesSearch: string;
  setFilesSearch: React.Dispatch<React.SetStateAction<string>>;
  filesProjectFilter: string;
  setFilesProjectFilter: React.Dispatch<React.SetStateAction<string>>;
  filesSortBy: FilesSort;
  setFilesSortBy: React.Dispatch<React.SetStateAction<FilesSort>>;
  filteredFiles: DashboardData["saved_files"];
  filteredFolders: DashboardData["saved_folders"];
  activityPage: number;
  setActivityPage: React.Dispatch<React.SetStateAction<number>>;
  totalActivityPages: number;
  periodLoading: boolean;
  setPeriod: React.Dispatch<React.SetStateAction<CodingPeriod>>;
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}
function parseProjectSort(value: string): ProjectSort {
  return value === "created" || value === "name" ? value : "updated";
}
function parseFilesSort(value: string): FilesSort {
  return value === "name" || value === "updated" ? value : "hierarchy";
}

export const ProfileLibraryPanels: React.FC<ProfileLibraryPanelsProps> = (props) => {
  const {
    tab, data, browserTz, search, setSearch, langFilter, setLangFilter, sortBy, setSortBy,
    projectsPage, setProjectsPage, totalProjPages, pagedProjects, periodLoading, setPeriod,
    setNewProjOpen, setNewProjLang, onOpenProject, setRenamingProj, setRenameVal,
    setDeletingProj, filesSubTab, setFilesSubTab, filesSearch, setFilesSearch,
    filesProjectFilter, setFilesProjectFilter, filesSortBy, setFilesSortBy,
    filteredFiles, filteredFolders, activityPage, setActivityPage, totalActivityPages,
  } = props;

  return (
    <>
              {/* MY PROJECTS */}
              {tab === "projects" && (
                <div className="space-y-5 animate-fade-in">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold text-foreground tracking-tight">My Projects</h2>
                      <p className="text-xs text-muted-foreground">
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
                        <Plus className="h-3.5 w-3.5 text-warning" />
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
                      <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-muted-foreground" />
                      <input
                        type="text"
                        placeholder="Search your projects..."
                        aria-label="Search your projects"
                        value={search}
                        onChange={(e) => {
                          setSearch(e.target.value);
                          setProjectsPage(1);
                        }}
                        className="w-full rounded-xl border border-border/10 bg-card/[0.03] pl-10 pr-3 py-2 text-xs text-foreground placeholder-muted-foreground focus:border-primary focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-1 rounded-xl border border-border/10 bg-card/[0.03] p-1 text-xs">
                      {(["all", "python", "java"] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => {
                            setLangFilter(f);
                            setProjectsPage(1);
                          }}
                          className={`px-3 py-1 rounded-lg font-medium capitalize transition ${
                            langFilter === f ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                    <select
                      aria-label="Sort your projects"
                      value={sortBy}
                      onChange={(e) => setSortBy(parseProjectSort(e.target.value))}
                      className="rounded-xl border border-border/10 bg-card px-3 py-2 text-xs text-foreground focus:outline-none"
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
                                ? "bg-gradient-to-br from-warning/25 via-warning/40 to-card"
                                : "bg-gradient-to-br from-info/25 via-primary/40 to-card"
                            }`}
                          >
                            <Badge tone={isJava ? "amber" : "cyan"}>
                              {isJava ? "JAVA" : "PYTHON"}
                            </Badge>
                            <span className="font-mono text-[10px] text-foreground bg-background/30 px-2 py-0.5 rounded-md">
                              {p.entry_file}
                            </span>
                          </div>

                          <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                            <div>
                              <h3 className="text-sm font-bold text-foreground truncate">{p.name}</h3>
                              <div className="flex items-center gap-2 mt-2 text-xs text-foreground">
                                <span className="font-semibold text-[11px] uppercase text-muted-foreground">
                                  {p.language.toUpperCase()}
                                </span>
                                <span className="text-muted-foreground">|</span>
                                <span>{pluralize(p.file_count, "file")}</span>
                                <span className="text-muted-foreground">|</span>
                                <span>{pluralize(p.folder_count, "folder")}</span>
                              </div>
                              <div className="mt-2.5 text-[11px] text-muted-foreground flex items-center gap-1.5">
                                <Clock className="h-3 w-3 shrink-0" />
                                <span>Last updated: {formatLocalDateTime(p.updated_at, browserTz)}</span>
                              </div>
                            </div>

                            <div className="flex items-center justify-between pt-3 border-t border-border/[0.07]">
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
                                  className="p-1.5 rounded-lg text-muted-foreground hover:bg-card/[0.08] hover:text-foreground"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Delete project"
                                  onClick={() => setDeletingProj(p)}
                                  className="p-1.5 rounded-lg text-muted-foreground hover:bg-destructive/20 hover:text-destructive"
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
                        <FolderKanban className="h-8 w-8 text-muted-foreground mx-auto" />
                        <p className="text-sm font-medium text-foreground">No projects found</p>
                        <p className="text-xs text-muted-foreground">
                          Try clearing your search filter or create a new Java or Python project.
                        </p>
                      </SurfaceCard>
                    )}
                  </div>

                  {totalProjPages > 1 && (
                    <div className="flex items-center justify-between text-xs text-muted-foreground pt-1">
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
                      <h2 className="text-lg font-bold text-foreground tracking-tight">Saved Files &amp; Folders</h2>
                      <p className="text-xs text-muted-foreground">
                        Browse all {pluralize(data.saved_files.length, "file")} and{" "}
                        {pluralize(data.saved_folders.length, "folder")} across your projects.
                      </p>
                    </div>
                    <div className="flex items-center gap-1 rounded-xl border border-border/10 bg-card/[0.03] p-1 text-xs">
                      <button
                        type="button"
                        onClick={() => setFilesSubTab("files")}
                        className={`px-3 py-1 rounded-lg font-medium transition ${
                          filesSubTab === "files" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Saved Files ({data.saved_files.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setFilesSubTab("folders")}
                        className={`px-3 py-1 rounded-lg font-medium transition ${
                          filesSubTab === "folders" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Folders ({data.saved_folders.length})
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <div className="relative flex-1">
                      <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-muted-foreground" />
                      <input
                        type="text"
                        placeholder="Search by file name, folder path, or project..."
                        aria-label="Search saved files and folders"
                        value={filesSearch}
                        onChange={(e) => setFilesSearch(e.target.value)}
                        className="w-full rounded-xl border border-border/10 bg-card/[0.03] pl-10 pr-3 py-2 text-xs text-foreground placeholder-muted-foreground focus:border-primary focus:outline-none"
                      />
                    </div>
                    <select
                      aria-label="Filter saved files by project"
                      value={filesProjectFilter}
                      onChange={(e) => setFilesProjectFilter(e.target.value)}
                      className="rounded-xl border border-border/10 bg-card px-3 py-2 text-xs text-foreground focus:outline-none"
                    >
                      <option value="all">All Projects</option>
                      {data.projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Sort saved files and folders"
                      value={filesSortBy}
                      onChange={(e) => setFilesSortBy(parseFilesSort(e.target.value))}
                      className="rounded-xl border border-border/10 bg-card px-3 py-2 text-xs text-foreground focus:outline-none"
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
                          <thead className="bg-card/[0.02] text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border/[0.07]">
                            <tr>
                              <th className="px-4 py-3 font-semibold">File Name</th>
                              <th className="px-4 py-3 font-semibold">Type</th>
                              <th className="px-4 py-3 font-semibold">Parent Project</th>
                              <th className="px-4 py-3 font-semibold">Folder Path</th>
                              <th className="px-4 py-3 font-semibold">Last Modified</th>
                              <th className="px-4 py-3 font-semibold text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {filteredFiles.map((f) => (
                              <tr key={f.id} className="hover:bg-card/[0.02] transition">
                                <td className="px-4 py-3 font-medium text-foreground whitespace-nowrap">
                                  <div className="flex items-center gap-2">
                                    <FileCode2 className="h-3.5 w-3.5 text-success shrink-0" />
                                    <span>{f.name}</span>
                                    <span className="text-[10px] text-muted-foreground font-normal shrink-0">
                                      ({formatBytes(f.size_bytes)})
                                    </span>
                                  </div>
                                </td>
                                <td className="px-4 py-3 whitespace-nowrap">
                                  <Badge tone={f.file_type === "JAVA" ? "amber" : f.file_type === "PY" ? "cyan" : "slate"}>
                                    {f.file_type}
                                  </Badge>
                                </td>
                                <td className="px-4 py-3 text-foreground whitespace-nowrap">{f.project_name}</td>
                                <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                                  {f.folder_path ? `${f.folder_path}/` : "Project root (/)"}
                                </td>
                                <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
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
                                <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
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
                          <thead className="bg-card/[0.02] text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border/[0.07]">
                            <tr>
                              <th className="px-4 py-3 font-semibold">Folder Name</th>
                              <th className="px-4 py-3 font-semibold">Folder Path</th>
                              <th className="px-4 py-3 font-semibold">Parent Project</th>
                              <th className="px-4 py-3 font-semibold">Updated</th>
                              <th className="px-4 py-3 font-semibold text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {filteredFolders.map((d) => {
                              const depth = Math.min(4, Math.max(0, d.path.split("/").filter(Boolean).length - 1));
                              return (
                                <tr key={d.id} className="hover:bg-card/[0.02] transition">
                                  <td className="px-4 py-3 font-medium text-foreground whitespace-nowrap">
                                    <div
                                      className="flex items-center gap-2"
                                      style={filesSortBy === "hierarchy" && depth > 0 ? { paddingLeft: `${depth * 18}px` } : undefined}
                                    >
                                      {filesSortBy === "hierarchy" && depth > 0 && (
                                        <span className="text-muted-foreground select-none font-mono text-[11px]">└</span>
                                      )}
                                      <Folder className="h-3.5 w-3.5 text-primary shrink-0" />
                                      <span>{d.name}</span>
                                    </div>
                                  </td>
                                  <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">{d.path}/</td>
                                  <td className="px-4 py-3 text-foreground whitespace-nowrap">
                                  <span className="mr-2">{d.project_name}</span>
                                  <Badge tone={d.project_language === "java" ? "amber" : "cyan"}>
                                    {d.project_language.toUpperCase()}
                                  </Badge>
                                </td>
                                <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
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
                                <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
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
                        <h2 className="text-base font-bold text-foreground">Activity Timeline</h2>
                        <p className="text-xs text-muted-foreground">
                          A clear history of your sign-ins, projects, saved files, and code runs ({data.total_activity_count} events).
                        </p>
                      </div>
                    </div>

                    <div className="relative pl-6 space-y-4 before:absolute before:left-[13px] before:top-2 before:bottom-2 before:w-px before:bg-card/10">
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
                                <span className="text-xs font-semibold text-foreground">{meta.title}</span>
                                {meta.statusLabel && (
                                  <Badge tone={meta.statusLabel === "Failed" ? "rose" : "emerald"}>
                                    {meta.statusLabel}
                                  </Badge>
                                )}
                              </div>
                              <div className="text-xs text-foreground mt-0.5">{meta.description}</div>
                              <div className="text-[11px] text-muted-foreground mt-0.5">
                                {formatLocalDateTime(a.created_at, browserTz)}
                              </div>
                            </div>
                            <span className="text-[11px] text-muted-foreground shrink-0 whitespace-nowrap">
                              {formatRelativeTime(a.created_at)}
                            </span>
                          </div>
                        );
                      })}
                      {data.recent_activity.length === 0 && (
                        <p className="text-xs text-muted-foreground py-4">No activity recorded yet.</p>
                      )}
                    </div>

                    {totalActivityPages > 1 && (
                      <div className="flex items-center justify-between pt-3 border-t border-border/[0.07] text-xs text-muted-foreground">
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


    </>
  );
};
