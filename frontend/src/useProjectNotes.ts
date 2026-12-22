import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { ApiError, api } from "./api";
import type { FileNode, NoteDocument, NoteSummary, Project, User } from "./types";
import { DOCX_MIME, dataUriToUint8Array, uint8ArrayToDocxDataUri } from "./utils/legacyDocx";

export const NOTE_TAB_PREFIX = "note:";
const GUEST_DOCX_NOTES_KEY = "codz_guest_docx_notes_v1";
const LEGACY_GUEST_JSON_NOTES_KEY = "codz_guest_notes_v1";

export function isNoteTabPath(path: string | null | undefined): boolean {
  return Boolean(path && path.startsWith(NOTE_TAB_PREFIX));
}

export function extractNoteId(tabPath: string): string {
  return tabPath.startsWith(NOTE_TAB_PREFIX) ? tabPath.slice(NOTE_TAB_PREFIX.length) : tabPath;
}

export function noteTabPath(noteId: string): string {
  return `${NOTE_TAB_PREFIX}${noteId}`;
}

function makeDocxFilename(title: string): string {
  const safe = (title || "Document").trim().replace(/[<>:"/\\|?*]+/g, "_");
  return safe.toLowerCase().endsWith(".docx") ? safe : `${safe}.docx`;
}

function stripDocxExt(raw: string): string {
  const cleaned = (raw || "").trim();
  return cleaned.toLowerCase().endsWith(".docx") ? cleaned.slice(0, -5).trim() : cleaned;
}

interface GuestStoredDocxNote {
  id: string;
  project_id: string;
  title: string;
  format: "docx" | "blocknote";
  docx_data_uri?: string;
  content?: Array<Record<string, unknown>>;
  created_at: string;
  updated_at: string;
}

type GuestDocxNotesMap = Record<string, GuestStoredDocxNote[]>;

function loadGuestNotesMap(): GuestDocxNotesMap {
  try {
    const raw = localStorage.getItem(GUEST_DOCX_NOTES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed as GuestDocxNotesMap;
    }
    // Preserve any legacy guest BlockNote JSON notes without deleting them!
    const legacyRaw = localStorage.getItem(LEGACY_GUEST_JSON_NOTES_KEY);
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw) as Record<string, Array<{ id: string; project_id: string; title: string; content?: Array<Record<string, unknown>>; created_at?: string; updated_at?: string }>>;
      const migrated: GuestDocxNotesMap = {};
      for (const [pid, items] of Object.entries(legacyParsed || {})) {
        migrated[pid] = (items || []).map((it) => ({
          id: it.id,
          project_id: it.project_id || pid,
          title: it.title || "Untitled Note",
          format: "blocknote",
          content: it.content || [],
          created_at: it.created_at || new Date().toISOString(),
          updated_at: it.updated_at || new Date().toISOString(),
        }));
      }
      return migrated;
    }
    return {};
  } catch {
    return {};
  }
}

function saveGuestNotesMap(map: GuestDocxNotesMap): void {
  try {
    localStorage.setItem(GUEST_DOCX_NOTES_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors gracefully
  }
}

function guestItemToSummary(item: GuestStoredDocxNote): NoteSummary {
  const isDocx = item.format !== "blocknote";
  return {
    id: item.id,
    project_id: item.project_id,
    title: item.title,
    filename: isDocx ? makeDocxFilename(item.title) : `${item.title}.json`,
    format: item.format || "docx",
    mime_type: isDocx ? DOCX_MIME : "application/json; charset=utf-8",
    has_backup: item.format === "blocknote",
    content_size_bytes: item.docx_data_uri ? item.docx_data_uri.length : 0,
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
}

function guestItemToDoc(item: GuestStoredDocxNote): NoteDocument {
  const summary = guestItemToSummary(item);
  return {
    ...summary,
    content: item.content || [],
    docxBytes:
      item.format !== "blocknote" && item.docx_data_uri
        ? dataUriToUint8Array(item.docx_data_uri)
        : undefined,
  };
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

interface UseProjectNotesOptions {
  activeProject: Project | undefined;
  activeFilePath: string | null;
  user: User | null;
  setActiveFilePath: Dispatch<SetStateAction<string | null>>;
  setOpenTabs: Dispatch<SetStateAction<string[]>>;
  setMobilePane: Dispatch<SetStateAction<"files" | "editor" | "console">>;
  showToast: (message: string) => void;
}

export type NoteLoadStatus = "idle" | "loading" | "ready" | "not_found" | "error";

export interface NoteLoadEntry {
  status: NoteLoadStatus;
  message?: string;
}

export function useProjectNotes({
  activeProject,
  activeFilePath,
  user,
  setActiveFilePath,
  setOpenTabs,
  setMobilePane,
  showToast,
}: UseProjectNotesOptions) {
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [noteDocsCache, setNoteDocsCache] = useState<Record<string, NoteDocument>>({});
  const [noteLoadStates, setNoteLoadStates] = useState<Record<string, NoteLoadEntry>>({});
  const [noteSearch, setNoteSearch] = useState("");
  const [noteSaveState, setNoteSaveState] = useState<"saved" | "saving" | "unsaved" | "error">("saved");
  const [reloadNonce, setReloadNonce] = useState(0);

  const noteDocsCacheRef = useRef<Record<string, NoteDocument>>({});
  noteDocsCacheRef.current = noteDocsCache;
  const fetchSeqRef = useRef(0);
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const dirtyNoteIdsRef = useRef<Set<string>>(new Set());
  const activeSaveTriggerRef = useRef<(() => Promise<void>) | null>(null);
  const activeProjectId = activeProject?.id;
  const activeNoteId = isNoteTabPath(activeFilePath) ? extractNoteId(activeFilePath!) : null;
  const activeLoadKey = activeProjectId && activeNoteId ? `${activeProjectId}:${activeNoteId}` : null;

  const isGuestMode = !user || !activeProjectId || activeProjectId.startsWith("guest-");

  // Load note list whenever active project or user changes
  useEffect(() => {
    if (!activeProjectId) {
      setNotes([]);
      return;
    }
    let cancelled = false;
    if (isGuestMode) {
      const map = loadGuestNotesMap();
      const guestList = map[activeProjectId] || [];
      setNotes(guestList.map(guestItemToSummary));
      setNoteDocsCache((prev) => {
        const next = { ...prev };
        for (const item of guestList) next[item.id] = guestItemToDoc(item);
        return next;
      });
      return;
    }
    void (async () => {
      try {
        const rows = await api.listNotes(activeProjectId);
        if (!cancelled) setNotes(rows);
      } catch {
        if (!cancelled) setNotes([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, isGuestMode]);

  // Fetch full note metadata + binary DOCX bytes concurrently when opening a note tab.
  // Uses a monotonic sequence ID + ref-backed cache so rapid switching never shows stale data
  // or flashes "Document not found" while a request is pending.
  useEffect(() => {
    if (!activeProjectId || !activeNoteId) return;
    const key = `${activeProjectId}:${activeNoteId}`;
    const cached = noteDocsCacheRef.current[activeNoteId];
    if (
      cached &&
      cached.project_id === activeProjectId &&
      (cached.format === "blocknote" || cached.docxBytes !== undefined)
    ) {
      setNoteLoadStates((prev) =>
        prev[key]?.status === "ready" ? prev : { ...prev, [key]: { status: "ready" } }
      );
      return;
    }
    if (isGuestMode) {
      const map = loadGuestNotesMap();
      const found = (map[activeProjectId] || []).find((n) => n.id === activeNoteId);
      if (found) {
        setNoteDocsCache((prev) => ({ ...prev, [found.id]: guestItemToDoc(found) }));
        setNoteLoadStates((prev) => ({ ...prev, [key]: { status: "ready" } }));
      } else {
        setNoteLoadStates((prev) => ({
          ...prev,
          [key]: { status: "not_found", message: "This document was not found in your local workspace." },
        }));
      }
      return;
    }
    if (inFlightKeysRef.current.has(key)) return;
    inFlightKeysRef.current.add(key);

    let cancelled = false;
    const seq = ++fetchSeqRef.current;
    setNoteLoadStates((prev) => ({ ...prev, [key]: { status: "loading" } }));

    void (async () => {
      try {
        // Fetch metadata and binary DOCX bytes in parallel to halve load time on EC2/S3
        const [detail, docxBlob] = await Promise.all([
          api.getNote(activeProjectId, activeNoteId),
          api.downloadNoteDocxBlob(activeProjectId, activeNoteId).catch((dlErr: unknown) => {
            // Legacy blocknote JSON notes have no .docx blob; handle below once detail resolves
            return dlErr;
          }),
        ]);
        if (cancelled || fetchSeqRef.current !== seq) return;

        let docxBytes: Uint8Array | undefined;
        if (detail.format !== "blocknote") {
          if (docxBlob instanceof Blob) {
            docxBytes = new Uint8Array(await docxBlob.arrayBuffer());
          } else {
            throw docxBlob instanceof Error ? docxBlob : new Error("Could not download Word document.");
          }
        }
        if (cancelled || fetchSeqRef.current !== seq) return;

        const hydrated: NoteDocument = { ...detail, docxBytes };
        setNoteDocsCache((prev) => ({ ...prev, [hydrated.id]: hydrated }));
        setNoteLoadStates((prev) => ({ ...prev, [key]: { status: "ready" } }));
        setNotes((prev) =>
          prev.some((n) => n.id === hydrated.id)
            ? prev.map((n) => (n.id === hydrated.id ? detail : n))
            : [detail, ...prev]
        );
      } catch (err) {
        if (cancelled || fetchSeqRef.current !== seq) return;
        const is404 = err instanceof ApiError && err.status === 404;
        const msg = err instanceof Error ? err.message : "Could not open document.";
        setNoteLoadStates((prev) => ({
          ...prev,
          [key]: {
            status: is404 ? "not_found" : "error",
            message: is404
              ? "This document could not be found. It may have been deleted or belongs to another project."
              : msg,
          },
        }));
        if (!is404) {
          showToast(msg);
        }
      } finally {
        inFlightKeysRef.current.delete(key);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeProjectId, activeNoteId, isGuestMode, reloadNonce, showToast]);

  const retryLoadNote = useCallback(
    (noteId?: string) => {
      const targetId = noteId || activeNoteId;
      if (!activeProjectId || !targetId) return;
      const key = `${activeProjectId}:${targetId}`;
      inFlightKeysRef.current.delete(key);
      setNoteLoadStates((prev) => ({ ...prev, [key]: { status: "loading" } }));
      setReloadNonce((n) => n + 1);
    },
    [activeNoteId, activeProjectId]
  );

  const registerSaveTrigger = useCallback((trigger: (() => Promise<void>) | null) => {
    activeSaveTriggerRef.current = trigger;
  }, []);

  const handleDirtyChange = useCallback((noteId: string, dirty: boolean) => {
    if (dirty) {
      dirtyNoteIdsRef.current.add(noteId);
      setNoteSaveState("unsaved");
    } else {
      dirtyNoteIdsRef.current.delete(noteId);
      if (dirtyNoteIdsRef.current.size === 0) {
        setNoteSaveState("saved");
      }
    }
  }, []);

  const flushPendingNoteSaves = useCallback(async () => {
    const trigger = activeSaveTriggerRef.current;
    if (trigger) {
      try {
        await trigger();
      } catch {
        // Error state already surfaced by handleSaveNoteDocx
      }
    }
  }, []);

  const handleSelectNote = useCallback(
    (noteId: string) => {
      const tab = noteTabPath(noteId);
      if (activeFilePath !== tab && dirtyNoteIdsRef.current.size > 0) {
        void flushPendingNoteSaves();
      }
      setActiveFilePath(tab);
      setOpenTabs((tabs) => (tabs.includes(tab) ? tabs : [...tabs, tab]));
      setMobilePane("editor");
    },
    [activeFilePath, flushPendingNoteSaves, setActiveFilePath, setMobilePane, setOpenTabs]
  );

  const handleCreateNote = useCallback(
    async (rawTitle?: string) => {
      if (!activeProjectId) return;
      const defaultTitle =
        activeProject?.language === "java" ? "Java Basics" : "Python Basics";
      const title = stripDocxExt(rawTitle || "") || defaultTitle;

      if (isGuestMode) {
        const now = new Date().toISOString();
        const item: GuestStoredDocxNote = {
          id: `gn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          project_id: activeProjectId,
          title,
          format: "docx",
          docx_data_uri: "",
          created_at: now,
          updated_at: now,
        };
        const map = loadGuestNotesMap();
        map[activeProjectId] = [item, ...(map[activeProjectId] || [])];
        saveGuestNotesMap(map);
        setNotes((prev) => [guestItemToSummary(item), ...prev]);
        setNoteDocsCache((prev) => ({ ...prev, [item.id]: guestItemToDoc(item) }));
        handleSelectNote(item.id);
        return;
      }

      try {
        const detail = await api.createNote(activeProjectId, { title, format: "docx" });
        const blob = await api.downloadNoteDocxBlob(activeProjectId, detail.id);
        const docxBytes = new Uint8Array(await blob.arrayBuffer());
        const hydrated: NoteDocument = { ...detail, docxBytes };
        setNotes((prev) => [detail, ...prev]);
        setNoteDocsCache((prev) => ({ ...prev, [detail.id]: hydrated }));
        handleSelectNote(detail.id);
        showToast(`Created "${detail.filename || makeDocxFilename(title)}"`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not create document");
      }
    },
    [activeProject?.language, activeProjectId, handleSelectNote, isGuestMode, showToast]
  );

  const handleSaveNoteDocx = useCallback(
    async (noteId: string, bytes: Uint8Array, filename: string) => {
      if (!activeProjectId) return;
      const nowIso = new Date().toISOString();

      if (isGuestMode) {
        setNoteSaveState("saving");
        const dataUri = uint8ArrayToDocxDataUri(bytes);
        const map = loadGuestNotesMap();
        const list = map[activeProjectId] || [];
        map[activeProjectId] = list.map((it) =>
          it.id === noteId
            ? { ...it, format: "docx", docx_data_uri: dataUri, updated_at: nowIso }
            : it
        );
        saveGuestNotesMap(map);
        setNoteDocsCache((prev) => {
          const existing = prev[noteId];
          if (!existing) return prev;
          return {
            ...prev,
            [noteId]: {
              ...existing,
              docxBytes: bytes,
              content_size_bytes: bytes.byteLength,
              updated_at: nowIso,
            },
          };
        });
        setNotes((prev) =>
          prev.map((n) =>
            n.id === noteId ? { ...n, content_size_bytes: bytes.byteLength, updated_at: nowIso } : n
          )
        );
        dirtyNoteIdsRef.current.delete(noteId);
        setNoteSaveState("saved");
        return;
      }

      setNoteSaveState("saving");
      try {
        const cleanTitle = stripDocxExt(filename || "") || undefined;
        const summary = await api.saveNoteDocx(activeProjectId, noteId, bytes, filename, cleanTitle);
        setNotes((prev) => prev.map((n) => (n.id === summary.id ? summary : n)));
        setNoteDocsCache((prev) => {
          const existing = prev[summary.id];
          return existing
            ? {
                ...prev,
                [summary.id]: {
                  ...existing,
                  ...summary,
                  docxBytes: bytes,
                },
              }
            : prev;
        });
        dirtyNoteIdsRef.current.delete(noteId);
        setNoteSaveState("saved");
      } catch (err) {
        setNoteSaveState("error");
        const msg = err instanceof Error ? err.message : "Failed to save document to cloud storage.";
        showToast(msg);
        throw err;
      }
    },
    [activeProjectId, isGuestMode, showToast]
  );

  const handleImportDocxNote = useCallback(
    async (file: File) => {
      if (!activeProjectId) return;
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".doc") || lower.endsWith(".docm")) {
        showToast("Legacy .doc/.docm files are not supported. Please convert to .docx first.");
        return;
      }
      if (!lower.endsWith(".docx")) {
        showToast("Please select a .docx Word document.");
        return;
      }

      if (isGuestMode) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const now = new Date().toISOString();
        const item: GuestStoredDocxNote = {
          id: `gn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          project_id: activeProjectId,
          title: stripDocxExt(file.name) || "Imported Document",
          format: "docx",
          docx_data_uri: uint8ArrayToDocxDataUri(bytes),
          created_at: now,
          updated_at: now,
        };
        const map = loadGuestNotesMap();
        map[activeProjectId] = [item, ...(map[activeProjectId] || [])];
        saveGuestNotesMap(map);
        setNotes((prev) => [guestItemToSummary(item), ...prev]);
        setNoteDocsCache((prev) => ({ ...prev, [item.id]: guestItemToDoc(item) }));
        handleSelectNote(item.id);
        showToast(`Imported "${file.name}"`);
        return;
      }

      try {
        const summary = await api.importDocxNoteFile(activeProjectId, file);
        const blob = await api.downloadNoteDocxBlob(activeProjectId, summary.id);
        const docxBytes = new Uint8Array(await blob.arrayBuffer());
        setNotes((prev) => [summary, ...prev]);
        setNoteDocsCache((prev) => ({
          ...prev,
          [summary.id]: { ...summary, content: [], docxBytes },
        }));
        handleSelectNote(summary.id);
        showToast(`Imported "${summary.filename || file.name}"`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not import Word document.");
      }
    },
    [activeProjectId, handleSelectNote, isGuestMode, showToast]
  );

  const handleDownloadNoteDocx = useCallback(
    async (noteId: string) => {
      if (!activeProjectId) return;
      const summary = noteDocsCache[noteId] || notes.find((n) => n.id === noteId);
      const filename = summary?.filename || makeDocxFilename(summary?.title || "Document");
      if (isGuestMode) {
        if (activeNoteId === noteId && dirtyNoteIdsRef.current.has(noteId)) {
          await flushPendingNoteSaves();
        }
        const doc = noteDocsCache[noteId];
        if (!doc?.docxBytes || doc.docxBytes.byteLength === 0) {
          showToast("Save the document first to download its .docx file.");
          return;
        }
        const copy = new Uint8Array(doc.docxBytes.byteLength);
        copy.set(doc.docxBytes);
        triggerBlobDownload(new Blob([copy.buffer], { type: DOCX_MIME }), filename);
        return;
      }
      try {
        if (activeNoteId === noteId && dirtyNoteIdsRef.current.has(noteId)) {
          await flushPendingNoteSaves();
        }
        const blob = await api.downloadNoteDocxBlob(activeProjectId, noteId);
        triggerBlobDownload(blob, filename);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not download document.");
      }
    },
    [activeNoteId, activeProjectId, flushPendingNoteSaves, isGuestMode, noteDocsCache, notes, showToast]
  );

  const handleMigrateLegacyNote = useCallback(
    async (noteId: string) => {
      if (!activeProjectId || isGuestMode) {
        throw new Error("Sign in to convert legacy BlockNote notes to DOCX on the server.");
      }
      const migrated = await api.migrateNoteToDocx(activeProjectId, noteId);
      const blob = await api.downloadNoteDocxBlob(activeProjectId, noteId);
      const docxBytes = new Uint8Array(await blob.arrayBuffer());
      const hydrated: NoteDocument = { ...migrated, docxBytes };
      setNotes((prev) => prev.map((n) => (n.id === migrated.id ? migrated : n)));
      setNoteDocsCache((prev) => ({ ...prev, [migrated.id]: hydrated }));
      showToast(`Converted "${migrated.title}" to DOCX (original JSON backup preserved)`);
    },
    [activeProjectId, isGuestMode, showToast]
  );

  const handleDownloadNoteBackup = useCallback(
    async (noteId: string) => {
      if (!activeProjectId) return;
      const summary = noteDocsCache[noteId] || notes.find((n) => n.id === noteId);
      const base = (summary?.title || "note").replace(/[<>:"/\\|?*]+/g, "_");
      if (isGuestMode) {
        const doc = noteDocsCache[noteId];
        const json = JSON.stringify(doc?.content || [], null, 2);
        triggerBlobDownload(new Blob([json], { type: "application/json" }), `${base}.backup.json`);
        return;
      }
      try {
        const blob = await api.downloadNoteBackupBlob(activeProjectId, noteId);
        triggerBlobDownload(blob, `${base}.backup.json`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "No backup available for this note.");
      }
    },
    [activeProjectId, isGuestMode, noteDocsCache, notes, showToast]
  );

  const handleRenameNote = useCallback(
    async (noteId: string, newTitle: string) => {
      const cleaned = stripDocxExt(newTitle);
      if (!cleaned || !activeProjectId) return;
      const nowIso = new Date().toISOString();
      if (isGuestMode) {
        const map = loadGuestNotesMap();
        map[activeProjectId] = (map[activeProjectId] || []).map((it) =>
          it.id === noteId ? { ...it, title: cleaned, updated_at: nowIso } : it
        );
        saveGuestNotesMap(map);
        setNotes((prev) =>
          prev.map((n) =>
            n.id === noteId
              ? { ...n, title: cleaned, filename: n.format === "blocknote" ? `${cleaned}.json` : makeDocxFilename(cleaned), updated_at: nowIso }
              : n
          )
        );
        setNoteDocsCache((prev) =>
          prev[noteId]
            ? { ...prev, [noteId]: { ...prev[noteId], title: cleaned, filename: prev[noteId].format === "blocknote" ? `${cleaned}.json` : makeDocxFilename(cleaned), updated_at: nowIso } }
            : prev
        );
        return;
      }
      try {
        const updated = await api.updateNote(activeProjectId, noteId, { title: cleaned });
        setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        setNoteDocsCache((prev) =>
          prev[updated.id]
            ? { ...prev, [updated.id]: { ...prev[updated.id], ...updated } }
            : prev
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not rename document");
      }
    },
    [activeProjectId, isGuestMode, showToast]
  );

  const handleDuplicateNote = useCallback(
    async (noteId: string) => {
      if (!activeProjectId) return;
      if (isGuestMode) {
        const map = loadGuestNotesMap();
        const src = (map[activeProjectId] || []).find((n) => n.id === noteId);
        if (!src) return;
        const now = new Date().toISOString();
        const clone: GuestStoredDocxNote = {
          ...src,
          id: `gn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: `${src.title} (Copy)`.slice(0, 200),
          created_at: now,
          updated_at: now,
        };
        map[activeProjectId] = [clone, ...(map[activeProjectId] || [])];
        saveGuestNotesMap(map);
        setNotes((prev) => [guestItemToSummary(clone), ...prev]);
        setNoteDocsCache((prev) => ({ ...prev, [clone.id]: guestItemToDoc(clone) }));
        handleSelectNote(clone.id);
        showToast(`Duplicated "${src.title}"`);
        return;
      }
      try {
        await flushPendingNoteSaves();
        const clone = await api.duplicateNote(activeProjectId, noteId);
        let docxBytes: Uint8Array | undefined;
        if (clone.format !== "blocknote") {
          const blob = await api.downloadNoteDocxBlob(activeProjectId, clone.id);
          docxBytes = new Uint8Array(await blob.arrayBuffer());
        }
        setNotes((prev) => [clone, ...prev]);
        setNoteDocsCache((prev) => ({ ...prev, [clone.id]: { ...clone, content: [], docxBytes } }));
        handleSelectNote(clone.id);
        showToast(`Duplicated as "${clone.filename || clone.title}"`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not duplicate document");
      }
    },
    [activeProjectId, flushPendingNoteSaves, handleSelectNote, isGuestMode, showToast]
  );

  const handleDeleteNote = useCallback(
    async (noteId: string) => {
      if (!activeProjectId) return;
      dirtyNoteIdsRef.current.delete(noteId);

      if (isGuestMode) {
        const map = loadGuestNotesMap();
        map[activeProjectId] = (map[activeProjectId] || []).filter((n) => n.id !== noteId);
        saveGuestNotesMap(map);
      } else {
        try {
          await api.deleteNote(activeProjectId, noteId);
        } catch (err) {
          showToast(err instanceof Error ? err.message : "Could not delete document");
          return;
        }
      }

      setNotes((prev) => prev.filter((n) => n.id !== noteId));
      setNoteDocsCache((prev) => {
        const copy = { ...prev };
        delete copy[noteId];
        return copy;
      });
      const tab = noteTabPath(noteId);
      setOpenTabs((tabs) => tabs.filter((t) => t !== tab));
      if (activeFilePath === tab) {
        setActiveFilePath(null);
      }
      showToast("Document deleted");
    },
    [activeFilePath, activeProjectId, isGuestMode, setActiveFilePath, setOpenTabs, showToast]
  );

  const handleConvertDocxToNote = useCallback(
    async (fileNode: FileNode) => {
      if (!activeProjectId || isGuestMode) return;
      const summary = await api.convertDocxToNote(activeProjectId, fileNode.id);
      const blob = await api.downloadNoteDocxBlob(activeProjectId, summary.id);
      const docxBytes = new Uint8Array(await blob.arrayBuffer());
      setNotes((prev) => [summary, ...prev]);
      setNoteDocsCache((prev) => ({
        ...prev,
        [summary.id]: { ...summary, content: [], docxBytes },
      }));
      handleSelectNote(summary.id);
      showToast(`Opened "${fileNode.name}" in Rebodocs Notes`);
    },
    [activeProjectId, handleSelectNote, isGuestMode, showToast]
  );

  const filteredNotes = useMemo(() => {
    const q = noteSearch.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter((n) => (n.filename || n.title).toLowerCase().includes(q));
  }, [notes, noteSearch]);

  const activeNote =
    activeNoteId && noteDocsCache[activeNoteId]?.project_id === activeProjectId
      ? noteDocsCache[activeNoteId] || null
      : null;
  const activeNoteEntry: NoteLoadEntry = activeLoadKey
    ? noteLoadStates[activeLoadKey] || (activeNote ? { status: "ready" } : { status: "loading" })
    : { status: "idle" };
  const noteLoading = !activeNote && activeNoteEntry.status === "loading";

  const resolveNoteTitle = useCallback(
    (noteId: string) => {
      const target = noteDocsCache[noteId] || notes.find((n) => n.id === noteId);
      if (!target) return "Document";
      return target.filename || (target.format === "blocknote" ? target.title : makeDocxFilename(target.title));
    },
    [noteDocsCache, notes]
  );

  return {
    notes,
    filteredNotes,
    activeNote,
    activeNoteId,
    noteLoading,
    noteLoadStatus: activeNoteEntry.status,
    noteLoadError: activeNoteEntry.message || null,
    retryLoadNote,
    noteSearch,
    noteSaveState,
    setNoteSearch,
    registerSaveTrigger,
    handleDirtyChange,
    flushPendingNoteSaves,
    handleSelectNote,
    handleCreateNote,
    handleSaveNoteDocx,
    handleImportDocxNote,
    handleDownloadNoteDocx,
    handleMigrateLegacyNote,
    handleDownloadNoteBackup,
    handleRenameNote,
    handleDuplicateNote,
    handleDeleteNote,
    handleConvertDocxToNote,
    resolveNoteTitle,
  };
}
