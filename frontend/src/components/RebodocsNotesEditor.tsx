import React, { useEffect, useMemo, useRef, useState } from "react";
import { DocsEditor, type DocsHandle } from "@rebodocs/react";
import {
  AlertTriangle,
  Archive,
  ArrowRightCircle,
  Download,
  FileText,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";
import type { NoteDocument } from "../types";

export interface RebodocsNotesEditorProps {
  note: NoteDocument;
  authorName: string;
  isDark: boolean;
  isGuest: boolean;
  saveState: "saved" | "saving" | "unsaved" | "error";
  onSaveDocx: (noteId: string, bytes: Uint8Array, filename: string) => Promise<void>;
  onDirtyChange: (noteId: string, dirty: boolean) => void;
  onRegisterSaveTrigger: (trigger: (() => Promise<void>) | null) => void;
  onDownloadDocx: (noteId: string) => Promise<void> | void;
  onMigrateLegacyNote: (noteId: string) => Promise<void>;
  onDownloadBackup: (noteId: string) => Promise<void> | void;
  onError?: (message: string) => void;
}

const AUTOSAVE_DEBOUNCE_MS = 1500;

function ensureDocxName(note: NoteDocument): string {
  if (note.filename && note.filename.toLowerCase().endsWith(".docx")) {
    return note.filename;
  }
  const base = (note.title || "Untitled Note").trim().replace(/[<>:"/\\|?*]+/g, "_");
  return base.toLowerCase().endsWith(".docx") ? base : `${base}.docx`;
}

export const RebodocsNotesEditor: React.FC<RebodocsNotesEditorProps> = ({
  note,
  authorName,
  isDark,
  isGuest,
  saveState,
  onSaveDocx,
  onDirtyChange,
  onRegisterSaveTrigger,
  onDownloadDocx,
  onMigrateLegacyNote,
  onDownloadBackup,
  onError,
}) => {
  const [migrating, setMigrating] = useState(false);
  const [migrationError, setMigrationError] = useState<string | null>(null);
  const [dismissedWarnings, setDismissedWarnings] = useState(false);

  const handleRef = useRef<DocsHandle | undefined>(undefined);
  const autosaveTimerRef = useRef<number | null>(null);
  const savingInFlightRef = useRef(false);
  const noteIdRef = useRef(note.id);
  const onSaveDocxRef = useRef(onSaveDocx);
  const onDirtyChangeRef = useRef(onDirtyChange);
  const onErrorRef = useRef(onError);
  noteIdRef.current = note.id;
  onSaveDocxRef.current = onSaveDocx;
  onDirtyChangeRef.current = onDirtyChange;
  onErrorRef.current = onError;

  // Keep a stable reference to the initial DOCX bytes per note ID so saves never reload or reset the editor
  const initialDocxRef = useRef<{ id: string; bytes: Uint8Array | undefined }>({
    id: "",
    bytes: undefined,
  });
  const stableInitialDocx = useMemo(() => {
    if (initialDocxRef.current.id !== note.id) {
      initialDocxRef.current = {
        id: note.id,
        bytes: note.docxBytes && note.docxBytes.byteLength > 0 ? note.docxBytes : undefined,
      };
    }
    return initialDocxRef.current.bytes;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  const docFilename = ensureDocxName(note);

  // Sync live theme/author/name changes cleanly through DocsHandle
  useEffect(() => {
    handleRef.current?.setTheme(isDark ? "dark" : "light");
  }, [isDark]);

  useEffect(() => {
    handleRef.current?.setAuthor(authorName || "Guest");
  }, [authorName]);

  useEffect(() => {
    handleRef.current?.setName(docFilename);
  }, [docFilename]);

  // Register imperative flush save trigger (used by header Save, Ctrl+S, mode/project switch)
  useEffect(() => {
    const triggerSave = async () => {
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      const handle = handleRef.current;
      if (!handle || savingInFlightRef.current) return;
      if (!handle.dirty && saveState !== "error" && saveState !== "unsaved") return;
      await handle.save();
    };
    onRegisterSaveTrigger(triggerSave);
    return () => {
      onRegisterSaveTrigger(null);
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
    };
  }, [note.id, onRegisterSaveTrigger, saveState]);

  // Guard against silently discarding unsaved changes on browser tab close / refresh
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const isDirty =
        Boolean(handleRef.current?.dirty) ||
        saveState === "unsaved" ||
        saveState === "saving" ||
        saveState === "error";
      if (isDirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [saveState]);

  const scheduleAutosave = () => {
    onDirtyChangeRef.current(noteIdRef.current, true);
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = window.setTimeout(() => {
      autosaveTimerRef.current = null;
      const handle = handleRef.current;
      if (!handle || savingInFlightRef.current || !handle.dirty) return;
      void handle.save();
    }, AUTOSAVE_DEBOUNCE_MS);
  };

  // Legacy BlockNote JSON Note — non-destructive migration prompt
  if (note.format === "blocknote") {
    return (
      <div className="flex h-full items-center justify-center bg-editor p-6">
        <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-8 text-center shadow-2xl">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Archive className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-semibold text-foreground">{note.title}</h2>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            This note is saved in the legacy BlockNote JSON format. Convert it to a native{" "}
            <strong className="text-foreground">Rebodocs Word document (.docx)</strong> to edit it with
            multipage layout, ruler, tables, headers/footers, and comments. Your original JSON backup
            will be preserved safely.
          </p>

          {migrationError && (
            <div className="mt-4 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {migrationError}
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              disabled={migrating}
              onClick={async () => {
                setMigrating(true);
                setMigrationError(null);
                try {
                  await onMigrateLegacyNote(note.id);
                } catch (err) {
                  setMigrationError(err instanceof Error ? err.message : "Migration failed.");
                } finally {
                  setMigrating(false);
                }
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 transition"
            >
              {migrating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowRightCircle className="h-4 w-4" />
              )}
              <span>Convert to DOCX (Keep Backup)</span>
            </button>

            <button
              type="button"
              onClick={() => void onDownloadBackup(note.id)}
              className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-4 py-2 text-xs font-medium text-foreground hover:bg-muted transition"
            >
              <Download className="h-4 w-4" />
              <span>Download Original JSON</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const warnings = !dismissedWarnings ? note.migration_warnings || [] : [];

  return (
    <div className="flex h-full w-full flex-col min-h-0 bg-editor">
      {/* Slim contextual banner only shown for save failure, legacy backup download, or conversion warnings */}
      {(saveState === "error" || note.has_backup || warnings.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card/95 px-3 py-1.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {saveState === "error" && (
              <span className="inline-flex items-center gap-1.5 text-destructive font-medium">
                <AlertTriangle className="h-3.5 w-3.5" />
                Save failed — your changes are still open in the editor.
                <button
                  type="button"
                  onClick={() => void handleRef.current?.save()}
                  className="inline-flex items-center gap-1 rounded border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-[11px] hover:bg-destructive/20"
                >
                  <RefreshCw className="h-3 w-3" /> Retry Save
                </button>
              </span>
            )}
            {note.has_backup && (
              <button
                type="button"
                onClick={() => void onDownloadBackup(note.id)}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
              >
                <Archive className="h-3 w-3 text-amber-400" />
                Download Original JSON Backup
              </button>
            )}
            {warnings.length > 0 && (
              <span className="inline-flex items-center gap-1.5 text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{warnings.join(" ")}</span>
                <button
                  type="button"
                  onClick={() => setDismissedWarnings(true)}
                  aria-label="Dismiss migration warnings"
                  className="hover:opacity-80"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void onDownloadDocx(note.id)}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] text-foreground hover:bg-muted"
            >
              <FileText className="h-3 w-3 text-blue-500" />
              Download .docx
            </button>
          </div>
        </div>
      )}

      {/* Native Rebodocs Document Editor (multipage, toolbar, ruler, side panel, status bar) */}
      <div className="codz-rebodocs-host flex-1 min-h-0">
        <DocsEditor
          key={note.id}
          docx={stableInitialDocx}
          name={docFilename}
          author={authorName || (isGuest ? "Guest" : "Codz User")}
          theme={isDark ? "dark" : "light"}
          locale="en"
          className="h-full w-full"
          style={{ height: "100%", width: "100%" }}
          features={{
            toolbar: "two-rows",
            ruler: true,
            panel: "right",
            statusBar: "bar",
            find: true,
            focus: true,
            title: true,
            menu: "card",
            files: true,
            theme: true,
            slash: true,
          }}
          onReady={(handle) => {
            handleRef.current = handle;
            if (handle && !isGuest && !note.docxBytes) {
              // Ensure blank guest/cloud note has a valid handle immediately
              handle.setAuthor(authorName || "Codz User");
            }
          }}
          onChange={() => {
            scheduleAutosave();
          }}
          onSave={async (docxBytes, name) => {
            savingInFlightRef.current = true;
            try {
              await onSaveDocxRef.current(noteIdRef.current, docxBytes, name || docFilename);
              onDirtyChangeRef.current(noteIdRef.current, false);
            } finally {
              savingInFlightRef.current = false;
            }
          }}
          onError={(msg) => {
            onErrorRef.current?.(msg);
          }}
        />
      </div>
    </div>
  );
};
