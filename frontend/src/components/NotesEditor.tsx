import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PartialBlock } from "@blocknote/core";
import { syntaxHighlighter } from "@blocknote/code-block";
import { useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import {
  Check,
  CheckSquare,
  Code2,
  Download,
  FileCode,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Loader2,
  Minus,
  Printer,
  Quote,
  Redo2,
  Save,
  Table2,
  Undo2,
} from "lucide-react";
import { NoteBlock, NoteDocument } from "../types";

export interface NotesEditorProps {
  note: NoteDocument;
  saveState?: "saved" | "saving" | "unsaved" | "error";
  isGuest?: boolean;
  onChange: (noteId: string, patch: { title?: string; content?: NoteBlock[] }) => void;
  onManualSave?: () => void;
}

const DEFAULT_BLOCKS: PartialBlock[] = [{ type: "paragraph", content: "" }];
const MAX_INLINE_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB private inline image cap

function toSafeInitialBlocks(raw: NoteBlock[] | undefined): PartialBlock[] {
  if (!Array.isArray(raw) || raw.length === 0) return DEFAULT_BLOCKS;
  return raw as unknown as PartialBlock[];
}

function slugifyTitle(title: string): string {
  const cleaned = (title || "codz-note")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "codz-note";
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function wrapStandaloneHtml(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    body {
      font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #0f172a;
      background: #f8fafc;
      margin: 0;
      padding: 40px 20px;
      line-height: 1.65;
    }
    main {
      max-width: 820px;
      margin: 0 auto;
      background: #ffffff;
      padding: 48px 56px;
      border-radius: 10px;
      box-shadow: 0 8px 30px rgba(15, 23, 42, 0.06);
    }
    h1.doc-title {
      font-size: 2.1rem;
      margin: 0 0 1.25rem 0;
      padding-bottom: 0.75rem;
      border-bottom: 1px solid #e2e8f0;
      color: #0f172a;
    }
    h1 { font-size: 1.65rem; margin: 1.5rem 0 0.65rem; }
    h2 { font-size: 1.35rem; margin: 1.35rem 0 0.5rem; }
    h3 { font-size: 1.12rem; margin: 1.1rem 0 0.4rem; }
    p { margin: 0 0 0.75rem; }
    blockquote {
      border-left: 3px solid #6366f1;
      margin: 0.9rem 0;
      padding: 0.35rem 1rem;
      color: #334155;
      background: #f8fafc;
    }
    pre {
      background: #0f172a;
      color: #e2e8f0;
      padding: 14px 16px;
      border-radius: 8px;
      overflow-x: auto;
      font-family: "JetBrains Mono", Consolas, monospace;
      font-size: 0.88rem;
    }
    code {
      font-family: "JetBrains Mono", Consolas, monospace;
      font-size: 0.9em;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 1rem 0;
    }
    th, td {
      border: 1px solid #cbd5e1;
      padding: 8px 12px;
      text-align: left;
      vertical-align: top;
    }
    th {
      background: #f1f5f9;
      font-weight: 600;
    }
    hr { border: 0; border-top: 1px solid #cbd5e1; margin: 1.25rem 0; }
    img { max-width: 100%; height: auto; border-radius: 6px; }
    @media print {
      body { background: #fff; padding: 0; }
      main { box-shadow: none; padding: 0; max-width: none; }
    }
  </style>
</head>
<body>
  <main>
    <h1 class="doc-title">${escapeHtml(title)}</h1>
    ${bodyHtml}
  </main>
</body>
</html>`;
}

function countWordsFromBlocks(blocks: unknown[]): number {
  let words = 0;
  const walk = (node: unknown) => {
    if (!node) return;
    if (typeof node === "string") {
      const trimmed = node.trim();
      if (trimmed) words += trimmed.split(/\s+/).length;
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (typeof node === "object") {
      const obj = node as Record<string, unknown>;
      if (typeof obj.text === "string") walk(obj.text);
      if (obj.content) walk(obj.content);
      if (obj.children) walk(obj.children);
      if (obj.rows) walk(obj.rows);
      if (obj.cells) walk(obj.cells);
    }
  };
  walk(blocks);
  return words;
}

interface InnerEditorProps {
  note: NoteDocument;
  saveState: "saved" | "saving" | "unsaved" | "error";
  isGuest: boolean;
  onChange: (noteId: string, patch: { title?: string; content?: NoteBlock[] }) => void;
  onManualSave?: () => void;
}

const BlockNoteSheet: React.FC<InnerEditorProps> = ({
  note,
  saveState,
  isGuest,
  onChange,
  onManualSave,
}) => {
  const [title, setTitle] = useState(note.title);
  const [wordCount, setWordCount] = useState(() => countWordsFromBlocks(note.content));
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const onChangeRef = useRef(onChange);
  const noteIdRef = useRef(note.id);
  const timerRef = useRef<number | null>(null);
  onChangeRef.current = onChange;
  noteIdRef.current = note.id;

  const uploadImageInline = useCallback(async (file: File): Promise<string> => {
    if (!file.type.startsWith("image/")) {
      throw new Error("Only image files can be embedded inside notes.");
    }
    if (file.size > MAX_INLINE_IMAGE_BYTES) {
      throw new Error("Images inside notes must be 2 MB or smaller.");
    }
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Could not read image file."));
      reader.readAsDataURL(file);
    });
  }, []);

  const editor = useCreateBlockNote({
    initialContent: toSafeInitialBlocks(note.content),
    extensions: [syntaxHighlighter],
    uploadFile: uploadImageInline,
  });

  useEffect(() => {
    setTitle(note.title);
  }, [note.title]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const flushContentNow = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const snapshot = editor.document as unknown as NoteBlock[];
    onChangeRef.current(noteIdRef.current, { content: snapshot });
  }, [editor]);

  const handleDocumentChange = useCallback(() => {
    const docBlocks = editor.document as unknown as NoteBlock[];
    setWordCount(countWordsFromBlocks(docBlocks));
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      onChangeRef.current(noteIdRef.current, { content: docBlocks });
    }, 250);
  }, [editor]);

  const handleTitleChange = (nextTitle: string) => {
    setTitle(nextTitle);
    const cleaned = nextTitle.trim();
    if (cleaned) {
      onChangeRef.current(noteIdRef.current, { title: cleaned });
    }
  };

  const handleSaveShortcut = useCallback(() => {
    flushContentNow();
    onManualSave?.();
  }, [flushContentNow, onManualSave]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSaveShortcut();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSaveShortcut]);

  const insertBlockAfterCursor = (block: PartialBlock) => {
    try {
      const pos = editor.getTextCursorPosition();
      editor.insertBlocks([block], pos.block, "after");
      const nextPos = editor.getTextCursorPosition();
      if (nextPos?.nextBlock) {
        editor.setTextCursorPosition(nextPos.nextBlock, "start");
      }
      editor.focus();
    } catch {
      const last = editor.document[editor.document.length - 1];
      if (last) editor.insertBlocks([block], last, "after");
      editor.focus();
    }
  };

  const handleExportMarkdown = async () => {
    try {
      const bodyMd = await editor.blocksToMarkdownLossy(editor.document);
      const md = `# ${title.trim() || "Untitled Note"}\n\n${bodyMd}\n`;
      triggerDownload(`${slugifyTitle(title)}.md`, md, "text/markdown;charset=utf-8");
      setExportNotice("Exported Markdown (.md)");
      window.setTimeout(() => setExportNotice(null), 2400);
    } catch {
      setExportNotice("Markdown export failed");
      window.setTimeout(() => setExportNotice(null), 2600);
    }
  };

  const handleExportHtml = async () => {
    try {
      const bodyHtml = await editor.blocksToFullHTML(editor.document);
      const fullHtml = wrapStandaloneHtml(title.trim() || "Untitled Note", bodyHtml);
      triggerDownload(`${slugifyTitle(title)}.html`, fullHtml, "text/html;charset=utf-8");
      setExportNotice("Exported HTML (.html)");
      window.setTimeout(() => setExportNotice(null), 2400);
    } catch {
      setExportNotice("HTML export failed");
      window.setTimeout(() => setExportNotice(null), 2600);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const formattedUpdated = useMemo(() => {
    if (!note.updated_at) return "";
    const dt = new Date(note.updated_at);
    return Number.isNaN(dt.getTime())
      ? ""
      : dt.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }, [note.updated_at]);

  const btnCls =
    "inline-flex items-center gap-1 rounded-md border border-transparent px-2 py-1 text-xs font-medium text-muted-foreground hover:border-border hover:bg-muted/80 hover:text-foreground transition-colors";

  return (
    <div className="codz-note-shell flex h-full flex-col bg-editor text-foreground">
      {/* Top Toolbar */}
      <div className="codz-no-print flex flex-wrap items-center gap-1 border-b border-border bg-card/95 px-3 py-2">
        <div className="hidden sm:flex items-center gap-1.5 pr-2 mr-1 border-r border-border">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-indigo-600 text-[10px] font-bold text-white">
            N
          </span>
          <span className="text-xs font-semibold text-foreground">Codz Notes</span>
        </div>

        <button
          type="button"
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
          onClick={() => editor.undo()}
          className={btnCls}
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Redo (Ctrl+Y)"
          aria-label="Redo"
          onClick={() => editor.redo()}
          className={btnCls}
        >
          <Redo2 className="h-3.5 w-3.5" />
        </button>

        <span className="mx-0.5 h-4 w-px bg-border" />

        <button
          type="button"
          title="Insert Heading 1"
          aria-label="Insert Heading 1"
          onClick={() => insertBlockAfterCursor({ type: "heading", props: { level: 1 }, content: "" })}
          className={btnCls}
        >
          <Heading1 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Insert Heading 2"
          aria-label="Insert Heading 2"
          onClick={() => insertBlockAfterCursor({ type: "heading", props: { level: 2 }, content: "" })}
          className={btnCls}
        >
          <Heading2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Insert Heading 3"
          aria-label="Insert Heading 3"
          onClick={() => insertBlockAfterCursor({ type: "heading", props: { level: 3 }, content: "" })}
          className={btnCls}
        >
          <Heading3 className="h-3.5 w-3.5" />
        </button>

        <span className="mx-0.5 h-4 w-px bg-border" />

        <button
          type="button"
          title="Insert Checklist"
          aria-label="Insert Checklist"
          onClick={() => insertBlockAfterCursor({ type: "checkListItem", content: "" })}
          className={btnCls}
        >
          <CheckSquare className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Checklist</span>
        </button>
        <button
          type="button"
          title="Insert 3×3 Table"
          aria-label="Insert Table"
          onClick={() =>
            insertBlockAfterCursor({
              type: "table",
              content: {
                type: "tableContent",
                rows: [
                  { cells: ["Column 1", "Column 2", "Column 3"] },
                  { cells: ["", "", ""] },
                  { cells: ["", "", ""] },
                ],
              },
            })
          }
          className={btnCls}
        >
          <Table2 className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Table</span>
        </button>
        <button
          type="button"
          title="Insert Code Block"
          aria-label="Insert Code Block"
          onClick={() => insertBlockAfterCursor({ type: "codeBlock", props: { language: "java" }, content: "" })}
          className={btnCls}
        >
          <Code2 className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Code</span>
        </button>
        <button
          type="button"
          title="Insert Quote"
          aria-label="Insert Quote"
          onClick={() => insertBlockAfterCursor({ type: "quote", content: "" })}
          className={btnCls}
        >
          <Quote className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Insert Divider"
          aria-label="Insert Divider"
          onClick={() => insertBlockAfterCursor({ type: "divider" })}
          className={btnCls}
        >
          <Minus className="h-3.5 w-3.5" />
        </button>

        {/* Right Actions */}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {exportNotice && (
            <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
              {exportNotice}
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleExportMarkdown()}
            className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted transition-colors"
            title="Export as Markdown (.md)"
          >
            <FileCode className="h-3.5 w-3.5 text-info" />
            <span>Markdown</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExportHtml()}
            className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted transition-colors"
            title="Export as HTML (.html)"
          >
            <Download className="h-3.5 w-3.5 text-primary" />
            <span>HTML</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted transition-colors"
            title="Print Note"
          >
            <Printer className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="hidden sm:inline">Print</span>
          </button>
          <button
            type="button"
            onClick={handleSaveShortcut}
            className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500 transition-colors"
            title="Save Note (Ctrl+S)"
          >
            {saveState === "saving" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : saveState === "saved" ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            <span>
              {saveState === "saving"
                ? "Saving..."
                : saveState === "unsaved"
                ? "Unsaved"
                : saveState === "error"
                ? "Retry Save"
                : "Saved"}
            </span>
          </button>
        </div>
      </div>

      {/* Light Document Sheet Canvas against Dark Codz IDE */}
      <div className="codz-note-scroll flex-1 overflow-y-auto bg-[#0f1320] px-4 py-6 sm:px-8 sm:py-8">
        <div className="codz-note-paper mx-auto w-full max-w-[860px] min-h-[760px] rounded-xl bg-white px-6 py-8 sm:px-14 sm:py-12 text-slate-900 shadow-2xl ring-1 ring-slate-900/10">
          {/* Document Title */}
          <div className="mb-6 border-b border-slate-200 pb-4">
            <input
              type="text"
              aria-label="Note title"
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              placeholder="Untitled Note"
              className="w-full border-0 bg-transparent text-3xl font-bold tracking-tight text-slate-900 placeholder:text-slate-300 focus:outline-none"
            />
            <div className="codz-no-print mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <FileText className="h-3 w-3 text-indigo-500" />
                {isGuest ? "Local guest note" : "Saved privately to your account"}
              </span>
              {formattedUpdated && <span>Updated {formattedUpdated}</span>}
              <span>Type <kbd className="rounded border border-slate-200 bg-slate-100 px-1 py-0.5 font-mono text-[10px] text-slate-600">/</kbd> for commands, tables, code blocks, checklists & more</span>
            </div>
          </div>

          {/* BlockNote Open-Source Rich Block Editor */}
          <div className="codz-blocknote-host" aria-label="BlockNote notes editor">
            <BlockNoteView
              editor={editor}
              theme="light"
              onChange={handleDocumentChange}
            />
          </div>
        </div>
      </div>

      {/* Footer Status Bar */}
      <div className="codz-no-print flex items-center justify-between border-t border-border bg-card/90 px-4 py-1 text-[11px] text-muted-foreground">
        <div className="flex items-center gap-3">
          <span>{wordCount} words</span>
          <span>BlockNote Structured JSON</span>
        </div>
        <span>Excluded from Java/Python compiler</span>
      </div>
    </div>
  );
};

export const NotesEditor: React.FC<NotesEditorProps> = ({
  note,
  saveState = "saved",
  isGuest = false,
  onChange,
  onManualSave,
}) => {
  // Remount cleanly per note ID so BlockNote initialContent & undo history stay strictly isolated per note
  return (
    <BlockNoteSheet
      key={note.id}
      note={note}
      saveState={saveState}
      isGuest={isGuest}
      onChange={onChange}
      onManualSave={onManualSave}
    />
  );
};
