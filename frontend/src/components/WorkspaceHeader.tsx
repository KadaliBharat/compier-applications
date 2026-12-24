import { useEffect, useRef, useState } from "react";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import {
  Activity,
  AlertCircle,
  BarChart3,
  BookOpen,
  ChevronDown,
  Cloud,
  CloudUpload,
  Code2,
  Files,
  FolderKanban,
  HardDrive,
  LayoutDashboard,
  LogIn,
  LogOut,
  Moon,
  MoreHorizontal,
  PanelLeft,
  Play,
  RefreshCw,
  Save,
  Settings,
  Shield,
  Square,
  Sun,
  Terminal,
  Type,
  Users,
} from "lucide-react";
import type { AdminTab } from "./AdminDashboard";
import type { AuthMode } from "./AuthModal";
import { LanguageSelector } from "./LanguageSelector";
import type { DashboardTab } from "./ProfileDashboard";
import { BrandLogo } from "./ui/BrandLogo";
import { Avatar, Button } from "./ui/Primitives";
import type { Language, Project, User } from "../types";

type ViewMode = "ide" | "projects" | "dashboard" | "admin";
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
  isDark: boolean; darkTheme?: "cloud-dark" | "codz-dark"; user: User | null; activeProject: Project | undefined; projects: Project[];
  filteredDropdownProjects: Project[]; guestListForPopup: Project[]; projectFilter: string;
  projectMenuOpen: boolean; profileMenuOpen: boolean; projectMenuRef: RefObject<HTMLDivElement>;
  profileMenuRef: RefObject<HTMLDivElement>; runState: "idle" | "compiling" | "running";
  runTarget: { language: Language; entryFile: string }; saveState: SaveState; lastSavedStr: string;
  workspaceMode: "code" | "notes"; noteSaveState: SaveState;
  mobilePane: "files" | "editor" | "console";
  fontSize?: number;
  runtimeAvailability?: { python_available?: boolean; java_available?: boolean };
  setSidebarCollapsed: Dispatch<SetStateAction<boolean>>; setProjectMenuOpen: Dispatch<SetStateAction<boolean>>;
  setProjectFilter: Dispatch<SetStateAction<string>>; setNewProjModal: Dispatch<SetStateAction<boolean>>;
  setFontSize: Dispatch<SetStateAction<number>>; setIsDark: Dispatch<SetStateAction<boolean>>;
  onSelectTheme?: (mode: "cloud-dark" | "codz-dark" | "light") => void;
  setProfileMenuOpen: Dispatch<SetStateAction<boolean>>; setAdminTab: Dispatch<SetStateAction<AdminTab>>;
  setViewMode: Dispatch<SetStateAction<ViewMode>>; setAuthInitialMode: Dispatch<SetStateAction<AuthMode>>;
  setAuthModalOpen: Dispatch<SetStateAction<boolean>>; setMobilePane: Dispatch<SetStateAction<"files" | "editor" | "console">>;
  selectProject: (id: string) => Promise<void>; handleDeleteProject: (id: string) => Promise<void>;
  handleImportSingleGuest: (project: Project) => Promise<void>; handleLanguageSwitch: (language: Language) => Promise<void>;
  handleRun: () => void; handleStop: () => void; flushPendingSaves: () => Promise<void>;
  handleManualSave: () => Promise<void>; handleFlushNotes: () => Promise<void>;
  onSwitchToCodeMode: () => void; onSwitchToNotesMode: () => void;
  handleSaveGuestToCloud: () => Promise<void>;
  onOpenMyProjects: () => void;
  openDashboardTab: (tab: DashboardTab) => Promise<void>; handleLogout: () => Promise<void>;
}

export function WorkspaceHeader(props: WorkspaceHeaderProps) {
  const {
    isDark, darkTheme = "cloud-dark", user, activeProject, projects,
    projectMenuOpen, profileMenuOpen, projectMenuRef, profileMenuRef, runState,
    saveState, lastSavedStr, workspaceMode, noteSaveState, mobilePane,
    fontSize = 14, runtimeAvailability,
    setSidebarCollapsed, setProjectMenuOpen, setFontSize, setIsDark, onSelectTheme, setProfileMenuOpen,
    setAdminTab, setViewMode, setAuthInitialMode, setAuthModalOpen, setMobilePane,
    selectProject, handleLanguageSwitch, handleRun, handleStop,
    flushPendingSaves, handleManualSave, handleFlushNotes, onSwitchToCodeMode,
    onSwitchToNotesMode, handleSaveGuestToCloud, onOpenMyProjects, openDashboardTab, handleLogout,
  } = props;

  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target instanceof Node ? e.target : null;
      if (moreMenuRef.current && target && !moreMenuRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [moreMenuOpen]);

  const recentProjects = [...projects]
    .sort((a, b) => new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime())
    .slice(0, 5);
  const isNotesMode = workspaceMode === "notes";
  const activeSaveState = isNotesMode ? noteSaveState : saveState;
  const visibleMobilePanes = isNotesMode
    ? [
        { id: "files" as const, label: "Files", icon: <FolderKanban className="h-3.5 w-3.5" /> },
        { id: "editor" as const, label: "Notes", icon: <BookOpen className="h-3.5 w-3.5" /> },
      ]
    : mobilePanes;

  const dividerClass = "hidden xl:block h-5 w-px bg-border/20 shrink-0";

  return (
    <>
      {/* Simplified 4-Group Top Navigation: Workspace | Language | Execution | Account */}
      <header
        className={`relative z-30 flex items-center justify-between gap-2 px-3 py-2 border-b shrink-0 ${
          isDark
            ? "bg-nav border-border"
            : "bg-card border-border"
        }`}
      >
        {/* GROUP 1: Workspace (Sidebar Toggle, Logo, Project Selector, Code / Notes) */}
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            title="Show or hide the Files sidebar"
            aria-label="Toggle File Explorer"
            className={`hidden md:inline-flex p-1.5 rounded-lg transition shrink-0 ${
              isDark ? "text-muted-foreground hover:bg-card/[0.08] hover:text-foreground" : "text-muted-foreground hover:bg-muted"
            }`}
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <div className="hidden sm:block shrink-0">
            <BrandLogo size="sm" isDark={isDark} />
          </div>
          <div className="sm:hidden shrink-0">
            <BrandLogo size="sm" showWordmark={false} isDark={isDark} />
          </div>

          {/* Project Selector */}
          <div ref={projectMenuRef} className="relative min-w-0 max-w-[160px] sm:max-w-[190px] xl:max-w-[215px]">
            <button
              type="button"
              title={`Current project: ${activeProject?.name || "Workspace"} — click to switch or manage projects`}
              onClick={() => setProjectMenuOpen((v) => !v)}
              className={`flex w-full min-w-0 items-center gap-1.5 rounded-xl border px-2 sm:px-2.5 py-1.5 text-xs font-medium transition ${
                isDark
                  ? "border-border/15 bg-card/[0.04] hover:bg-card/[0.08] text-foreground"
                  : "border-border bg-muted hover:bg-secondary text-foreground"
              }`}
            >
              {activeProject && (
                <span
                  className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                    activeProject.language === "java"
                      ? "bg-warning/15 text-warning"
                      : "bg-info/15 text-info"
                  }`}
                >
                  {activeProject.language === "java" ? "JAVA" : "PY"}
                </span>
              )}
              <span className="truncate">{activeProject?.name || "Workspace"}</span>
              <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0 ml-auto" />
            </button>

            {projectMenuOpen && (
              <div
                className={`absolute left-0 mt-2 w-64 rounded-2xl border shadow-2xl z-40 p-2 animate-scale-in ${
                  isDark ? "bg-popover border-border/15" : "bg-card border-border"
                }`}
              >
                <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Recent Projects
                </div>
                <div className="space-y-0.5">
                  {recentProjects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => { void selectProject(p.id); }}
                      className={`w-full flex items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                        p.id === activeProject?.id
                          ? "bg-primary/20 text-primary font-medium"
                          : isDark
                          ? "hover:bg-card/[0.06] text-foreground"
                          : "hover:bg-muted text-foreground"
                      }`}
                    >
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md shrink-0 ${
                          p.language === "java"
                            ? "bg-warning/15 text-warning"
                            : "bg-info/15 text-info"
                        }`}
                      >
                        {p.language === "java" ? "JAVA" : "PY"}
                      </span>
                      <span className="truncate">{p.name}</span>
                    </button>
                  ))}
                </div>

                <div className="mt-2 pt-2 border-t border-border/[0.08]">
                  <button
                    type="button"
                    onClick={onOpenMyProjects}
                    className="w-full flex items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold text-primary hover:bg-primary/15 transition"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <FolderKanban className="h-3.5 w-3.5" />
                      View All Projects
                    </span>
                    <span className="text-[11px]">→</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Code / Notes Switch */}
          <div
            className={`hidden sm:flex shrink-0 items-center rounded-xl p-0.5 border ${
              isDark ? "bg-card/[0.03] border-border/15" : "bg-muted border-border"
            }`}
          >
            <button
              type="button"
              onClick={onSwitchToCodeMode}
              title="Open the Java/Python code editor and console"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                !isNotesMode
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>Code</span>
            </button>
            <button
              type="button"
              onClick={onSwitchToNotesMode}
              title="Open full-screen Notes & Word documents workspace"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                isNotesMode
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Notes</span>
            </button>
          </div>
        </div>

        {/* GROUP 2 & 3: Programming Language + Execution */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {/* GROUP 2: Searchable Language Selector (Coding mode only) */}
          {!isNotesMode && (
            <LanguageSelector
              selectedLanguage={activeProject?.language || "python"}
              isDark={isDark}
              runtimeAvailability={runtimeAvailability}
              onSelectLanguage={(lang) => { void handleLanguageSwitch(lang); }}
            />
          )}

          {!isNotesMode && <span className={dividerClass} aria-hidden="true" />}

          {/* GROUP 3: Execution (Run / Stop + Save Status) */}
          {!isNotesMode ? (
            runState === "idle" ? (
              <Button
                variant="emerald"
                size="sm"
                onClick={handleRun}
                title="Compile and run your program (Ctrl+Enter)"
                className="px-3 sm:px-4"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Run</span>
              </Button>
            ) : (
              <Button
                variant="danger"
                size="sm"
                onClick={handleStop}
                title="Stop the running program"
                className="px-3 sm:px-4"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>Stop</span>
              </Button>
            )
          ) : (
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-primary/35 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary">
              <BookOpen className="h-3.5 w-3.5" />
              Notes Mode
            </span>
          )}

          {activeSaveState === "error" ? (
            <button
              type="button"
              onClick={() => { void (isNotesMode ? handleFlushNotes() : flushPendingSaves()); }}
              title="Some changes failed to save — click to retry"
              className="inline-flex items-center gap-1 rounded-xl border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-xs font-medium text-destructive hover:bg-destructive/20 transition"
            >
              <AlertCircle className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Retry</span>
              <RefreshCw className="h-3 w-3" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => { void (isNotesMode ? handleFlushNotes() : handleManualSave()); }}
              title={
                isNotesMode
                  ? "Save note now (Ctrl+S)"
                  : activeSaveState === "saving"
                  ? "Saving changes to your account..."
                  : lastSavedStr
                  ? `Saved at ${lastSavedStr} — click to save now (Ctrl+S)`
                  : "Save file now (Ctrl+S)"
              }
              className={`hidden md:inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                activeSaveState === "saving" || activeSaveState === "unsaved"
                  ? "border-warning/35 bg-warning/10 text-warning"
                  : isDark
                  ? "border-border/15 bg-card/[0.03] hover:bg-card/[0.07] text-foreground"
                  : "border-border bg-card hover:bg-muted text-foreground"
              }`}
            >
              <Save className={`h-3.5 w-3.5 ${activeSaveState === "saving" ? "animate-pulse" : "text-primary"}`} />
              <span>
                {activeSaveState === "saving"
                  ? "Saving..."
                  : activeSaveState === "unsaved"
                  ? "Unsaved"
                  : "Saved"}
              </span>
            </button>
          )}
        </div>

        {/* GROUP 4: Account (Cloud Status, More Menu, Profile / Sign In) */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Cloud / Guest Storage Indicator */}
          <span
            title={
              user
                ? "Signed in — projects are saved securely to the cloud"
                : "Guest mode — projects are saved locally in this browser"
            }
            className={`hidden 2xl:inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
              user
                ? "border-success/30 bg-success/10 text-success"
                : "border-warning/30 bg-warning/10 text-warning"
            }`}
          >
            {user ? <Cloud className="h-3 w-3" /> : <HardDrive className="h-3 w-3" />}
            <span>{user ? "Cloud" : "Guest"}</span>
          </span>

          {/* More Menu: Editor Settings (Font Size, Theme) & Import Guest */}
          <div ref={moreMenuRef} className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={moreMenuOpen}
              aria-label="More options and editor settings"
              title="More options: font size, theme & import guest files"
              onClick={() => setMoreMenuOpen((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-xl border px-2 py-1.5 text-xs font-medium transition ${
                isDark
                  ? "border-border/15 bg-card/[0.03] text-foreground hover:bg-card/[0.08]"
                  : "border-border bg-card text-foreground hover:bg-muted"
              }`}
            >
              <MoreHorizontal className="h-4 w-4" />
              <span className="hidden lg:inline">More</span>
            </button>

            {moreMenuOpen && (
              <div
                role="menu"
                className={`absolute right-0 top-full mt-2 w-60 rounded-2xl border shadow-2xl z-50 p-2 text-xs animate-scale-in ${
                  isDark ? "bg-popover border-border/15 text-foreground" : "bg-card border-border text-foreground"
                }`}
              >
                <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Editor Settings
                </div>

                {!isNotesMode && (
                  <div className="flex items-center justify-between rounded-xl px-2.5 py-2">
                    <span className="inline-flex items-center gap-2 text-foreground">
                      <Type className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Font size</span>
                    </span>
                    <div className="flex items-center gap-1 rounded-lg border border-border/20 bg-background/60 p-0.5">
                      <button
                        type="button"
                        onClick={() => setFontSize((s) => Math.max(11, s - 1))}
                        title="Decrease font size"
                        aria-label="Decrease editor font size"
                        className="rounded px-2 py-0.5 hover:bg-muted transition font-semibold"
                      >
                        A-
                      </button>
                      <span className="px-1 text-[11px] font-mono text-muted-foreground">
                        {fontSize}
                      </span>
                      <button
                        type="button"
                        onClick={() => setFontSize((s) => Math.min(22, s + 1))}
                        title="Increase font size"
                        aria-label="Increase editor font size"
                        className="rounded px-2 py-0.5 hover:bg-muted transition font-semibold"
                      >
                        A+
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-1 px-1 py-1">
                  <div className="flex items-center gap-2 px-1.5 pb-0.5 text-[11px] text-muted-foreground">
                    {isDark ? <Moon className="h-3.5 w-3.5 text-primary" /> : <Sun className="h-3.5 w-3.5 text-warning" />}
                    <span>Theme</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: "cloud-dark" as const, label: "Cloud", active: isDark && darkTheme === "cloud-dark" },
                        { id: "codz-dark" as const, label: "Classic", active: isDark && darkTheme === "codz-dark" },
                        { id: "light" as const, label: "Light", active: !isDark },
                      ]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          if (onSelectTheme) onSelectTheme(opt.id);
                          else setIsDark(opt.id !== "light");
                        }}
                        className={`rounded-lg border px-2 py-1 text-[10px] font-semibold transition ${
                          opt.active
                            ? "border-primary bg-primary/15 text-primary"
                            : "border-border bg-background/50 text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Mobile quick mode toggle */}
                <div className="sm:hidden my-1 border-t border-border/[0.08] pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      if (isNotesMode) onSwitchToCodeMode();
                      else onSwitchToNotesMode();
                    }}
                    className="w-full flex items-center gap-2 rounded-xl px-2.5 py-2 hover:bg-primary/15 transition"
                  >
                    {isNotesMode ? <Code2 className="h-3.5 w-3.5 text-primary" /> : <BookOpen className="h-3.5 w-3.5 text-indigo-400" />}
                    <span>Switch to {isNotesMode ? "Code Editor" : "Notes Workspace"}</span>
                  </button>
                </div>

                <div className="my-1 border-t border-border/[0.08]" />
                <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Storage
                </div>
                <div className="flex items-center justify-between rounded-xl px-2.5 py-1.5 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-2">
                    {user ? <Cloud className="h-3.5 w-3.5 text-success" /> : <HardDrive className="h-3.5 w-3.5 text-warning" />}
                    <span>{user ? "Cloud Account" : "Guest (Browser Local)"}</span>
                  </span>
                </div>

                {user && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void handleSaveGuestToCloud();
                    }}
                    className="w-full flex items-center gap-2 rounded-xl px-2.5 py-2 hover:bg-primary/15 transition text-left"
                  >
                    <CloudUpload className="h-3.5 w-3.5 text-primary" />
                    <span>Import Guest Workspaces</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenMyProjects();
                  }}
                  className="w-full flex items-center gap-2 rounded-xl px-2.5 py-2 hover:bg-primary/15 transition text-left"
                >
                  <FolderKanban className="h-3.5 w-3.5 text-success" />
                  <span>Manage All Projects</span>
                </button>
              </div>
            )}
          </div>

          {/* Profile Dropdown or Sign In */}
          {user ? (
            <div ref={profileMenuRef} className="relative flex items-center">
              <button
                type="button"
                title={`Signed in as ${user.name} (${user.role.toUpperCase()})`}
                onClick={() => setProfileMenuOpen((v) => !v)}
                className={`flex items-center gap-2 rounded-xl border px-2 py-1 text-xs transition ${
                  user.role === "admin"
                    ? isDark
                      ? "border-warning/35 bg-warning/[0.07] hover:bg-warning/[0.14] text-foreground"
                      : "border-warning/40 bg-warning/15 hover:bg-warning/25 text-foreground"
                    : isDark
                    ? "border-border/15 bg-card/[0.04] hover:bg-card/[0.08] text-foreground"
                    : "border-border bg-card hover:bg-muted text-foreground"
                }`}
              >
                <Avatar name={user.name} src={user.avatar_url} size="xs" />
                <span className="hidden xl:inline max-w-[100px] truncate font-medium">
                  {user.name}
                </span>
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
                    isDark ? "bg-popover border-border/15 text-foreground" : "bg-card border-border text-foreground"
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
                        onClick={() => {
                          if (item.tab === "projects") {
                            onOpenMyProjects();
                          } else {
                            void openDashboardTab(item.tab);
                          }
                        }}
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
              title="Sign in or create a free cloud account"
              onClick={() => {
                setAuthInitialMode("login");
                setAuthModalOpen(true);
              }}
            >
              <LogIn className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign In</span>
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
