import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import { Activity, AlertCircle, BarChart3, BookOpen, ChevronDown, Cloud, CloudUpload, Code2, Files, FolderKanban, HardDrive, LayoutDashboard, LogIn, LogOut, Moon, PanelLeft, Play, Plus, RefreshCw, Save, Settings, Shield, Square, Sun, Terminal, Trash2, Users } from "lucide-react";
import type { AdminTab } from "./AdminDashboard";
import type { AuthMode } from "./AuthModal";
import type { DashboardTab } from "./ProfileDashboard";
import { BrandLogo } from "./ui/BrandLogo";
import { Avatar, Badge, Button } from "./ui/Primitives";
import type { Language, Project, User } from "../types";

type ViewMode = "ide" | "dashboard" | "admin";
type SaveState = "saved" | "saving" | "unsaved" | "error";
const adminMenuItems: Array<{ label: string; tab: AdminTab; icon: ReactNode }> = [
  { label: "Admin Dashboard", tab: "overview", icon: <Shield className="h-3.5 w-3.5 text-warning" /> },
  { label: "User Management", tab: "users", icon: <Users className="h-3.5 w-3.5 text-primary" /> },
  { label: "Project Overview", tab: "projects", icon: <FolderKanban className="h-3.5 w-3.5 text-success" /> },
  { label: "Login & Activity Logs", tab: "logs", icon: <Activity className="h-3.5 w-3.5 text-info" /> },
  { label: "Platform Analytics", tab: "analytics", icon: <BarChart3 className="h-3.5 w-3.5 text-primary" /> },
];
const profileMenuItems: Array<{ label: string; tab: DashboardTab; icon: ReactNode }> = [
  { label: "My Dashboard", tab: "overview", icon: <LayoutDashboard className="h-3.5 w-3.5 text-primary" /> },
  { label: "My Projects", tab: "projects", icon: <FolderKanban className="h-3.5 w-3.5 text-success" /> },
  { label: "Files & Folders", tab: "files", icon: <Files className="h-3.5 w-3.5 text-info" /> },
  { label: "Coding Activity", tab: "activity", icon: <Activity className="h-3.5 w-3.5 text-warning" /> },
  { label: "Account Settings", tab: "settings", icon: <Settings className="h-3.5 w-3.5 text-info" /> },
  { label: "Security & Sessions", tab: "security", icon: <Shield className="h-3.5 w-3.5 text-primary" /> },
];
const mobilePanes = [
  { id: "files", label: "Files", icon: <FolderKanban className="h-3.5 w-3.5" /> },
  { id: "editor", label: "Editor", icon: <Code2 className="h-3.5 w-3.5" /> },
  { id: "console", label: "Console", icon: <Terminal className="h-3.5 w-3.5" /> },
] as const;

interface WorkspaceHeaderProps {
  isDark: boolean; user: User | null; activeProject: Project | undefined; projects: Project[];
  filteredDropdownProjects: Project[]; guestListForPopup: Project[]; projectFilter: string;
  projectMenuOpen: boolean; profileMenuOpen: boolean; projectMenuRef: RefObject<HTMLDivElement>;
  profileMenuRef: RefObject<HTMLDivElement>; runState: "idle" | "compiling" | "running";
  runTarget: { language: Language; entryFile: string }; saveState: SaveState; lastSavedStr: string;
  workspaceMode: "code" | "notes"; noteSaveState: SaveState;
  mobilePane: "files" | "editor" | "console";
  setSidebarCollapsed: Dispatch<SetStateAction<boolean>>; setProjectMenuOpen: Dispatch<SetStateAction<boolean>>;
  setProjectFilter: Dispatch<SetStateAction<string>>; setNewProjModal: Dispatch<SetStateAction<boolean>>;
  setFontSize: Dispatch<SetStateAction<number>>; setIsDark: Dispatch<SetStateAction<boolean>>;
  setProfileMenuOpen: Dispatch<SetStateAction<boolean>>; setAdminTab: Dispatch<SetStateAction<AdminTab>>;
  setViewMode: Dispatch<SetStateAction<ViewMode>>; setAuthInitialMode: Dispatch<SetStateAction<AuthMode>>;
  setAuthModalOpen: Dispatch<SetStateAction<boolean>>; setMobilePane: Dispatch<SetStateAction<"files" | "editor" | "console">>;
  selectProject: (id: string) => Promise<void>; handleDeleteProject: (id: string) => Promise<void>;
  handleImportSingleGuest: (project: Project) => Promise<void>; handleLanguageSwitch: (language: Language) => Promise<void>;
  handleRun: () => void; handleStop: () => void; flushPendingSaves: () => Promise<void>;
  handleManualSave: () => Promise<void>; handleFlushNotes: () => Promise<void>;
  onSwitchToCodeMode: () => void; onSwitchToNotesMode: () => void;
  handleSaveGuestToCloud: () => Promise<void>;
  openDashboardTab: (tab: DashboardTab) => Promise<void>; handleLogout: () => Promise<void>;
}

export function WorkspaceHeader(props: WorkspaceHeaderProps) {
  const { isDark, user, activeProject, projects, filteredDropdownProjects, guestListForPopup,
    projectFilter, projectMenuOpen, profileMenuOpen, projectMenuRef, profileMenuRef, runState,
    runTarget, saveState, lastSavedStr, workspaceMode, noteSaveState, mobilePane, setSidebarCollapsed, setProjectMenuOpen,
    setProjectFilter, setNewProjModal, setFontSize, setIsDark, setProfileMenuOpen, setAdminTab,
    setViewMode, setAuthInitialMode, setAuthModalOpen, setMobilePane, selectProject,
    handleDeleteProject, handleImportSingleGuest, handleLanguageSwitch, handleRun, handleStop,
    flushPendingSaves, handleManualSave, handleFlushNotes, onSwitchToCodeMode, onSwitchToNotesMode,
    handleSaveGuestToCloud, openDashboardTab, handleLogout } = props;
  const isNotesMode = workspaceMode === "notes";
  const activeSaveState = isNotesMode ? noteSaveState : saveState;
  const visibleMobilePanes = isNotesMode
    ? [
        { id: "files" as const, label: "Files", icon: <FolderKanban className="h-3.5 w-3.5" /> },
        { id: "editor" as const, label: "Notes", icon: <BookOpen className="h-3.5 w-3.5" /> },
      ]
    : mobilePanes;
  return (
    <>
      {/* Compact Premium Top Navigation */}
      <header
        className={`relative z-30 flex items-center justify-between px-3 py-2 border-b shrink-0 gap-2 ${
          isDark
            ? "bg-background/95 border-border/[0.07] backdrop-blur-md"
            : "bg-card border-border"
        }`}
      >
        {/* Left: Brand, Sidebar Toggle, Workspace Picker, Language Pill */}
        <div className="flex min-w-0 items-center gap-1.5 lg:gap-2">
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            title="Toggle File Explorer" aria-label="Toggle File Explorer"
            className={`hidden md:inline-flex p-1.5 rounded-lg transition ${
              isDark ? "text-muted-foreground hover:bg-card/[0.07] hover:text-foreground" : "text-muted-foreground hover:bg-muted"
            }`}
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <div className="hidden sm:block">
            <BrandLogo size="sm" isDark={isDark} />
          </div>
          <div className="hidden 2xl:block">
            <Badge tone="amber">Learning workspace</Badge>
          </div>
          <div className="sm:hidden">
            <BrandLogo size="sm" showWordmark={false} isDark={isDark} />
          </div>

          {/* Workspace Picker */}
          <div ref={projectMenuRef} className="relative min-w-0 max-w-[145px] xl:max-w-[190px] shrink">
            <button
              type="button"
              onClick={() => setProjectMenuOpen((v) => !v)}
              className={`flex w-full min-w-0 items-center gap-1.5 rounded-xl border px-2 sm:px-2.5 py-1.5 text-xs font-medium transition ${
                isDark
                  ? "border-border/10 bg-card/[0.04] hover:bg-card/[0.08] text-foreground"
                  : "border-border bg-muted hover:bg-muted text-foreground"
              }`}
            >
              <FolderKanban className="h-3.5 w-3.5 text-primary shrink-0" />
              <span className="truncate">{activeProject?.name || "Workspace"}</span>
              <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
            </button>

            {projectMenuOpen && (
                <div
                  className={`absolute left-0 mt-2 w-80 rounded-2xl border shadow-2xl z-40 p-2.5 animate-scale-in ${
                    isDark ? "bg-popover border-border/10" : "bg-card border-border"
                  }`}
                >
                  <input
                    autoFocus
                    type="text"
                    placeholder="Search projects..." aria-label="Search projects"
                    value={projectFilter}
                    onChange={(e) => setProjectFilter(e.target.value)}
                    className={`w-full mb-2 rounded-xl border px-3 py-1.5 text-xs focus:border-primary focus:outline-none ${
                      isDark ? "bg-editor border-border/10 text-foreground" : "bg-muted border-border text-foreground"
                    }`}
                  />

                  <div className="max-h-72 overflow-y-auto space-y-2.5 pr-0.5">
                    {user && (
                      <div>
                        <div className="px-2 pb-1 flex items-center justify-between">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-success">
                            Cloud Projects
                          </span>
                          <span className="text-[10px] text-muted-foreground">{filteredDropdownProjects.length}</span>
                        </div>
                        <div className="space-y-0.5">
                          {filteredDropdownProjects.map((p) => (
                            <div
                              key={p.id}
                              onClick={() => { void selectProject(p.id); }}
                              role="button" tabIndex={0}
                              onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void selectProject(p.id); } }}
                              className={`group flex items-center justify-between rounded-xl px-2.5 py-2 text-xs cursor-pointer transition ${
                                p.id === activeProject?.id
                                  ? "bg-primary/20 text-primary font-medium"
                                  : isDark
                                  ? "hover:bg-card/[0.06] text-foreground"
                                  : "hover:bg-muted text-foreground"
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md ${
                                    p.language === "java"
                                      ? "bg-warning/15 text-warning"
                                      : "bg-info/15 text-info"
                                  }`}
                                >
                                  {p.language === "java" ? "JAVA" : "PY"}
                                </span>
                                <span className="truncate">{p.name}</span>
                              </div>
                              {projects.length > 1 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleDeleteProject(p.id);
                                  }}
                                  aria-label="Delete workspace" className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-muted-foreground hover:text-destructive"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div>
                      <div className="px-2 pb-1 flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-warning">
                          Guest Workspaces (Local)
                        </span>
                        <span className="text-[10px] text-muted-foreground">{guestListForPopup.length}</span>
                      </div>
                      <div className="space-y-0.5">
                        {guestListForPopup.map((gp) => (
                          <div
                            key={gp.id}
                            onClick={() => { if (!user) void selectProject(gp.id); else void handleImportSingleGuest(gp); }}
                            role="button" tabIndex={0}
                            onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (!user) void selectProject(gp.id); else void handleImportSingleGuest(gp); } }}
                            className={`group flex items-center justify-between rounded-xl px-2.5 py-2 text-xs cursor-pointer transition ${
                              !user && gp.id === activeProject?.id
                                ? "bg-primary/20 text-primary font-medium"
                                : isDark
                                ? "hover:bg-card/[0.06] text-foreground"
                                : "hover:bg-muted text-foreground"
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md ${
                                  gp.language === "java"
                                    ? "bg-warning/15 text-warning"
                                    : "bg-info/15 text-info"
                                }`}
                              >
                                {gp.language === "java" ? "JAVA" : "PY"}
                              </span>
                              <span className="truncate">{gp.name}</span>
                            </div>
                            {user ? (
                              <span className="text-[10px] font-semibold text-primary group-hover:text-primary shrink-0">
                                Import →
                              </span>
                            ) : (
                              projects.length > 1 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleDeleteProject(gp.id);
                                  }}
                                  aria-label="Delete workspace" className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-muted-foreground hover:text-destructive"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="mt-2 pt-2 border-t border-border/[0.08]">
                    <button
                      type="button"
                      onClick={() => {
                        setProjectMenuOpen(false);
                        setNewProjModal(true);
                      }}
                      className="w-full flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-primary hover:bg-primary/15 transition"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      New Project Workspace
                    </button>
                  </div>
                </div>
            )}
          </div>

          {/* Workspace Mode Switcher: Coding vs Notes */}
          <div
            className={`hidden sm:flex shrink-0 items-center rounded-xl p-0.5 border ${
              isDark ? "bg-card/[0.03] border-border/10" : "bg-muted border-border"
            }`}
          >
            <button
              type="button"
              onClick={onSwitchToCodeMode}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                !isNotesMode
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title="Switch to Coding workspace"
            >
              <Code2 className="h-3.5 w-3.5" />
              Code
            </button>
            <button
              type="button"
              onClick={onSwitchToNotesMode}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                isNotesMode
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title="Switch to dedicated Notes workspace"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Notes
            </button>
          </div>

          {/* Language Segmented Switcher (Coding mode only) */}
          {!isNotesMode && (
            <div
              className={`hidden md:flex shrink-0 items-center rounded-xl p-0.5 border ${
                isDark ? "bg-card/[0.03] border-border/10" : "bg-muted border-border"
              }`}
            >
              <button
                type="button"
                onClick={() => { void handleLanguageSwitch("python"); }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                  activeProject?.language === "python"
                    ? "bg-gradient-to-r from-info to-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-info" />
                Python
              </button>
              <button
                type="button"
                onClick={() => { void handleLanguageSwitch("java"); }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                  activeProject?.language === "java"
                    ? "bg-gradient-to-r from-warning to-warning text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                Java
              </button>
            </div>
          )}
        </div>

        {/* Center: Run/Stop (Coding mode) or Notes badge (Notes mode) + Save Indicator + Storage Badge */}
        <div className="flex shrink-0 items-center gap-2">
          {!isNotesMode ? (
            runState === "idle" ? (
              <Button
                variant="emerald"
                size="sm"
                onClick={handleRun}
                title={`Compile & Run ${runTarget.entryFile} (Ctrl+Enter)`}
                className="px-4"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Run</span>
              </Button>
            ) : (
              <Button variant="danger" size="sm" onClick={handleStop} className="px-4">
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>Stop</span>
              </Button>
            )
          ) : (
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 text-xs font-semibold text-indigo-400">
              <BookOpen className="h-3.5 w-3.5" />
              Notes Workspace
            </span>
          )}

          {activeSaveState === "error" ? (
            <button
              type="button"
              onClick={() => { void (isNotesMode ? handleFlushNotes() : flushPendingSaves()); }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-xs font-medium text-destructive hover:bg-destructive/20 transition"
            >
              <AlertCircle className="h-3.5 w-3.5" />
              <span>Retry</span>
              <RefreshCw className="h-3 w-3" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => { void (isNotesMode ? handleFlushNotes() : handleManualSave()); }}
              title={isNotesMode ? "Save note (Ctrl+S)" : "Save file (Ctrl+S)"}
              className={`hidden md:inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs transition ${
                isDark
                  ? "border-border/10 bg-card/[0.03] hover:bg-card/[0.07] text-foreground"
                  : "border-border bg-card hover:bg-muted text-foreground"
              }`}
            >
              <Save className="h-3.5 w-3.5 text-primary" />
              <span>
                {activeSaveState === "saving"
                  ? "Saving..."
                  : activeSaveState === "unsaved"
                  ? "Unsaved*"
                  : user
                  ? !isNotesMode && lastSavedStr
                    ? (
                      <>
                        <span className="hidden 2xl:inline">Saved {lastSavedStr}</span>
                        <span className="2xl:hidden">Saved</span>
                      </>
                    )
                    : "Saved"
                  : "Saved"}
              </span>
            </button>
          )}

          <div className="hidden 2xl:flex">
            {user ? (
              <Badge tone="emerald">
                <Cloud className="h-3 w-3" /> Cloud
              </Badge>
            ) : (
              <Badge tone="amber">
                <HardDrive className="h-3 w-3" /> Guest Local
              </Badge>
            )}
          </div>
        </div>

        {/* Right: Font Controls (Coding mode), Theme, Auth / Profile Avatar Dropdown */}
        <div className="flex shrink-0 items-center gap-1.5">
          {!isNotesMode && (
            <div
              className={`hidden lg:flex items-center rounded-xl border text-[11px] ${
                isDark ? "border-border/10 bg-card/[0.03] text-muted-foreground" : "border-border bg-card text-muted-foreground"
              }`}
            >
              <button
                type="button"
                onClick={() => setFontSize((s) => Math.max(11, s - 1))}
                className="px-2 py-1 hover:text-foreground transition"
                title="Decrease editor font size" aria-label="Decrease editor font size"
              >
                A-
              </button>
              <span className="h-3 w-px bg-card/10" />
              <button
                type="button"
                onClick={() => setFontSize((s) => Math.min(22, s + 1))}
                className="px-2 py-1 hover:text-foreground transition"
                title="Increase editor font size" aria-label="Increase editor font size"
              >
                A+
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setIsDark((d) => !d)}
            title="Toggle Dark/Light Theme" aria-label="Toggle color theme"
            className={`p-1.5 rounded-xl border transition ${
              isDark
                ? "border-border/10 bg-card/[0.03] text-foreground hover:text-foreground hover:bg-card/[0.08]"
                : "border-border bg-card text-foreground hover:bg-muted"
            }`}
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {user ? (
            <div ref={profileMenuRef} className="relative flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => { void handleSaveGuestToCloud(); }}
                title="Import local guest workspaces into your cloud account"
                className="hidden 2xl:inline-flex items-center gap-1 rounded-xl border border-border/10 bg-card/[0.03] hover:bg-card/[0.08] px-2.5 py-1.5 text-xs text-foreground transition"
              >
                <CloudUpload className="h-3.5 w-3.5 text-primary" />
                <span className="hidden xl:inline">Import Guest</span>
              </button>

              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                className={`flex items-center gap-2 rounded-xl border px-2 py-1 text-xs transition ${
                  user.role === "admin"
                    ? isDark
                      ? "border-warning/35 bg-warning/[0.07] hover:bg-warning/[0.14] text-foreground"
                      : "border-warning/40 bg-warning/15 hover:bg-warning/25 text-foreground"
                    : isDark
                    ? "border-border/10 bg-card/[0.04] hover:bg-card/[0.08] text-foreground"
                    : "border-border bg-card hover:bg-muted text-foreground"
                }`}
              >
                <Avatar name={user.name} src={user.avatar_url} size="xs" />
                <span className="hidden sm:inline max-w-[105px] truncate font-medium">
                  {user.name}
                </span>
                <span className="hidden sm:inline text-muted-foreground">|</span>
                <span
                  className={`hidden sm:inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${
                    user.role === "admin"
                      ? "bg-warning/20 text-warning border border-warning/40"
                      : "bg-info/15 text-info border border-info/30"
                  }`}
                >
                  {user.role === "admin" ? "ADMIN" : "USER"}
                </span>
                <ChevronDown className="h-3 w-3 text-muted-foreground" />
              </button>

              {profileMenuOpen && (
                  <div
                    className={`absolute right-0 top-full mt-2 w-64 rounded-2xl border shadow-2xl z-50 p-2 text-xs animate-scale-in ${
                      isDark ? "bg-popover border-border/10 text-foreground" : "bg-card border-border text-foreground"
                    }`}
                  >
                  <div className="flex items-center gap-2.5 px-2.5 py-2 border-b border-border/[0.08] mb-1.5">
                    <Avatar name={user.name} src={user.avatar_url} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-semibold text-foreground truncate">{user.name}</span>
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[9px] font-bold tracking-wider shrink-0 ${
                            user.role === "admin"
                              ? "bg-warning/20 text-warning border border-warning/40"
                              : "bg-info/15 text-info border border-info/30"
                          }`}
                        >
                          {user.role === "admin" ? "ADMIN" : "USER"}
                        </span>
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate">@{user.username}</div>
                      {user.email && (
                        <div className="text-[10px] text-muted-foreground truncate">{user.email}</div>
                      )}
                    </div>
                  </div>
                  {user.role === "admin" ? (
                    <>
                      {adminMenuItems.map((item) => (
                        <button
                          key={item.label}
                          type="button"
                          onClick={() => {
                            setProfileMenuOpen(false);
                            setAdminTab(item.tab);
                            setViewMode("admin");
                          }}
                          className="w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-warning/15 transition"
                        >
                          {item.icon}
                          <span>{item.label}</span>
                        </button>
                      ))}
                      <div className="my-1 border-t border-border/[0.06]" />
                      <button
                        type="button"
                        onClick={() => { void openDashboardTab("settings"); }}
                        className="w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-primary/15 transition"
                      >
                        <Settings className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>Account Settings</span>
                      </button>
                    </>
                  ) : (
                    profileMenuItems.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => { void openDashboardTab(item.tab); }}
                        className="w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-primary/15 transition"
                      >
                        {item.icon}
                        <span>{item.label}</span>
                      </button>
                    ))
                  )}
                  <div className="my-1.5 border-t border-border/[0.08]" />
                  <button
                    type="button"
                    onClick={() => { void handleLogout(); }}
                    className="w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-destructive/15 text-destructive transition"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Logout</span>
                  </button>
                  </div>
              )}
            </div>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setAuthInitialMode("login");
                setAuthModalOpen(true);
              }}
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Sign In</span>
            </Button>
          )}
        </div>
      </header>

      {/* Mobile / Tablet Pane Switcher */}
      <div
        className={`flex md:hidden items-center justify-around border-b px-2 py-1.5 text-xs ${
          isDark ? "bg-background border-border/[0.07]" : "bg-muted border-border"
        }`}
      >
        {visibleMobilePanes.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMobilePane(m.id)}
            className={`flex-1 flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition ${
              mobilePane === m.id
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {m.icon}
            {m.label}
          </button>
        ))}
      </div>

    </>
  );
}
