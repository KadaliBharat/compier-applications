import { lazy, Suspense, useEffect, useRef } from "react";
import type { Dispatch, MouseEvent, SetStateAction } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import { AlertTriangle, Code2, FileText, Loader2, RefreshCw, Terminal, WrapText, X } from "lucide-react";
import { ConsolePanel } from "./ConsolePanel";
import { FileTree, type BulkUploadItem } from "./FileTree";
import { LegacyDocxCard } from "./LegacyDocxCard";

const RebodocsNotesEditor = lazy(() =>
  import("./RebodocsNotesEditor").then((m) => ({ default: m.RebodocsNotesEditor }))
);
import { getViewStateForFile, saveViewStateForFile } from "../utils/editorViewState";
import { isDocxPath } from "../utils/legacyDocx";
import { extractNoteId, isNoteTabPath } from "../useProjectNotes";
import { getMonacoLanguage } from "../workspaceStorage";
import { cssVariables } from "../workspaceStyles";
import type { ConsoleChunk, FileNode, Language, NoteDocument, NoteSummary, Project } from "../types";

interface WorkspaceBodyProps {
  userId?: string;
  activeProject: Project | undefined; activeFileNode: FileNode | null; activeFilePath: string | null;
  openTabs: string[]; dirtyPaths: Record<string, boolean>; isDark: boolean; darkTheme?: "cloud-dark" | "codz-dark"; leftWidth: number;
  rightWidth: number; bottomHeight: number; consoleDock: "right" | "bottom"; consoleCollapsed: boolean;
  wordWrap: boolean; mobilePane: "files" | "editor" | "console"; sidebarCollapsed: boolean;
  saveState: "saved" | "saving" | "unsaved" | "error";
  isAuthenticated: boolean;
  authorName: string;
  notes: NoteSummary[];
  activeNote: NoteDocument | null;
  noteLoading: boolean;
  noteLoadStatus?: "idle" | "loading" | "ready" | "not_found" | "error";
  noteLoadError?: string | null;
  onRetryLoadNote?: (noteId?: string) => void;
  noteSearch: string;
  noteSaveState: "saved" | "saving" | "unsaved" | "error";
  setNoteSearch: (q: string) => void;
  resolveNoteTitle: (noteId: string) => string;
  handleSelectNote: (noteId: string) => void;
  handleCreateNote: (title?: string) => Promise<void>;
  handleSaveNoteDocx: (noteId: string, bytes: Uint8Array, filename: string) => Promise<void>;
  handleNoteDirtyChange: (noteId: string, dirty: boolean) => void;
  registerNoteSaveTrigger: (trigger: (() => Promise<void>) | null) => void;
  handleImportDocxNote: (file: File) => Promise<void>;
  handleDownloadNoteDocx: (noteId: string) => Promise<void>;
  handleMigrateLegacyNote: (noteId: string) => Promise<void>;
  handleDownloadNoteBackup: (noteId: string) => Promise<void>;
  handleRenameNote: (noteId: string, newTitle: string) => Promise<void>;
  handleDuplicateNote: (noteId: string) => Promise<void>;
  handleDeleteNote: (noteId: string) => Promise<void>;
  handleFlushNotes: () => Promise<void>;
  handleConvertDocxToNote: (node: FileNode) => Promise<void>;
  onNoteError: (message: string) => void;
  onSwitchToCodeMode: () => void;
  runState: "idle" | "compiling" | "running"; consoleChunks: ConsoleChunk[];
  exitInfo: { code: number; durationMs: number } | null; stdinPreset: string;
  runTarget: { language: Language; entryFile: string }; fontSize: number;
  setActiveFilePath: Dispatch<SetStateAction<string | null>>; setWordWrap: Dispatch<SetStateAction<boolean>>;
  setConsoleCollapsed: Dispatch<SetStateAction<boolean>>; setConsoleDock: Dispatch<SetStateAction<"right" | "bottom">>;
  setStdinPreset: Dispatch<SetStateAction<string>>;
  handleSelectFile: (path: string) => void; handleCreateNode: (path: string, folder: boolean, content?: string) => Promise<void>;
  handleBulkUpload: (items: BulkUploadItem[]) => Promise<void>;
  handleRenameNode: (node: FileNode, path: string, overwrite?: boolean) => Promise<void>;
  handleMoveNode: (node: FileNode, destFolderPath: string, overwrite?: boolean) => Promise<void>;
  handleDeleteNode: (node: FileNode) => Promise<void>; handleSetEntryFile: (path: string) => Promise<void>;
  handleDownloadZip: () => Promise<void>; handleDownloadNode: (node: FileNode) => Promise<void>;
  handleCloseTab: (path: string, event: MouseEvent) => void;
  handleEditorChange: (value: string | undefined) => void;
  handleManualSave: () => Promise<void>;
  handleEditorMount: OnMount;
  startResizeLeft: (event: MouseEvent) => void; startResizeRight: (event: MouseEvent) => void;
  startResizeBottom: (event: MouseEvent) => void; handleStop: () => void; handleNotesChange: (notes: string) => void;
  handleSendInteractiveInput: (line: string) => void; handleSendEof: () => void; clearConsole: () => void;
}

export function WorkspaceBody(props: WorkspaceBodyProps) {
  const { userId, activeProject, activeFileNode, activeFilePath, openTabs, dirtyPaths, isDark, darkTheme = "cloud-dark", leftWidth,
    rightWidth, bottomHeight, consoleDock, consoleCollapsed, wordWrap, mobilePane, sidebarCollapsed,
    saveState, isAuthenticated, authorName, notes, activeNote, noteLoading,
    noteLoadStatus = "loading", noteLoadError = null, onRetryLoadNote,
    noteSearch, noteSaveState,
    setNoteSearch, resolveNoteTitle, handleSelectNote, handleCreateNote, handleSaveNoteDocx,
    handleNoteDirtyChange, registerNoteSaveTrigger, handleImportDocxNote, handleDownloadNoteDocx,
    handleMigrateLegacyNote, handleDownloadNoteBackup,
    handleRenameNote, handleDuplicateNote, handleDeleteNote, handleConvertDocxToNote, onNoteError, onSwitchToCodeMode,
    runState, consoleChunks, exitInfo, stdinPreset, runTarget, fontSize,
    setWordWrap, setConsoleCollapsed, setConsoleDock, setStdinPreset, handleSelectFile,
    handleCreateNode, handleBulkUpload, handleRenameNode, handleMoveNode, handleDeleteNode, handleSetEntryFile,
    handleDownloadZip, handleDownloadNode, handleCloseTab, handleEditorChange,
    handleManualSave, handleEditorMount, startResizeLeft,
    startResizeRight, startResizeBottom, handleStop, handleNotesChange, handleSendInteractiveInput,
    handleSendEof, clearConsole } = props;
  const isNotesMode = isNoteTabPath(activeFilePath);
  const monacoEditorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const viewStatesMemRef = useRef<Map<string, unknown>>(new Map());
  const isRestoringViewRef = useRef(false);
  const viewSaveTimerRef = useRef<number | null>(null);
  const latestScopeRef = useRef<{ userId?: string; projectId?: string }>({ userId, projectId: activeProject?.id });
  latestScopeRef.current = { userId, projectId: activeProject?.id };

  const parseModelFilePath = (uriStr: string, projectId: string): string | null => {
    try {
      const parsed = new URL(uriStr);
      const rawPath = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
      const prefix = `${projectId}/`;
      return rawPath.startsWith(prefix) ? rawPath.slice(prefix.length) : rawPath || null;
    } catch {
      const marker = `/${projectId}/`;
      const idx = uriStr.indexOf(marker);
      return idx >= 0 ? decodeURIComponent(uriStr.slice(idx + marker.length)) : null;
    }
  };

  const saveCurrentModelViewState = () => {
    const editor = monacoEditorRef.current;
    const projectId = latestScopeRef.current.projectId;
    if (!editor || !projectId || isRestoringViewRef.current) return;
    try {
      const model = editor.getModel();
      if (!model) return;
      const uriKey = model.uri.toString();
      const state = editor.saveViewState();
      if (!state) return;
      viewStatesMemRef.current.set(uriKey, state);
      const filePath = parseModelFilePath(uriKey, projectId);
      if (filePath) {
        if (viewSaveTimerRef.current) window.clearTimeout(viewSaveTimerRef.current);
        const uid = latestScopeRef.current.userId;
        viewSaveTimerRef.current = window.setTimeout(() => {
          saveViewStateForFile(uid, projectId, filePath, state);
        }, 120);
      }
    } catch {
      // Editor may be mid-disposal during unmount
    }
  };

  const restoreModelViewState = (editor: Parameters<OnMount>[0], uriKey: string) => {
    const projectId = latestScopeRef.current.projectId;
    const uid = latestScopeRef.current.userId;
    if (!projectId) return;
    const filePath = parseModelFilePath(uriKey, projectId);
    const saved =
      viewStatesMemRef.current.get(uriKey) ??
      (filePath ? getViewStateForFile(uid, projectId, filePath) : null);
    if (!saved) return;
    isRestoringViewRef.current = true;
    try {
      editor.restoreViewState(saved as Parameters<typeof editor.restoreViewState>[0]);
    } catch {
      // Ignore stale serialized view states
    } finally {
      // Keep guard active through Monaco's synchronous scroll/cursor event emissions
      window.setTimeout(() => {
        isRestoringViewRef.current = false;
      }, 0);
    }
  };

  // Capture view state before switching away to another file or Note
  const selectFilePreservingView = (path: string) => {
    if (path !== activeFilePath) {
      saveCurrentModelViewState();
    }
    handleSelectFile(path);
  };

  // Restore cursor, selection, and scroll position on file change (WITHOUT overwriting outgoing model state!)
  useEffect(() => {
    const editor = monacoEditorRef.current;
    if (!editor || !activeProject?.id || !activeFileNode?.path || isNotesMode || isDocxPath(activeFileNode.path)) {
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      const model = editor.getModel();
      if (!model) return;
      restoreModelViewState(editor, model.uri.toString());
    });
    return () => {
      window.cancelAnimationFrame(raf);
    };
  }, [activeProject?.id, activeFileNode?.path, isNotesMode, userId]);

  useEffect(() => {
    return () => {
      if (viewSaveTimerRef.current) window.clearTimeout(viewSaveTimerRef.current);
      // Persist latest captured state synchronously if unmounting while switching to Notes
      const editor = monacoEditorRef.current;
      const projectId = latestScopeRef.current.projectId;
      if (editor && projectId && !isRestoringViewRef.current) {
        try {
          const model = editor.getModel();
          if (model) {
            const uriKey = model.uri.toString();
            const state = editor.saveViewState();
            if (state) {
              viewStatesMemRef.current.set(uriKey, state);
              const fp = parseModelFilePath(uriKey, projectId);
              if (fp) saveViewStateForFile(latestScopeRef.current.userId, projectId, fp, state);
            }
          }
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const wrappedEditorMount: OnMount = (editor, monaco) => {
    monacoEditorRef.current = editor;
    handleEditorMount(editor, monaco);

    // Save synchronously in memory keyed by actual Monaco model URI (never a lagged React ref)
    editor.onDidChangeCursorPosition(saveCurrentModelViewState);
    editor.onDidChangeCursorSelection(saveCurrentModelViewState);
    editor.onDidScrollChange(saveCurrentModelViewState);

    // Restore whenever Monaco switches models (tab click, explorer click, or file create)
    editor.onDidChangeModel((ev) => {
      const newUrl = ev.newModelUrl?.toString();
      if (!newUrl) return;
      isRestoringViewRef.current = true;
      window.requestAnimationFrame(() => {
        restoreModelViewState(editor, newUrl);
        window.setTimeout(() => {
          isRestoringViewRef.current = false;
        }, 0);
      });
    });

    // Restore immediately on initial mount / returning from Notes mode
    const initialModel = editor.getModel();
    if (initialModel) {
      isRestoringViewRef.current = true;
      window.requestAnimationFrame(() => {
        restoreModelViewState(editor, initialModel.uri.toString());
        window.setTimeout(() => {
          isRestoringViewRef.current = false;
        }, 0);
      });
    }
  };

  return (
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Explorer */}
        {!sidebarCollapsed && (
          <div
            style={cssVariables({ "--left-w": `${leftWidth}px` })}
            className={`${
              mobilePane === "files" ? "flex w-full" : "hidden"
            } md:flex md:w-[var(--left-w)] md:shrink-0 h-full`}
          >
            <div className="w-full h-full">
              <FileTree
                userId={userId}
                projectId={activeProject?.id}
                projectName={activeProject?.name}
                nodes={activeProject?.nodes || []}
                activePath={activeFilePath}
                entryFile={activeProject?.entry_file || ""}
                onSelectFile={selectFilePreservingView}
                onCreateNode={handleCreateNode}
                onBulkUpload={handleBulkUpload}
                onRenameNode={handleRenameNode}
                onMoveNode={handleMoveNode}
                onDeleteNode={handleDeleteNode}
                onSetEntryFile={handleSetEntryFile}
                onDownloadZip={handleDownloadZip}
                onDownloadNode={handleDownloadNode}
                notes={notes}
                noteSearch={noteSearch}
                onNoteSearchChange={setNoteSearch}
                onSelectNote={handleSelectNote}
                onCreateNote={handleCreateNote}
                onRenameNote={handleRenameNote}
                onDuplicateNote={handleDuplicateNote}
                onDeleteNote={handleDeleteNote}
                onDownloadNoteDocx={handleDownloadNoteDocx}
                onImportDocxNote={handleImportDocxNote}
                isDark={isDark}
              />
            </div>
          </div>
        )}

        {!sidebarCollapsed && (
          <div
            onMouseDown={startResizeLeft}
            role="separator" aria-label="Resize file explorer" aria-orientation="vertical" tabIndex={0}
            className="hidden md:block w-1 cursor-col-resize bg-transparent hover:bg-primary/60 transition shrink-0"
          />
        )}

        {/* Center Monaco Editor (+ Bottom Console when docked bottom) */}
        <div
          className={`${
            mobilePane === "editor" ? "flex" : "hidden"
          } md:flex flex-1 flex-col min-w-0 h-full`}
        >
          {/* File Tabs */}
          <div
            className={`flex items-center overflow-x-auto border-b shrink-0 ${
              isDark ? "bg-background border-border/[0.07]" : "bg-muted border-border"
            }`}
          >
            {openTabs.map((tabPath) => {
              const active = tabPath === activeFilePath;
              const isNoteTab = isNoteTabPath(tabPath);
              const dirty = !isNoteTab && dirtyPaths[tabPath];
              const name = isNoteTab
                ? resolveNoteTitle(extractNoteId(tabPath))
                : tabPath.split("/").pop() || tabPath;
              return (
                <div
                  key={tabPath}
                  onClick={() => {
                    if (tabPath === activeFilePath) return;
                    selectFilePreservingView(tabPath);
                  }}
                  role="button" tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      if (tabPath === activeFilePath) return;
                      selectFilePreservingView(tabPath);
                    }
                  }}
                  title={isNoteTab ? `Note: ${name}` : tabPath}
                  className={`group flex items-center gap-2 px-3.5 py-2 text-xs border-r cursor-pointer shrink-0 transition ${
                    active
                      ? isDark
                        ? "bg-editor text-foreground border-t-2 border-t-primary border-r-border"
                        : "bg-card text-foreground border-t-2 border-t-primary border-r-border"
                      : isDark
                      ? "text-muted-foreground hover:bg-muted border-r-border"
                      : "text-muted-foreground hover:bg-secondary/60 border-r-border"
                  }`}
                >
                  {isNoteTab ? (
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-blue-600 text-[9px] font-bold text-white shrink-0">
                      W
                    </span>
                  ) : isDocxPath(tabPath) ? (
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-blue-600 text-[9px] font-bold text-white shrink-0">
                      W
                    </span>
                  ) : null}
                  <span className="max-w-[160px] truncate">{name}</span>
                  {dirty && <span className="h-1.5 w-1.5 rounded-full bg-warning" />}
                  <button
                    type="button"
                    onClick={(e) => handleCloseTab(tabPath, e)}
                    className="opacity-50 group-hover:opacity-100 hover:text-destructive rounded"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
            <div className="ml-auto px-3 text-[11px] text-muted-foreground shrink-0 hidden sm:flex items-center gap-2">
              {isNotesMode ? (
                <button
                  type="button"
                  onClick={onSwitchToCodeMode}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-card/[0.04] hover:bg-card/[0.09] px-2.5 py-0.5 text-[11px] font-medium text-foreground transition"
                >
                  <Code2 className="h-3 w-3 text-primary" />
                  Back to Code
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setWordWrap((w) => !w)}
                    title={wordWrap ? "Disable word wrap" : "Enable word wrap"}
                    className={`p-1 rounded-md transition ${
                      wordWrap
                        ? "bg-primary/20 text-primary"
                        : "text-muted-foreground hover:text-foreground hover:bg-card/[0.06]"
                    }`}
                  >
                    <WrapText className="h-3.5 w-3.5" />
                  </button>
                  {consoleCollapsed && (
                    <button
                      type="button"
                      onClick={() => setConsoleCollapsed(false)}
                      className="hidden md:inline-flex items-center gap-1 rounded-md border border-border/10 bg-card/[0.04] hover:bg-card/[0.08] px-2 py-0.5 text-[10px] font-medium text-foreground"
                    >
                      <Terminal className="h-3 w-3 text-success" />
                      Show Console
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Monaco Code Area / Rebodocs Document Editor / Legacy DOCX Card */}
          <div className="flex-1 min-h-0">
            {isNoteTabPath(activeFilePath) ? (
              activeNote ? (
                <Suspense
                  fallback={
                    <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="h-5 w-5 animate-spin text-primary" />
                      <span>Initializing document editor...</span>
                    </div>
                  }
                >
                  <RebodocsNotesEditor
                    note={activeNote}
                    authorName={authorName}
                    isDark={isDark}
                    isGuest={!isAuthenticated}
                    saveState={noteSaveState}
                    onSaveDocx={handleSaveNoteDocx}
                    onDirtyChange={handleNoteDirtyChange}
                    onRegisterSaveTrigger={registerNoteSaveTrigger}
                    onDownloadDocx={handleDownloadNoteDocx}
                    onMigrateLegacyNote={handleMigrateLegacyNote}
                    onDownloadBackup={handleDownloadNoteBackup}
                    onError={onNoteError}
                  />
                </Suspense>
              ) : noteLoadStatus === "not_found" ? (
                <div className="flex h-full items-center justify-center p-6">
                  <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 text-center shadow-xl space-y-3">
                    <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                      <FileText className="h-5 w-5" />
                    </div>
                    <h3 className="text-sm font-semibold text-foreground">Document not found</h3>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {noteLoadError || "This document could not be found in the current project."}
                    </p>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={onSwitchToCodeMode}
                        className="rounded-lg bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition"
                      >
                        Back to Code
                      </button>
                    </div>
                  </div>
                </div>
              ) : noteLoadStatus === "error" ? (
                <div className="flex h-full items-center justify-center p-6">
                  <div className="w-full max-w-md rounded-2xl border border-destructive/30 bg-card p-6 text-center shadow-xl space-y-3">
                    <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-destructive/15 text-destructive">
                      <AlertTriangle className="h-5 w-5" />
                    </div>
                    <h3 className="text-sm font-semibold text-foreground">Could not open document</h3>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {noteLoadError || "Something went wrong while loading this document."}
                    </p>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      {onRetryLoadNote && (
                        <button
                          type="button"
                          onClick={() => onRetryLoadNote(extractNoteId(activeFilePath!))}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Retry
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onSwitchToCodeMode}
                        className="rounded-lg border border-border px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition"
                      >
                        Back to Code
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2.5 text-sm text-muted-foreground">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                  <span className="font-medium text-foreground">
                    Opening {resolveNoteTitle(extractNoteId(activeFilePath!))}...
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {noteLoading ? "Loading document content from storage." : "Preparing document workspace."}
                  </span>
                </div>
              )
            ) : activeFileNode ? (
              isDocxPath(activeFileNode.path) ? (
                <LegacyDocxCard
                  fileNode={activeFileNode}
                  isAuthenticated={isAuthenticated}
                  onDownload={handleDownloadNode}
                  onConvertToNote={handleConvertDocxToNote}
                />
              ) : (
                <Editor
                  height="100%"
                  path={`${activeProject?.id || "guest"}/${activeFileNode.path}`}
                  language={getMonacoLanguage(activeFileNode.path)}
                  value={activeFileNode.content}
                  keepCurrentModel={true}
                  saveViewState={false}
                  theme={isDark ? (darkTheme === "cloud-dark" ? "codz-cloud-dark" : "codz-dark") : "light"}
                  onChange={handleEditorChange}
                  onMount={wrappedEditorMount}
                  options={{
                    fontSize,
                    fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                    minimap: { enabled: false },
                    automaticLayout: true,
                    tabSize: 4,
                    wordWrap: wordWrap ? "on" : "off",
                    quickSuggestions: { other: true, comments: false, strings: true },
                    suggestOnTriggerCharacters: true,
                    parameterHints: { enabled: true },
                    scrollBeyondLastLine: false,
                    padding: { top: 14 },
                    smoothScrolling: true,
                    cursorBlinking: "smooth",
                    renderLineHighlight: "all",
                  }}
                />
              )
            ) : (
              <div className="flex h-full flex-col items-center justify-center text-sm text-muted-foreground space-y-2">
                <p>Select or create a file in the Explorer to start coding.</p>
              </div>
            )}
          </div>

          {/* Bottom-Docked Console (Coding mode only — auto-hidden in Notes mode) */}
          {!isNotesMode && consoleDock === "bottom" && !consoleCollapsed && (
            <>
              <div
                onMouseDown={startResizeBottom}
                role="separator" aria-label="Resize bottom console" aria-orientation="horizontal" tabIndex={0}
                className="hidden md:block h-1 cursor-row-resize bg-transparent hover:bg-primary/60 transition shrink-0"
              />
              <div style={{ height: bottomHeight }} className="hidden md:flex shrink-0 w-full">
                <div className="w-full h-full">
                  <ConsolePanel
                    chunks={consoleChunks}
                    runState={runState}
                    exitInfo={exitInfo}
                    stdinPreset={stdinPreset}
                    notes={activeProject?.notes || ""}
                    dock="bottom"
                    onToggleDock={() => setConsoleDock("right")}
                    onCollapse={() => setConsoleCollapsed(true)}
                    onStop={handleStop}
                    onChangeStdinPreset={setStdinPreset}
                    onChangeNotes={handleNotesChange}
                    onSendInteractiveInput={handleSendInteractiveInput}
                    onSendEof={handleSendEof}
                    onClearConsole={clearConsole}
                    isDark={isDark}
                  />
                </div>
              </div>
            </>
          )}
        </div>

        {/* Right Console / Stdin / Notes (Coding mode only — auto-hidden in Notes mode) */}
        {!isNotesMode && consoleDock === "right" && !consoleCollapsed && (
          <div
            onMouseDown={startResizeRight}
            role="separator" aria-label="Resize console" aria-orientation="vertical" tabIndex={0}
            className="hidden md:block w-1 cursor-col-resize bg-transparent hover:bg-primary/60 transition shrink-0"
          />
        )}

        {!isNotesMode && (!consoleCollapsed || mobilePane === "console") && (
          <div
            style={cssVariables({ "--right-w": `${rightWidth}px` })}
            className={`${
              mobilePane === "console"
                ? "flex w-full"
                : consoleDock === "right" && !consoleCollapsed
                ? "hidden md:flex md:w-[var(--right-w)] md:shrink-0"
                : "hidden"
            } h-full`}
          >
            <div className="w-full h-full">
              <ConsolePanel
                chunks={consoleChunks}
                runState={runState}
                exitInfo={exitInfo}
                stdinPreset={stdinPreset}
                notes={activeProject?.notes || ""}
                dock="right"
                onToggleDock={() => setConsoleDock("bottom")}
                onCollapse={() => setConsoleCollapsed(true)}
                onStop={handleStop}
                onChangeStdinPreset={setStdinPreset}
                onChangeNotes={handleNotesChange}
                onSendInteractiveInput={handleSendInteractiveInput}
                onSendEof={handleSendEof}
                onClearConsole={clearConsole}
                isDark={isDark}
              />
            </div>
          </div>
        )}
      </div>

  );
}
