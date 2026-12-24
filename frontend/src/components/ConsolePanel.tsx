import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  CornerDownLeft,
  FileText,
  Keyboard,
  PanelBottom,
  PanelRight,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { ConsoleChunk } from "../types";

interface ConsolePanelProps {
  chunks: ConsoleChunk[];
  runState: "idle" | "compiling" | "running";
  exitInfo: { code: number; durationMs: number } | null;
  stdinPreset: string;
  notes: string;
  dock: "right" | "bottom";
  onToggleDock: () => void;
  onCollapse: () => void;
  onStop: () => void;
  onChangeStdinPreset: (val: string) => void;
  onChangeNotes: (val: string) => void;
  onSendInteractiveInput: (line: string) => void;
  onSendEof: () => void;
  onClearConsole: () => void;
  isDark: boolean;
}

type Tab = "console" | "stdin" | "notes";

export const ConsolePanel: React.FC<ConsolePanelProps> = ({
  chunks,
  runState,
  exitInfo,
  stdinPreset,
  notes,
  dock,
  onToggleDock,
  onCollapse,
  onStop,
  onChangeStdinPreset,
  onChangeNotes,
  onSendInteractiveInput,
  onSendEof,
  onClearConsole,
  isDark,
}) => {
  const [tab, setTab] = useState<Tab>("console");
  const [liveInput, setLiveInput] = useState("");
  const [copied, setCopied] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chunks]);

  useEffect(() => {
    if (runState === "running" && tab === "console") {
      inputRef.current?.focus();
    }
  }, [runState, tab]);

  const handleSendLine = (e: React.FormEvent) => {
    e.preventDefault();
    if (runState !== "running") return;
    onSendInteractiveInput(liveInput);
    setLiveInput("");
  };

  const handleCopy = async () => {
    const text = chunks.map((c) => c.text).join("");
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      className={`flex flex-col h-full ${dock === "right" ? "border-l" : "border-t"} ${
        isDark ? "bg-editor border-border/[0.07]" : "bg-card border-border"
      }`}
    >
      {/* Tabs Header */}
      <div
        className={`flex items-center justify-between px-2.5 py-2 border-b ${
          isDark ? "bg-background border-border/[0.07]" : "bg-muted border-border"
        }`}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab("console")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
              tab === "console"
                ? isDark
                  ? "bg-card/[0.08] text-foreground border border-border/60"
                  : "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Terminal className="h-3.5 w-3.5 text-success" />
            <span>Console</span>
            {runState !== "idle" && (
              <span className="h-2 w-2 rounded-full bg-success animate-pulse" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab("stdin")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
              tab === "stdin"
                ? isDark
                  ? "bg-card/[0.08] text-foreground border border-border/60"
                  : "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Keyboard className="h-3.5 w-3.5 text-info" />
            <span>Input</span>
            {stdinPreset.trim() && <span className="h-1.5 w-1.5 rounded-full bg-info" />}
          </button>

          <button
            type="button"
            onClick={() => setTab("notes")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
              tab === "notes"
                ? isDark
                  ? "bg-card/[0.08] text-foreground border border-border/60"
                  : "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <FileText className="h-3.5 w-3.5 text-primary" />
            <span>Notes</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          {runState !== "idle" && (
            <button
              type="button"
              onClick={onStop}
              title="Stop process"
              className="inline-flex items-center gap-1 rounded-lg bg-destructive/90 hover:bg-destructive px-2 py-1 text-[11px] font-semibold text-destructive-foreground transition mr-1"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
              Stop
            </button>
          )}
          {tab === "console" && (
            <>
              <button
                type="button"
                title="Copy output"
                onClick={handleCopy}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-card/[0.08] transition"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                title="Clear console"
                onClick={onClearConsole}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-card/[0.08] transition"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onToggleDock}
            title={dock === "right" ? "Move console to bottom" : "Move console to right"}
            className="hidden md:inline-flex p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-card/[0.08] transition"
          >
            {dock === "right" ? <PanelBottom className="h-3.5 w-3.5" /> : <PanelRight className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={onCollapse}
            title="Hide console panel"
            className="hidden md:inline-flex p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-card/[0.08] transition"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      {tab === "console" && (
        <div className="flex-1 flex flex-col min-h-0">
          <div
            role="button"
            tabIndex={0}
            aria-label="Console output. Focus program input while running."
            onClick={() => runState === "running" && inputRef.current?.focus()}
            onKeyDown={(event) => {
              if (runState === "running" && (event.key === "Enter" || event.key === " ")) {
                event.preventDefault();
                inputRef.current?.focus();
              }
            }}
            className={`flex-1 overflow-y-auto p-3.5 font-mono text-[13px] leading-relaxed whitespace-pre-wrap break-words ${
              isDark ? "text-foreground" : "text-foreground"
            }`}
          >
            {chunks.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4 text-muted-foreground space-y-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-card/[0.04] border border-border/[0.07] text-muted-foreground">
                  <Terminal className="h-4 w-4" />
                </div>
                <div className="text-xs max-w-[230px] leading-relaxed">
                  Click <span className="text-success font-semibold">Run</span> or press{" "}
                  <kbd className="px-1.5 py-0.5 rounded bg-card/[0.06] text-foreground border border-border/10 text-[10px]">
                    Ctrl+Enter
                  </kbd>{" "}
                  to execute in the sandbox.
                </div>
              </div>
            ) : (
              chunks.map((c) => (
                <span
                  key={c.id}
                  className={
                    c.kind === "system"
                      ? "text-warning/90"
                      : c.kind === "stderr"
                      ? "text-destructive"
                      : c.kind === "stdin"
                      ? "text-info font-semibold"
                      : isDark
                      ? "text-foreground"
                      : "text-foreground"
                  }
                >
                  {c.text}
                </span>
              ))
            )}
            <div ref={bottomRef} />
          </div>

          {/* Interactive Stdin Bar */}
          <form
            onSubmit={handleSendLine}
            className={`flex items-center gap-2 px-3 py-2 border-t ${
              isDark ? "bg-background border-border/[0.07]" : "bg-muted border-border"
            }`}
          >
            <span className="font-mono text-xs text-success font-bold">&gt;</span>
            <input
              ref={inputRef}
              type="text"
              disabled={runState !== "running"}
              value={liveInput}
              onChange={(e) => setLiveInput(e.target.value)}
              placeholder={
                runState === "running"
                  ? "Type interactive input & press Enter..."
                  : "Interactive stdin active while running"
              }
              className={`flex-1 bg-transparent font-mono text-xs focus:outline-none ${
                isDark
                  ? "text-foreground placeholder-muted-foreground disabled:text-muted-foreground"
                  : "text-foreground placeholder-muted-foreground"
              }`}
            />
            {runState === "running" && (
              <>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-lg bg-primary hover:bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground"
                >
                  Send
                  <CornerDownLeft className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={onSendEof}
                  title="Send End-of-File (Ctrl+D)"
                  className="rounded-lg border border-border/10 hover:bg-card/[0.08] px-2 py-1 text-[11px] text-foreground"
                >
                  EOF
                </button>
              </>
            )}
          </form>
        </div>
      )}

      {tab === "stdin" && (
        <div className="flex-1 flex flex-col p-4 gap-2.5">
          <p className="text-xs text-muted-foreground leading-relaxed">
            Pre-fill standard input lines before clicking{" "}
            <span className="text-success font-medium">Run</span> (for Scanner / input() test cases).
          </p>
          <textarea
            value={stdinPreset}
            onChange={(e) => onChangeStdinPreset(e.target.value)}
            placeholder={"Example:\n6\nAlice"}
            className={`flex-1 w-full resize-none rounded-xl border p-3 font-mono text-xs focus:border-primary focus:outline-none ${
              isDark
                ? "bg-background border-border/10 text-foreground placeholder-muted-foreground"
                : "bg-muted border-border text-foreground placeholder-muted-foreground"
            }`}
          />
        </div>
      )}

      {tab === "notes" && (
        <div className="flex-1 flex flex-col p-4 gap-2.5">
          <p className="text-xs text-muted-foreground leading-relaxed">
            Project scratchpad (autosaved with your workspace).
          </p>
          <textarea
            value={notes}
            onChange={(e) => onChangeNotes(e.target.value)}
            placeholder="Write algorithm notes, time complexity, or problem links..."
            className={`flex-1 w-full resize-none rounded-xl border p-3 font-mono text-xs focus:border-primary focus:outline-none ${
              isDark
                ? "bg-background border-border/10 text-foreground placeholder-muted-foreground"
                : "bg-muted border-border text-foreground placeholder-muted-foreground"
            }`}
          />
        </div>
      )}

      {/* Footer Status */}
      <div
        className={`flex items-center justify-between px-3 py-1.5 border-t text-[11px] ${
          isDark
            ? "bg-background border-border/[0.07] text-muted-foreground"
            : "bg-muted border-border text-muted-foreground"
        }`}
      >
        <div className="flex items-center gap-2">
          {runState === "compiling" && (
            <span className="inline-flex items-center gap-1.5 text-warning font-medium">
              <span className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse" />
              Compiling...
            </span>
          )}
          {runState === "running" && (
            <span className="inline-flex items-center gap-1.5 text-success font-medium">
              <span className="h-1.5 w-1.5 rounded-full bg-success animate-pulse" />
              Running...
            </span>
          )}
          {runState === "idle" && exitInfo && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                exitInfo.code === 0
                  ? "bg-success/15 text-success"
                  : "bg-destructive/15 text-destructive"
              }`}
            >
              Exit {exitInfo.code} · {exitInfo.durationMs}ms
            </span>
          )}
          {runState === "idle" && !exitInfo && <span>Ready</span>}
        </div>
        <span className="text-muted-foreground">Sandboxed · 12s limit</span>
      </div>
    </div>
  );
};
