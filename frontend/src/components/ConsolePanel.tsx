import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, CornerDownLeft, FileText, Terminal, Trash2 } from "lucide-react";
import { ConsoleChunk } from "../types";

interface ConsolePanelProps {
  chunks: ConsoleChunk[];
  runState: "idle" | "compiling" | "running";
  exitInfo: { code: number; durationMs: number } | null;
  stdinPreset: string;
  notes: string;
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
      className={`flex flex-col h-full border-l ${
        isDark ? "bg-[#0a0f1d] border-slate-800" : "bg-white border-slate-200"
      }`}
    >
      {/* Top Tabs Header */}
      <div
        className={`flex items-center justify-between px-3 py-1.5 border-b ${
          isDark ? "bg-[#0d1323] border-slate-800" : "bg-slate-50 border-slate-200"
        }`}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab("console")}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition ${
              tab === "console"
                ? isDark
                  ? "bg-slate-800 text-white"
                  : "bg-white text-slate-900 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Terminal className="h-3.5 w-3.5 text-emerald-400" />
            Console
            {runState !== "idle" && (
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab("stdin")}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition ${
              tab === "stdin"
                ? isDark
                  ? "bg-slate-800 text-white"
                  : "bg-white text-slate-900 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Input (Stdin)
            {stdinPreset.trim() && (
              <span className="h-1.5 w-1.5 rounded-full bg-blue-400" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab("notes")}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition ${
              tab === "notes"
                ? isDark
                  ? "bg-slate-800 text-white"
                  : "bg-white text-slate-900 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <FileText className="h-3.5 w-3.5 text-amber-400" />
            Notes
          </button>
        </div>

        <div className="flex items-center gap-1">
          {tab === "console" && (
            <>
              <button
                type="button"
                title="Copy output"
                onClick={handleCopy}
                className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800/70 transition"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                title="Clear console"
                onClick={onClearConsole}
                className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800/70 transition"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Tab Body */}
      {tab === "console" && (
        <div className="flex-1 flex flex-col min-h-0">
          <div
            onClick={() => runState === "running" && inputRef.current?.focus()}
            className={`flex-1 overflow-y-auto p-3.5 font-mono text-[13px] leading-relaxed whitespace-pre-wrap break-words ${
              isDark ? "text-slate-100" : "text-slate-800"
            }`}
          >
            {chunks.length === 0 ? (
              <div className="text-slate-500 text-xs">
                Click <span className="text-emerald-400 font-semibold">Run</span> (or press{" "}
                <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                  Ctrl+Enter
                </kbd>
                ) to compile &amp; execute your code.
              </div>
            ) : (
              chunks.map((c) => (
                <span
                  key={c.id}
                  className={
                    c.kind === "system"
                      ? "text-amber-400/90"
                      : c.kind === "stderr"
                      ? "text-rose-400"
                      : c.kind === "stdin"
                      ? "text-cyan-400 font-semibold"
                      : isDark
                      ? "text-slate-100"
                      : "text-slate-900"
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
              isDark ? "bg-[#0d1323] border-slate-800" : "bg-slate-50 border-slate-200"
            }`}
          >
            <span className="font-mono text-xs text-emerald-400 font-bold">&gt;</span>
            <input
              ref={inputRef}
              type="text"
              disabled={runState !== "running"}
              value={liveInput}
              onChange={(e) => setLiveInput(e.target.value)}
              placeholder={
                runState === "running"
                  ? "Type interactive input & press Enter..."
                  : "Interactive input active when program is running"
              }
              className={`flex-1 bg-transparent font-mono text-xs focus:outline-none ${
                isDark
                  ? "text-white placeholder-slate-600 disabled:text-slate-600"
                  : "text-slate-900 placeholder-slate-400"
              }`}
            />
            {runState === "running" && (
              <>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded bg-blue-600 hover:bg-blue-500 px-2 py-1 text-[11px] font-medium text-white"
                >
                  Send
                  <CornerDownLeft className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={onSendEof}
                  title="Send End-of-File (Ctrl+D) to stdin"
                  className="rounded border border-slate-700 hover:bg-slate-800 px-2 py-1 text-[11px] text-slate-300"
                >
                  EOF
                </button>
              </>
            )}
          </form>
        </div>
      )}

      {tab === "stdin" && (
        <div className="flex-1 flex flex-col p-3.5 gap-2">
          <p className="text-xs text-slate-400">
            Optional: Pre-fill standard input lines before clicking{" "}
            <span className="text-emerald-400 font-medium">Run</span> (useful for Scanner / input() test cases).
          </p>
          <textarea
            value={stdinPreset}
            onChange={(e) => onChangeStdinPreset(e.target.value)}
            placeholder={"Example:\n5\nAlice"}
            className={`flex-1 w-full resize-none rounded-lg border p-3 font-mono text-xs focus:border-blue-500 focus:outline-none ${
              isDark
                ? "bg-[#0d1323] border-slate-800 text-slate-100 placeholder-slate-600"
                : "bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400"
            }`}
          />
        </div>
      )}

      {tab === "notes" && (
        <div className="flex-1 flex flex-col p-3.5 gap-2">
          <p className="text-xs text-slate-400">
            Personal notes &amp; problem scratchpad (saved automatically with your project).
          </p>
          <textarea
            value={notes}
            onChange={(e) => onChangeNotes(e.target.value)}
            placeholder="Write algorithm notes, edge cases, or interview prompts..."
            className={`flex-1 w-full resize-none rounded-lg border p-3 font-mono text-xs focus:border-blue-500 focus:outline-none ${
              isDark
                ? "bg-[#0d1323] border-slate-800 text-slate-100 placeholder-slate-600"
                : "bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400"
            }`}
          />
        </div>
      )}

      {/* Footer Status Bar */}
      <div
        className={`flex items-center justify-between px-3 py-1.5 border-t text-[11px] ${
          isDark ? "bg-[#0d1323] border-slate-800 text-slate-400" : "bg-slate-50 border-slate-200 text-slate-600"
        }`}
      >
        <div className="flex items-center gap-2">
          {runState === "compiling" && <span className="text-amber-400 font-medium">Compiling...</span>}
          {runState === "running" && <span className="text-emerald-400 font-medium">Running...</span>}
          {runState === "idle" && exitInfo && (
            <span className={exitInfo.code === 0 ? "text-emerald-400" : "text-rose-400"}>
              Exited ({exitInfo.code}) in {exitInfo.durationMs}ms
            </span>
          )}
          {runState === "idle" && !exitInfo && <span>Ready</span>}
        </div>
        <span className="text-slate-500">15s timeout · 256MB cap</span>
      </div>
    </div>
  );
};
