import { useCallback, useEffect, useRef, useState } from "react";
import { getRunnerWsUrl } from "./api";
import type { AuthProviders, ConsoleChunk, Project, User } from "./types";
import { isBinaryDocumentNode } from "./utils/legacyDocx";

interface RunTarget {
  language: "java" | "python";
  entryFile: string;
}

interface CodeRunnerOptions {
  activeProject: Project | undefined;
  runTarget: RunTarget;
  providers: AuthProviders;
  user: User | null;
  showToast: (message: string) => void;
  onRequireAuth: () => void;
  onRunStart: () => void;
}

function messageField(message: object, key: string): unknown {
  return Reflect.get(message, key);
}

export function useCodeRunner({
  activeProject,
  runTarget,
  providers,
  user,
  showToast,
  onRequireAuth,
  onRunStart,
}: CodeRunnerOptions) {
  const [runState, setRunState] = useState<"idle" | "compiling" | "running">("idle");
  const [consoleChunks, setConsoleChunks] = useState<ConsoleChunk[]>([]);
  const [exitInfo, setExitInfo] = useState<{ code: number; durationMs: number } | null>(null);
  const [stdinPreset, setStdinPreset] = useState("");
  const wsRef = useRef<WebSocket | null>(null);
  const stopTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (stopTimerRef.current) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    wsRef.current?.close();
    wsRef.current = null;
    setRunState("idle");
  }, [user?.id, activeProject?.id]);

  const appendChunk = useCallback((kind: ConsoleChunk["kind"], text: string) => {
    setConsoleChunks((previous) => [
      ...previous,
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind, text },
    ]);
  }, []);

  const handleRun = useCallback(() => {
    if (!activeProject || runState !== "idle") return;
    const guestExecAllowed = providers.allow_guest_execution && !providers.require_auth_for_execution;
    if (!user && !guestExecAllowed) {
      onRequireAuth();
      showToast("Sign in or create an account to execute code securely.");
      return;
    }

    onRunStart();
    wsRef.current?.close();
    setConsoleChunks([]);
    setExitInfo(null);
    setRunState(runTarget.language === "java" ? "compiling" : "running");

    const ws = new WebSocket(getRunnerWsUrl());
    wsRef.current = ws;
    const filesPayload = (activeProject.nodes || [])
      .filter((node) => !node.is_folder && !isBinaryDocumentNode(node))
      .map((node) => ({ path: node.path, content: node.content }));

    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({
        type: "start",
        language: runTarget.language,
        entry_file: runTarget.entryFile,
        files: filesPayload,
        stdin: stdinPreset,
      }));
    });

    ws.addEventListener("message", (event) => {
      try {
        const parsed: unknown = JSON.parse(String(event.data));
        if (typeof parsed !== "object" || parsed === null) return;
        const type = messageField(parsed, "type");
        const data = messageField(parsed, "data");
        if (type === "status") {
          setRunState(messageField(parsed, "state") === "compiling" ? "compiling" : "running");
        } else if (type === "system" && typeof data === "string") {
          appendChunk("system", data);
        } else if (type === "stdout" && typeof data === "string") {
          appendChunk("stdout", data);
        } else if (type === "stderr" && typeof data === "string") {
          appendChunk("stderr", data);
        } else if (type === "exit") {
          const code = messageField(parsed, "code");
          const duration = messageField(parsed, "duration_ms");
          setExitInfo({
            code: typeof code === "number" ? code : 0,
            durationMs: typeof duration === "number" ? duration : 0,
          });
          setRunState("idle");
        }
      } catch {
        appendChunk("stderr", "Received an unreadable runner message.\n");
      }
    });

    ws.addEventListener("error", () => {
      appendChunk("stderr", "WebSocket connection error.\n");
      setRunState("idle");
    });

    ws.addEventListener("close", (event) => {
      if (event.code === 1008) {
        appendChunk("stderr", `${event.reason || "Execution blocked or rate limit reached."}\n`);
      }
      setRunState((current) => current === "idle" ? current : "idle");
    });
  }, [activeProject, appendChunk, onRequireAuth, onRunStart, providers.allow_guest_execution, providers.require_auth_for_execution, runState, runTarget, showToast, stdinPreset, user]);

  useEffect(() => () => {
    wsRef.current?.close();
  }, []);

  const handleStop = useCallback(() => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "kill" }));
      if (stopTimerRef.current) window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = window.setTimeout(() => {
        if (wsRef.current === ws) {
          ws.close();
          setRunState("idle");
        }
      }, 1200);
    } else {
      setRunState("idle");
    }
  }, []);

  const handleSendInteractiveInput = useCallback((line: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      appendChunk("stdin", `${line}\n`);
      wsRef.current.send(JSON.stringify({ type: "stdin", data: `${line}\n` }));
    }
  }, [appendChunk]);

  const handleSendEof = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "eof" }));
    }
  }, []);

  return {
    runState,
    consoleChunks,
    exitInfo,
    stdinPreset,
    setStdinPreset,
    handleRun,
    handleStop,
    handleSendInteractiveInput,
    handleSendEof,
    clearConsole: () => {
      setConsoleChunks([]);
      setExitInfo(null);
    },
    downloadTranscript: () => {
      const text = consoleChunks.map((chunk) => chunk.text).join("");
      const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${activeProject?.name || "codz"}-console.txt`;
      anchor.click();
      URL.revokeObjectURL(url);
    },
  };
}
