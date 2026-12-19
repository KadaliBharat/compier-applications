import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { api } from "./api";
import type { FileNode, NoteBlock, NoteDocument, NoteSummary, Project, User } from "./types";

export const NOTE_TAB_PREFIX = "note:";
const GUEST_NOTES_STORAGE_KEY = "codz_guest_notes_v1";

export function isNoteTabPath(path: string | null | undefined): boolean {
  return Boolean(path && path.startsWith(NOTE_TAB_PREFIX));
}

export function extractNoteId(tabPath: string): string {
  return tabPath.startsWith(NOTE_TAB_PREFIX) ? tabPath.slice(NOTE_TAB_PREFIX.length) : tabPath;
}

export function noteTabPath(noteId: string): string {
  return `${NOTE_TAB_PREFIX}${noteId}`;
}

interface PendingNoteSave {
  projectId: string;
  noteId: string;
  title?: string;
  content?: NoteBlock[];
}

type GuestNotesMap = Record<string, NoteDocument[]>;

function loadGuestNotesMap(): GuestNotesMap {
  try {
    const raw = localStorage.getItem(GUEST_NOTES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as GuestNotesMap) : {};
  } catch {
    return {};
  }
}

function saveGuestNotesMap(map: GuestNotesMap): void {
  try {
    localStorage.setItem(GUEST_NOTES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors gracefully
  }
}

function defaultBlocksForTitle(): NoteBlock[] {
  return [{ type: "paragraph", content: [] }];
}

function toSummary(doc: NoteDocument): NoteSummary {
  return {
    id: doc.id,
    user_id: doc.user_id,
    project_id: doc.project_id,
    title: doc.title,
    content_sha256: doc.content_sha256,
    content_size_bytes: doc.content_size_bytes,
    created_at: doc.created_at,
    updated_at: doc.updated_at,
  };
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
  const [noteSearch, setNoteSearch] = useState("");
  const [noteSaveState, setNoteSaveState] = useState<"saved" | "saving" | "unsaved" | "error">("saved");
  const [noteLoading, setNoteLoading] = useState(false);

  const pendingSavesRef = useRef<Map<string, PendingNoteSave>>(new Map());
  const timersRef = useRef<Map<string, number>>(new Map());
  const activeProjectId = activeProject?.id;

  const activeNoteId = isNoteTabPath(activeFilePath) ? extractNoteId(activeFilePath!) : null;

  // Load notes whenever active project or auth user changes
  useEffect(() => {
    if (!activeProjectId) {
      setNotes([]);
      return;
    }
    let cancelled = false;
    if (!user || activeProjectId.startsWith("guest-")) {
      const map = loadGuestNotesMap();
      const guestList = map[activeProjectId] || [];
      setNotes(guestList.map(toSummary));
      setNoteDocsCache((prev) => {
        const next = { ...prev };
        for (const doc of guestList) next[doc.id] = doc;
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
  }, [activeProjectId, user]);

  // Fetch full NoteDocument JSON when a note tab is opened
  useEffect(() => {
    if (!activeProjectId || !activeNoteId) return;
    if (noteDocsCache[activeNoteId] && noteDocsCache[activeNoteId].project_id === activeProjectId) {
      return;
    }
    if (!user || activeProjectId.startsWith("guest-")) {
      const map = loadGuestNotesMap();
      const found = (map[activeProjectId] || []).find((n) => n.id === activeNoteId);
      if (found) {
        setNoteDocsCache((prev) => ({ ...prev, [found.id]: found }));
      }
      return;
    }
    let cancelled = false;
    setNoteLoading(true);
    void (async () => {
      try {
        const doc = await api.getNote(activeProjectId, activeNoteId);
        if (!cancelled) {
          setNoteDocsCache((prev) => ({ ...prev, [doc.id]: doc }));
          setNotes((prev) =>
            prev.some((n) => n.id === doc.id)
              ? prev.map((n) => (n.id === doc.id ? toSummary(doc) : n))
              : [toSummary(doc), ...prev]
          );
        }
      } catch (err) {
        if (!cancelled) {
          showToast(err instanceof Error ? err.message : "Could not open note");
        }
      } finally {
        if (!cancelled) setNoteLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, activeNoteId, noteDocsCache, showToast, user]);

  const persistPendingEntry = useCallback(
    async (key: string, entry: PendingNoteSave) => {
      if (!user) {
        pendingSavesRef.current.delete(key);
        setNoteSaveState("saved");
        return;
      }
      setNoteSaveState("saving");
      try {
        const updated = await api.updateNote(entry.projectId, entry.noteId, {
          ...(entry.title !== undefined ? { title: entry.title } : {}),
          ...(entry.content !== undefined ? { content: entry.content } : {}),
        });
        const current = pendingSavesRef.current.get(key);
        if (current === entry) {
          pendingSavesRef.current.delete(key);
        }
        setNotes((prev) =>
          prev.map((n) => (n.id === updated.id ? toSummary(updated) : n))
        );
        setNoteDocsCache((prev) => {
          const existing = prev[updated.id];
          return {
            ...prev,
            [updated.id]: existing
              ? { ...existing, title: updated.title, updated_at: updated.updated_at, content_size_bytes: updated.content_size_bytes, content_sha256: updated.content_sha256 }
              : updated,
          };
        });
        if (pendingSavesRef.current.size === 0) {
          setNoteSaveState("saved");
        }
      } catch (err) {
        setNoteSaveState("error");
        showToast(err instanceof Error ? `Note save failed: ${err.message}` : "Note save failed.");
      }
    },
    [showToast, user]
  );

  const flushPendingNoteSaves = useCallback(async () => {
    for (const timer of timersRef.current.values()) {
      window.clearTimeout(timer);
    }
    timersRef.current.clear();
    const entries = Array.from(pendingSavesRef.current.entries());
    if (entries.length === 0) return;
    await Promise.all(entries.map(([k, entry]) => persistPendingEntry(k, entry)));
  }, [persistPendingEntry]);

  const handleSelectNote = useCallback(
    (noteId: string) => {
      const tab = noteTabPath(noteId);
      setActiveFilePath(tab);
      setOpenTabs((tabs) => (tabs.includes(tab) ? tabs : [...tabs, tab]));
      setMobilePane("editor");
    },
    [setActiveFilePath, setMobilePane, setOpenTabs]
  );

  const handleCreateNote = useCallback(
    async (rawTitle?: string) => {
      if (!activeProjectId) return;
      const defaultTitle =
        activeProject?.language === "java" ? "Java Basics" : "Python Basics";
      const title = (rawTitle || "").trim() || defaultTitle;
      const starterBlocks = defaultBlocksForTitle();

      if (!user) {
        const now = new Date().toISOString();
        const doc: NoteDocument = {
          id: `gn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          project_id: activeProjectId,
          title,
          content: starterBlocks,
          created_at: now,
          updated_at: now,
        };
        const map = loadGuestNotesMap();
        map[activeProjectId] = [doc, ...(map[activeProjectId] || [])];
        saveGuestNotesMap(map);
        setNotes((prev) => [toSummary(doc), ...prev]);
        setNoteDocsCache((prev) => ({ ...prev, [doc.id]: doc }));
        handleSelectNote(doc.id);
        return;
      }

      try {
        const doc = await api.createNote(activeProjectId, {
          title,
          content: starterBlocks,
        });
        setNotes((prev) => [toSummary(doc), ...prev]);
        setNoteDocsCache((prev) => ({ ...prev, [doc.id]: doc }));
        handleSelectNote(doc.id);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not create note");
      }
    },
    [activeProject?.language, activeProjectId, handleSelectNote, showToast, user]
  );

  const handleNoteChange = useCallback(
    (noteId: string, patch: { title?: string; content?: NoteBlock[] }) => {
      if (!activeProjectId) return;
      const nowIso = new Date().toISOString();

      setNoteDocsCache((prev) => {
        const existing = prev[noteId];
        if (!existing) return prev;
        const updated: NoteDocument = {
          ...existing,
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.content !== undefined ? { content: patch.content } : {}),
          updated_at: nowIso,
        };
        return { ...prev, [noteId]: updated };
      });
      if (patch.title !== undefined) {
        setNotes((prev) =>
          prev.map((n) => (n.id === noteId ? { ...n, title: patch.title!, updated_at: nowIso } : n))
        );
      } else {
        setNotes((prev) =>
          prev.map((n) => (n.id === noteId ? { ...n, updated_at: nowIso } : n))
        );
      }

      if (!user) {
        const map = loadGuestNotesMap();
        const list = map[activeProjectId] || [];
        map[activeProjectId] = list.map((doc) =>
          doc.id === noteId
            ? {
                ...doc,
                ...(patch.title !== undefined ? { title: patch.title } : {}),
                ...(patch.content !== undefined ? { content: patch.content } : {}),
                updated_at: nowIso,
              }
            : doc
        );
        saveGuestNotesMap(map);
        setNoteSaveState("saved");
        return;
      }

      const key = `${activeProjectId}::${noteId}`;
      const existingPending = pendingSavesRef.current.get(key);
      const nextEntry: PendingNoteSave = {
        projectId: activeProjectId,
        noteId,
        title: patch.title !== undefined ? patch.title : existingPending?.title,
        content: patch.content !== undefined ? patch.content : existingPending?.content,
      };
      pendingSavesRef.current.set(key, nextEntry);
      setNoteSaveState("unsaved");

      const prevTimer = timersRef.current.get(key);
      if (prevTimer) window.clearTimeout(prevTimer);
      const timerId = window.setTimeout(() => {
        timersRef.current.delete(key);
        const latest = pendingSavesRef.current.get(key);
        if (latest) void persistPendingEntry(key, latest);
      }, 650);
      timersRef.current.set(key, timerId);
    },
    [activeProjectId, persistPendingEntry, user]
  );

  const handleRenameNote = useCallback(
    async (noteId: string, newTitle: string) => {
      const cleaned = newTitle.trim();
      if (!cleaned || !activeProjectId) return;
      handleNoteChange(noteId, { title: cleaned });
      if (user) {
        await flushPendingNoteSaves();
      }
    },
    [activeProjectId, flushPendingNoteSaves, handleNoteChange, user]
  );

  const handleDuplicateNote = useCallback(
    async (noteId: string) => {
      if (!activeProjectId) return;
      if (!user) {
        const map = loadGuestNotesMap();
        const src = (map[activeProjectId] || []).find((n) => n.id === noteId);
        if (!src) return;
        const now = new Date().toISOString();
        const clone: NoteDocument = {
          ...src,
          id: `gn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: `${src.title} (Copy)`.slice(0, 200),
          created_at: now,
          updated_at: now,
        };
        map[activeProjectId] = [clone, ...(map[activeProjectId] || [])];
        saveGuestNotesMap(map);
        setNotes((prev) => [toSummary(clone), ...prev]);
        setNoteDocsCache((prev) => ({ ...prev, [clone.id]: clone }));
        handleSelectNote(clone.id);
        showToast(`Duplicated "${src.title}"`);
        return;
      }
      try {
        await flushPendingNoteSaves();
        const clone = await api.duplicateNote(activeProjectId, noteId);
        setNotes((prev) => [toSummary(clone), ...prev]);
        setNoteDocsCache((prev) => ({ ...prev, [clone.id]: clone }));
        handleSelectNote(clone.id);
        showToast(`Duplicated as "${clone.title}"`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Could not duplicate note");
      }
    },
    [activeProjectId, flushPendingNoteSaves, handleSelectNote, showToast, user]
  );

  const handleDeleteNote = useCallback(
    async (noteId: string) => {
      if (!activeProjectId) return;
      const key = `${activeProjectId}::${noteId}`;
      const timer = timersRef.current.get(key);
      if (timer) {
        window.clearTimeout(timer);
        timersRef.current.delete(key);
      }
      pendingSavesRef.current.delete(key);

      if (!user) {
        const map = loadGuestNotesMap();
        map[activeProjectId] = (map[activeProjectId] || []).filter((n) => n.id !== noteId);
        saveGuestNotesMap(map);
      } else {
        try {
          await api.deleteNote(activeProjectId, noteId);
        } catch (err) {
          showToast(err instanceof Error ? err.message : "Could not delete note");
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
      showToast("Note deleted");
    },
    [activeFilePath, activeProjectId, setActiveFilePath, setOpenTabs, showToast, user]
  );

  const handleConvertDocxToNote = useCallback(
    async (fileNode: FileNode) => {
      if (!activeProjectId || !user) return;
      const doc = await api.convertDocxToNote(activeProjectId, fileNode.id);
      setNotes((prev) => [toSummary(doc), ...prev]);
      setNoteDocsCache((prev) => ({ ...prev, [doc.id]: doc }));
      handleSelectNote(doc.id);
      showToast(`Converted "${fileNode.name}" to Note "${doc.title}"`);
    },
    [activeProjectId, handleSelectNote, showToast, user]
  );

  const filteredNotes = useMemo(() => {
    const q = noteSearch.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter((n) => n.title.toLowerCase().includes(q));
  }, [notes, noteSearch]);

  const activeNote = activeNoteId ? noteDocsCache[activeNoteId] || null : null;

  const resolveNoteTitle = useCallback(
    (noteId: string) => {
      return noteDocsCache[noteId]?.title || notes.find((n) => n.id === noteId)?.title || "Note";
    },
    [noteDocsCache, notes]
  );

  return {
    notes,
    filteredNotes,
    activeNote,
    activeNoteId,
    noteLoading,
    noteSearch,
    noteSaveState,
    setNoteSearch,
    flushPendingNoteSaves,
    handleSelectNote,
    handleCreateNote,
    handleNoteChange,
    handleRenameNote,
    handleDuplicateNote,
    handleDeleteNote,
    handleConvertDocxToNote,
    resolveNoteTitle,
  };
}
