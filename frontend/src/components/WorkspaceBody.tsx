import type { Dispatch, MouseEvent, SetStateAction } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import { Terminal, WrapText, X } from "lucide-react";
import { ConsolePanel } from "./ConsolePanel";
import { FileTree, type BulkUploadItem } from "./FileTree";
import { WordEditor } from "./WordEditor";
import { isDocxPath } from "../utils/docxCodec";
import { getMonacoLanguage } from "../workspaceStorage";
import { cssVariables } from "../workspaceStyles";
import type { ConsoleChunk, FileNode, Language, Project } from "../types";

interface WorkspaceBodyProps {
  activeProject: Project | undefined; activeFileNode: FileNode | null; activeFilePath: string | null;
  openTabs: string[]; dirtyPaths: Record<string, boolean>; isDark: boolean; leftWidth: number;
  rightWidth: number; bottomHeight: number; consoleDock: "right" | "bottom"; consoleCollapsed: boolean;
  wordWrap: boolean; mobilePane: "files" | "editor" | "console"; sidebarCollapsed: boolean;
  saveState: "saved" | "saving" | "unsaved" | "error";
  runState: "idle" | "compiling" | "running"; consoleChunks: ConsoleChunk[];
  exitInfo: { code: number; durationMs: number } | null; stdinPreset: string;
  runTarget: { language: Language; entryFile: string }; fontSize: number;
  setActiveFilePath: Dispatch<SetStateAction<string | null>>; setWordWrap: Dispatch<SetStateAction<boolean>>;
  setConsoleCollapsed: Dispatch<SetStateAction<boolean>>; setConsoleDock: Dispatch<SetStateAction<"right" | "bottom">>;
  setStdinPreset: Dispatch<SetStateAction<string>>;
  handleSelectFile: (path: string) => void; handleCreateNode: (path: string, folder: boolean, content?: string) => Promise<void>;
  handleBulkUpload: (items: BulkUploadItem[]) => Promise<void>; handleRenameNode: (node: FileNode, path: string) => Promise<void>;
  handleDeleteNode: (node: FileNode) => Promise<void>; handleSetEntryFile: (path: string) => Promise<void>;
  handleDownloadZip: () => Promise<void>; handleDownloadNode: (node: FileNode) => Promise<void>;
  handleCloseTab: (path: string, event: MouseEvent) => void;
  handleEditorChange: (value: string | undefined) => void;
  handleWordDocumentChange: (nodeId: string, nextContent: string) => void;
  handleManualSave: () => Promise<void>;
  handleEditorMount: OnMount;
  startResizeLeft: (event: MouseEvent) => void; startResizeRight: (event: MouseEvent) => void;
  startResizeBottom: (event: MouseEvent) => void; handleStop: () => void; handleNotesChange: (notes: string) => void;
  handleSendInteractiveInput: (line: string) => void; handleSendEof: () => void; clearConsole: () => void;
}

export function WorkspaceBody(props: WorkspaceBodyProps) {
  const { activeProject, activeFileNode, activeFilePath, openTabs, dirtyPaths, isDark, leftWidth,
    rightWidth, bottomHeight, consoleDock, consoleCollapsed, wordWrap, mobilePane, sidebarCollapsed,
    saveState, runState, consoleChunks, exitInfo, stdinPreset, runTarget, fontSize, setActiveFilePath,
    setWordWrap, setConsoleCollapsed, setConsoleDock, setStdinPreset, handleSelectFile,
    handleCreateNode, handleBulkUpload, handleRenameNode, handleDeleteNode, handleSetEntryFile,
    handleDownloadZip, handleDownloadNode, handleCloseTab, handleEditorChange,
    handleWordDocumentChange, handleManualSave, handleEditorMount, startResizeLeft,
    startResizeRight, startResizeBottom, handleStop, handleNotesChange, handleSendInteractiveInput,
    handleSendEof, clearConsole } = props;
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
                nodes={activeProject?.nodes || []}
                activePath={activeFilePath}
                entryFile={activeProject?.entry_file || ""}
                onSelectFile={handleSelectFile}
                onCreateNode={handleCreateNode}
                onBulkUpload={handleBulkUpload}
                onRenameNode={handleRenameNode}
                onDeleteNode={handleDeleteNode}
                onSetEntryFile={handleSetEntryFile}
                onDownloadZip={handleDownloadZip}
                onDownloadNode={handleDownloadNode}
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
              const dirty = dirtyPaths[tabPath];
              const name = tabPath.split("/").pop() || tabPath;
              return (
                <div
                  key={tabPath}
                  onClick={() => setActiveFilePath(tabPath)}
                  role="button" tabIndex={0}
                  onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setActiveFilePath(tabPath); } }}
                  title={tabPath}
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
                  {isDocxPath(tabPath) && (
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-blue-600 text-[9px] font-bold text-white shrink-0">
                      W
                    </span>
                  )}
                  <span>{name}</span>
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
              <button
                type="button"
                onClick={() => setWordWrap((w) => !w)}
                title={wordWrap ? "Disable word wrap" : "Enable word wrap"}
                className={`p-1 rounded-md transition ${
                  wordWrap
                    ? "bg-primary/20 text-primary"
                    : "text-muted-foreground hover:text-primary-foreground hover:bg-card/[0.06]"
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
              <span className="hidden lg:inline">Run target:</span>
              <span className="rounded-md bg-success/10 border border-success/20 px-2 py-0.5 text-success font-mono text-[10px]">
                {runTarget.entryFile}
              </span>
            </div>
          </div>

          {/* Monaco Code Area / Word Document Editor */}
          <div className="flex-1 min-h-0">
            {activeFileNode ? (
              isDocxPath(activeFileNode.path) ? (
                <WordEditor
                  fileNode={activeFileNode}
                  saveState={saveState}
                  onChange={handleWordDocumentChange}
                  onManualSave={handleManualSave}
                  onDownloadDocx={handleDownloadNode}
                />
              ) : (
                <Editor
                  height="100%"
                  path={activeFileNode.path}
                  language={getMonacoLanguage(activeFileNode.path)}
                  value={activeFileNode.content}
                  theme={isDark ? "codz-dark" : "light"}
                  onChange={handleEditorChange}
                  onMount={handleEditorMount}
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

          {/* Bottom-Docked Console (Desktop) */}
          {consoleDock === "bottom" && !consoleCollapsed && (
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

        {/* Right Console / Stdin / Notes */}
        {(consoleDock === "right" && !consoleCollapsed) && (
          <div
            onMouseDown={startResizeRight}
            role="separator" aria-label="Resize console" aria-orientation="vertical" tabIndex={0}
            className="hidden md:block w-1 cursor-col-resize bg-transparent hover:bg-primary/60 transition shrink-0"
          />
        )}

        {(!consoleCollapsed || mobilePane === "console") && (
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
