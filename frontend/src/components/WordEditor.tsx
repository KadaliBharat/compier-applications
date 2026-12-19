import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Extension } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import TextStyle from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import FontFamily from "@tiptap/extension-font-family";
import TextAlign from "@tiptap/extension-text-align";
import Link from "@tiptap/extension-link";
import Table from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableHeader from "@tiptap/extension-table-header";
import TableCell from "@tiptap/extension-table-cell";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  AlertTriangle,
  Bold,
  Check,
  Columns,
  Download,
  FileText,
  Highlighter,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Loader2,
  Palette,
  Redo2,
  Replace,
  Rows,
  Save,
  Search,
  Table as TableIcon,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
  X,
} from "lucide-react";
import { FileNode } from "../types";
import {
  DocxPageSettings,
  MARGIN_PRESETS,
  MarginPreset,
  PageSizePreset,
  docxContentToEditorModel,
  editorHtmlToDocxDataUri,
} from "../utils/docxCodec";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    fontSize: {
      setFontSize: (size: string) => ReturnType;
      unsetFontSize: () => ReturnType;
    };
    indent: {
      increaseIndent: () => ReturnType;
      decreaseIndent: () => ReturnType;
    };
  }
}

const FontSizeExtension = Extension.create({
  name: "fontSize",
  addGlobalAttributes() {
    return [
      {
        types: ["textStyle"],
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (element) => element.style.fontSize || null,
            renderHTML: (attributes) => {
              if (!attributes.fontSize) return {};
              return { style: `font-size: ${attributes.fontSize}` };
            },
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setFontSize:
        (size: string) =>
        ({ chain }) =>
          chain().setMark("textStyle", { fontSize: size }).run(),
      unsetFontSize:
        () =>
        ({ chain }) =>
          chain().setMark("textStyle", { fontSize: null }).removeEmptyTextStyle().run(),
    };
  },
});

const IndentExtension = Extension.create({
  name: "indent",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          indent: {
            default: 0,
            parseHTML: (element) => {
              const raw = element.style.marginLeft || "";
              const pxMatch = raw.match(/^([\d.]+)px$/i);
              if (pxMatch) return Math.min(6, Math.max(0, Math.round(Number(pxMatch[1]) / 36)));
              const ptMatch = raw.match(/^([\d.]+)pt$/i);
              if (ptMatch) return Math.min(6, Math.max(0, Math.round(Number(ptMatch[1]) / 27)));
              return 0;
            },
            renderHTML: (attributes) => {
              const level = Number(attributes.indent || 0);
              if (!level) return {};
              return { style: `margin-left: ${level * 36}px` };
            },
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      increaseIndent:
        () =>
        ({ tr, state, dispatch }) => {
          const { from, to } = state.selection;
          let changed = false;
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (node.type.name === "paragraph" || node.type.name === "heading") {
              const next = Math.min(6, Number(node.attrs.indent || 0) + 1);
              if (next !== Number(node.attrs.indent || 0)) {
                tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
                changed = true;
              }
            }
          });
          if (changed && dispatch) dispatch(tr);
          return changed;
        },
      decreaseIndent:
        () =>
        ({ tr, state, dispatch }) => {
          const { from, to } = state.selection;
          let changed = false;
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (node.type.name === "paragraph" || node.type.name === "heading") {
              const next = Math.max(0, Number(node.attrs.indent || 0) - 1);
              if (next !== Number(node.attrs.indent || 0)) {
                tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
                changed = true;
              }
            }
          });
          if (changed && dispatch) dispatch(tr);
          return changed;
        },
    };
  },
});

const FONT_FAMILIES = [
  "Calibri",
  "Arial",
  "Georgia",
  "Times New Roman",
  "Verdana",
  "Inter",
  "Consolas",
  "JetBrains Mono",
];

const FONT_SIZES = ["10pt", "11pt", "12pt", "14pt", "16pt", "18pt", "20pt", "24pt", "28pt"];

const HIGHLIGHT_SWATCHES = [
  { label: "None", color: "" },
  { label: "Yellow", color: "#fef08a" },
  { label: "Cyan", color: "#bae6fd" },
  { label: "Lime", color: "#d9f99d" },
  { label: "Pink", color: "#fbcfe8" },
  { label: "Orange", color: "#fed7aa" },
];

export interface WordEditorProps {
  fileNode: FileNode;
  saveState?: "saved" | "saving" | "unsaved" | "error";
  onChange: (nodeId: string, nextContent: string) => void;
  onManualSave?: () => void;
  onDownloadDocx?: (node: FileNode) => Promise<void> | void;
}

interface TextMatch {
  from: number;
  to: number;
}

function findMatchesInDoc(
  editor: ReturnType<typeof useEditor>,
  query: string
): TextMatch[] {
  if (!editor || !query.trim()) return [];
  const needle = query.toLowerCase();
  const matches: TextMatch[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    const hay = node.text.toLowerCase();
    let idx = hay.indexOf(needle);
    while (idx !== -1) {
      matches.push({ from: pos + idx, to: pos + idx + needle.length });
      idx = hay.indexOf(needle, idx + Math.max(1, needle.length));
    }
  });
  return matches;
}

export function WordEditor({
  fileNode,
  saveState = "saved",
  onChange,
  onManualSave,
  onDownloadDocx,
}: WordEditorProps) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [pageSettings, setPageSettings] = useState<DocxPageSettings>({
    marginPreset: "normal",
    pageSize: "letter",
  });
  const [showFindBar, setShowFindBar] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceValue, setReplaceValue] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [showHighlightMenu, setShowHighlightMenu] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [wordStats, setWordStats] = useState({ words: 0, chars: 0 });
  const [, setToolbarTick] = useState(0);

  const activeNodeIdRef = useRef(fileNode.id);
  const activeFileNameRef = useRef(fileNode.name);
  const lastSerializedRef = useRef<string | null>(null);
  const isHydratingRef = useRef(false);
  const serializeTimerRef = useRef<number | null>(null);
  const pageSettingsRef = useRef(pageSettings);
  const onChangeRef = useRef(onChange);

  activeNodeIdRef.current = fileNode.id;
  activeFileNameRef.current = fileNode.name;
  pageSettingsRef.current = pageSettings;
  onChangeRef.current = onChange;

  const updateWordStats = useCallback((text: string) => {
    const trimmed = text.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    setWordStats({ words, chars: text.length });
  }, []);

  const flushSerializationNow = useCallback(
    async (
      htmlContent: string,
      settings: DocxPageSettings,
      targetNodeId: string,
      targetName: string
    ) => {
      try {
        const dataUri = await editorHtmlToDocxDataUri(htmlContent, settings, targetName);
        if (activeNodeIdRef.current !== targetNodeId) return;
        lastSerializedRef.current = dataUri;
        onChangeRef.current(targetNodeId, dataUri);
      } catch (err) {
        console.error("Failed to serialize .docx document:", err);
      }
    },
    []
  );

  const scheduleSerialize = useCallback(
    (htmlContent: string, settings?: DocxPageSettings) => {
      const targetNodeId = activeNodeIdRef.current;
      const targetName = activeFileNameRef.current;
      const effectiveSettings = settings || pageSettingsRef.current;
      if (serializeTimerRef.current !== null) {
        window.clearTimeout(serializeTimerRef.current);
      }
      serializeTimerRef.current = window.setTimeout(() => {
        serializeTimerRef.current = null;
        void flushSerializationNow(htmlContent, effectiveSettings, targetNodeId, targetName);
      }, 220);
    },
    [flushSerializationNow]
  );

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        codeBlock: false,
      }),
      Underline,
      TextStyle,
      FontSizeExtension,
      IndentExtension,
      Color,
      Highlight.configure({ multicolor: true }),
      FontFamily,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        HTMLAttributes: { rel: "noopener noreferrer" },
      }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
    ],
    content: "<p></p>",
    editorProps: {
      attributes: {
        class: "codz-docx-sheet min-h-[740px]",
        "aria-label": "Word document editor",
        "data-placeholder": "Start typing your Word document...",
      },
    },
    onUpdate: ({ editor: ed }) => {
      setToolbarTick((n) => n + 1);
      updateWordStats(ed.getText());
      if (isHydratingRef.current) return;
      scheduleSerialize(ed.getHTML());
    },
    onSelectionUpdate: () => {
      setToolbarTick((n) => n + 1);
    },
  });

  // Hydrate editor whenever active file node or external content changes
  useEffect(() => {
    if (!editor) return;
    if (
      lastSerializedRef.current !== null &&
      lastSerializedRef.current === fileNode.content &&
      activeNodeIdRef.current === fileNode.id
    ) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    if (serializeTimerRef.current !== null) {
      window.clearTimeout(serializeTimerRef.current);
      serializeTimerRef.current = null;
    }

    void (async () => {
      try {
        const model = await docxContentToEditorModel(fileNode.content || "");
        if (cancelled) return;
        isHydratingRef.current = true;
        editor.commands.setContent(model.html || "<p></p>", false);
        setPageSettings(model.pageSettings);
        pageSettingsRef.current = model.pageSettings;
        setWarnings(model.warnings);
        updateWordStats(editor.getText());
        lastSerializedRef.current = fileNode.content || "";
        if (!fileNode.content) {
          // Ensure blank cloud/guest file immediately acquires canonical binary payload on first edit or load
          const initialUri = await editorHtmlToDocxDataUri(
            model.html || "<p></p>",
            model.pageSettings,
            fileNode.name
          );
          if (!cancelled) {
            lastSerializedRef.current = initialUri;
          }
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : "Unable to parse this .docx document."
          );
        }
      } finally {
        if (!cancelled) {
          isHydratingRef.current = false;
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [editor, fileNode.id, fileNode.content, fileNode.name, updateWordStats]);

  // Clear pending timer on unmount
  useEffect(() => {
    return () => {
      if (serializeTimerRef.current !== null) {
        window.clearTimeout(serializeTimerRef.current);
      }
    };
  }, []);

  // Keyboard shortcuts: Ctrl/Cmd+S to save, Ctrl/Cmd+F to find & replace
  const handleForceSave = useCallback(async () => {
    if (!editor) return;
    if (serializeTimerRef.current !== null) {
      window.clearTimeout(serializeTimerRef.current);
      serializeTimerRef.current = null;
    }
    await flushSerializationNow(
      editor.getHTML(),
      pageSettingsRef.current,
      activeNodeIdRef.current,
      activeFileNameRef.current
    );
    onManualSave?.();
  }, [editor, flushSerializationNow, onManualSave]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const metaOrCtrl = e.metaKey || e.ctrlKey;
      if (!metaOrCtrl) return;
      if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleForceSave();
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        setShowFindBar((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleForceSave]);

  const handlePageSettingsChange = (patch: Partial<DocxPageSettings>) => {
    if (!editor) return;
    const next: DocxPageSettings = { ...pageSettings, ...patch };
    setPageSettings(next);
    pageSettingsRef.current = next;
    scheduleSerialize(editor.getHTML(), next);
  };

  const handleDownload = async () => {
    if (!editor || downloading) return;
    setDownloading(true);
    try {
      await handleForceSave();
      if (onDownloadDocx) {
        await onDownloadDocx({
          ...fileNode,
          content: lastSerializedRef.current || fileNode.content,
        });
      }
    } finally {
      setDownloading(false);
    }
  };

  const matches = useMemo(() => findMatchesInDoc(editor, findQuery), [editor, findQuery]);

  const jumpToMatch = (idx: number) => {
    if (!editor || matches.length === 0) return;
    const safeIdx = ((idx % matches.length) + matches.length) % matches.length;
    setMatchIndex(safeIdx);
    const hit = matches[safeIdx];
    editor.chain().focus().setTextSelection({ from: hit.from, to: hit.to }).run();
  };

  const handleReplaceCurrent = () => {
    if (!editor || matches.length === 0) return;
    const safeIdx = ((matchIndex % matches.length) + matches.length) % matches.length;
    const hit = matches[safeIdx];
    editor.chain().focus().insertContentAt({ from: hit.from, to: hit.to }, replaceValue).run();
    setMatchIndex(safeIdx);
  };

  const handleReplaceAll = () => {
    if (!editor || matches.length === 0) return;
    const sorted = [...matches].sort((a, b) => b.from - a.from);
    const chain = editor.chain().focus();
    for (const hit of sorted) {
      chain.insertContentAt({ from: hit.from, to: hit.to }, replaceValue);
    }
    chain.run();
    setMatchIndex(0);
  };

  const applyHyperlink = () => {
    if (!editor) return;
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      setShowLinkInput(false);
      return;
    }
    const normalized =
      /^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
    editor.chain().focus().extendMarkRange("link").setLink({ href: normalized }).run();
    setShowLinkInput(false);
    setLinkUrl("");
  };

  const activeBlockStyle = editor?.isActive("heading", { level: 1 })
    ? "h1"
    : editor?.isActive("heading", { level: 2 })
    ? "h2"
    : editor?.isActive("heading", { level: 3 })
    ? "h3"
    : "p";

  const activeFontFamily =
    (editor?.getAttributes("textStyle").fontFamily as string | undefined) || "Calibri";
  const activeFontSize =
    (editor?.getAttributes("textStyle").fontSize as string | undefined) || "11pt";
  const activeTextColor =
    (editor?.getAttributes("textStyle").color as string | undefined) || "#111827";
  const inTable = editor?.isActive("table") || false;

  const marginSpec = MARGIN_PRESETS[pageSettings.marginPreset] || MARGIN_PRESETS.normal;
  const pageMaxWidthPx = pageSettings.pageSize === "a4" ? 794 : 816;
  const sheetPaddingStyle: React.CSSProperties = {
    maxWidth: `${pageMaxWidthPx}px`,
    paddingTop: `${Math.round(marginSpec.topIn * 56)}px`,
    paddingBottom: `${Math.round(marginSpec.bottomIn * 56)}px`,
    paddingLeft: `${Math.round(marginSpec.leftIn * 64)}px`,
    paddingRight: `${Math.round(marginSpec.rightIn * 64)}px`,
  };

  const toolBtnClass = (active = false) =>
    `inline-flex items-center justify-center rounded-md px-1.5 py-1 text-xs font-medium transition-colors ${
      active
        ? "bg-primary/20 text-primary border border-primary/40"
        : "text-muted-foreground hover:bg-muted/80 hover:text-foreground border border-transparent"
    }`;

  return (
    <div className="flex h-full flex-col bg-editor text-foreground select-text">
      {/* Microsoft Word Style Ribbon Toolbar */}
      <div className="border-b border-border bg-card/90 px-3 py-2 flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Document Badge */}
          <div className="hidden sm:flex items-center gap-1.5 pr-2 mr-1 border-r border-border">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-blue-600 text-[11px] font-bold text-white">
              W
            </span>
            <span className="text-xs font-semibold text-foreground truncate max-w-[140px]">
              {fileNode.name}
            </span>
          </div>

          {/* Undo / Redo */}
          <button
            type="button"
            title="Undo (Ctrl+Z)"
            onClick={() => editor?.chain().focus().undo().run()}
            disabled={!editor?.can().undo()}
            className={`${toolBtnClass(false)} disabled:opacity-35`}
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Redo (Ctrl+Y)"
            onClick={() => editor?.chain().focus().redo().run()}
            disabled={!editor?.can().redo()}
            className={`${toolBtnClass(false)} disabled:opacity-35`}
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <span className="mx-0.5 h-4 w-px bg-border" />

          {/* Heading / Paragraph */}
          <select
            aria-label="Text style"
            value={activeBlockStyle}
            onChange={(e) => {
              const val = e.target.value;
              if (!editor) return;
              if (val === "p") editor.chain().focus().setParagraph().run();
              else if (val === "h1") editor.chain().focus().setHeading({ level: 1 }).run();
              else if (val === "h2") editor.chain().focus().setHeading({ level: 2 }).run();
              else if (val === "h3") editor.chain().focus().setHeading({ level: 3 }).run();
            }}
            className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:border-primary"
          >
            <option value="p">Normal</option>
            <option value="h1">Heading 1</option>
            <option value="h2">Heading 2</option>
            <option value="h3">Heading 3</option>
          </select>

          {/* Font Family */}
          <select
            aria-label="Font family"
            value={activeFontFamily}
            onChange={(e) => editor?.chain().focus().setFontFamily(e.target.value).run()}
            className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:border-primary max-w-[115px]"
          >
            {FONT_FAMILIES.map((font) => (
              <option key={font} value={font}>
                {font}
              </option>
            ))}
          </select>

          {/* Font Size */}
          <select
            aria-label="Font size"
            value={activeFontSize}
            onChange={(e) => editor?.chain().focus().setFontSize(e.target.value).run()}
            className="h-7 rounded-md border border-border bg-background px-1.5 text-xs text-foreground focus:outline-none focus:border-primary"
          >
            {FONT_SIZES.map((sz) => (
              <option key={sz} value={sz}>
                {sz}
              </option>
            ))}
          </select>

          <span className="mx-0.5 h-4 w-px bg-border" />

          {/* Bold, Italic, Underline */}
          <button
            type="button"
            title="Bold (Ctrl+B)"
            aria-label="Bold"
            onClick={() => editor?.chain().focus().toggleBold().run()}
            className={toolBtnClass(editor?.isActive("bold"))}
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Italic (Ctrl+I)"
            aria-label="Italic"
            onClick={() => editor?.chain().focus().toggleItalic().run()}
            className={toolBtnClass(editor?.isActive("italic"))}
          >
            <Italic className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Underline (Ctrl+U)"
            aria-label="Underline"
            onClick={() => editor?.chain().focus().toggleUnderline().run()}
            className={toolBtnClass(editor?.isActive("underline"))}
          >
            <UnderlineIcon className="h-3.5 w-3.5" />
          </button>

          {/* Text Color */}
          <label
            title="Text color"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted/80 hover:text-foreground"
          >
            <Palette className="h-3.5 w-3.5" />
            <input
              type="color"
              aria-label="Text color"
              value={activeTextColor.startsWith("#") ? activeTextColor : "#111827"}
              onChange={(e) => editor?.chain().focus().setColor(e.target.value).run()}
              className="h-3.5 w-4 cursor-pointer border-0 bg-transparent p-0"
            />
          </label>

          {/* Highlight Picker */}
          <div className="relative">
            <button
              type="button"
              title="Text highlight color"
              aria-label="Highlight color"
              onClick={() => setShowHighlightMenu((v) => !v)}
              className={toolBtnClass(editor?.isActive("highlight"))}
            >
              <Highlighter className="h-3.5 w-3.5" />
            </button>
            {showHighlightMenu && (
              <div className="absolute left-0 top-full z-30 mt-1 flex items-center gap-1 rounded-lg border border-border bg-popover p-1.5 shadow-xl">
                {HIGHLIGHT_SWATCHES.map((sw) => (
                  <button
                    key={sw.label}
                    type="button"
                    title={sw.label}
                    onClick={() => {
                      if (!editor) return;
                      if (!sw.color) editor.chain().focus().unsetHighlight().run();
                      else editor.chain().focus().setHighlight({ color: sw.color }).run();
                      setShowHighlightMenu(false);
                    }}
                    className="h-5 w-5 rounded border border-border flex items-center justify-center text-[10px] font-bold text-slate-700"
                    style={{ backgroundColor: sw.color || "#ffffff" }}
                  >
                    {!sw.color ? "×" : ""}
                  </button>
                ))}
              </div>
            )}
          </div>

          <span className="mx-0.5 h-4 w-px bg-border" />

          {/* Alignment */}
          <button
            type="button"
            title="Align left"
            aria-label="Align left"
            onClick={() => editor?.chain().focus().setTextAlign("left").run()}
            className={toolBtnClass(editor?.isActive({ textAlign: "left" }))}
          >
            <AlignLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Align center"
            aria-label="Align center"
            onClick={() => editor?.chain().focus().setTextAlign("center").run()}
            className={toolBtnClass(editor?.isActive({ textAlign: "center" }))}
          >
            <AlignCenter className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Align right"
            aria-label="Align right"
            onClick={() => editor?.chain().focus().setTextAlign("right").run()}
            className={toolBtnClass(editor?.isActive({ textAlign: "right" }))}
          >
            <AlignRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Justify"
            aria-label="Justify"
            onClick={() => editor?.chain().focus().setTextAlign("justify").run()}
            className={toolBtnClass(editor?.isActive({ textAlign: "justify" }))}
          >
            <AlignJustify className="h-3.5 w-3.5" />
          </button>

          <span className="mx-0.5 h-4 w-px bg-border" />

          {/* Lists & Indentation */}
          <button
            type="button"
            title="Bulleted list"
            aria-label="Bulleted list"
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
            className={toolBtnClass(editor?.isActive("bulletList"))}
          >
            <List className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Numbered list"
            aria-label="Numbered list"
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
            className={toolBtnClass(editor?.isActive("orderedList"))}
          >
            <ListOrdered className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Decrease indent"
            aria-label="Decrease indent"
            onClick={() => editor?.chain().focus().decreaseIndent().run()}
            className={toolBtnClass(false)}
          >
            <IndentDecrease className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Increase indent"
            aria-label="Increase indent"
            onClick={() => editor?.chain().focus().increaseIndent().run()}
            className={toolBtnClass(false)}
          >
            <IndentIncrease className="h-3.5 w-3.5" />
          </button>

          <span className="mx-0.5 h-4 w-px bg-border" />

          {/* Table & Hyperlink */}
          <button
            type="button"
            title="Insert 3x3 table"
            aria-label="Insert table"
            onClick={() =>
              editor
                ?.chain()
                .focus()
                .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                .run()
            }
            className={toolBtnClass(inTable)}
          >
            <TableIcon className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            title="Insert or edit hyperlink"
            aria-label="Insert hyperlink"
            onClick={() => {
              const existing = (editor?.getAttributes("link").href as string | undefined) || "";
              setLinkUrl(existing);
              setShowLinkInput((v) => !v);
            }}
            className={toolBtnClass(editor?.isActive("link") || showLinkInput)}
          >
            <LinkIcon className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            title="Find and replace (Ctrl+F)"
            aria-label="Find and replace"
            onClick={() => setShowFindBar((v) => !v)}
            className={toolBtnClass(showFindBar)}
          >
            <Search className="h-3.5 w-3.5" />
          </button>

          {/* Right Action Controls: Page Layout, Save, Download */}
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <select
              aria-label="Page margins"
              value={pageSettings.marginPreset}
              onChange={(e) =>
                handlePageSettingsChange({ marginPreset: e.target.value as MarginPreset })
              }
              className="h-7 rounded-md border border-border bg-background px-2 text-[11px] text-foreground focus:outline-none focus:border-primary"
            >
              {(Object.keys(MARGIN_PRESETS) as MarginPreset[]).map((key) => (
                <option key={key} value={key}>
                  Margins: {MARGIN_PRESETS[key].label}
                </option>
              ))}
            </select>

            <select
              aria-label="Page size"
              value={pageSettings.pageSize}
              onChange={(e) =>
                handlePageSettingsChange({ pageSize: e.target.value as PageSizePreset })
              }
              className="h-7 rounded-md border border-border bg-background px-2 text-[11px] text-foreground focus:outline-none focus:border-primary"
            >
              <option value="letter">US Letter</option>
              <option value="a4">A4</option>
            </select>

            <button
              type="button"
              onClick={() => void handleForceSave()}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted transition-colors"
              title="Save document (Ctrl+S)"
            >
              {saveState === "saving" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
              ) : saveState === "saved" ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Save className="h-3.5 w-3.5 text-amber-500" />
              )}
              <span>
                {saveState === "saving"
                  ? "Saving"
                  : saveState === "unsaved"
                  ? "Unsaved"
                  : saveState === "error"
                  ? "Retry Save"
                  : "Saved"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={downloading}
              className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50 transition-colors"
              title="Download .docx file"
            >
              {downloading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>Download .docx</span>
            </button>
          </div>
        </div>

        {/* Contextual Table Editing Controls */}
        {inTable && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-blue-500/30 bg-blue-500/10 px-2.5 py-1 text-xs">
            <span className="font-semibold text-blue-400 mr-1">Table:</span>
            <button
              type="button"
              onClick={() => editor?.chain().focus().addRowAfter().run()}
              className="inline-flex items-center gap-1 rounded bg-background/80 px-2 py-0.5 text-foreground hover:bg-background"
            >
              <Rows className="h-3 w-3" /> + Row
            </button>
            <button
              type="button"
              onClick={() => editor?.chain().focus().deleteRow().run()}
              className="inline-flex items-center gap-1 rounded bg-background/80 px-2 py-0.5 text-foreground hover:bg-background"
            >
              - Row
            </button>
            <button
              type="button"
              onClick={() => editor?.chain().focus().addColumnAfter().run()}
              className="inline-flex items-center gap-1 rounded bg-background/80 px-2 py-0.5 text-foreground hover:bg-background"
            >
              <Columns className="h-3 w-3" /> + Column
            </button>
            <button
              type="button"
              onClick={() => editor?.chain().focus().deleteColumn().run()}
              className="inline-flex items-center gap-1 rounded bg-background/80 px-2 py-0.5 text-foreground hover:bg-background"
            >
              - Column
            </button>
            <button
              type="button"
              onClick={() => editor?.chain().focus().deleteTable().run()}
              className="inline-flex items-center gap-1 rounded bg-destructive/15 px-2 py-0.5 text-destructive hover:bg-destructive/25 ml-auto"
            >
              <Trash2 className="h-3 w-3" /> Delete Table
            </button>
          </div>
        )}

        {/* Hyperlink Popover Row */}
        {showLinkInput && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-background/90 px-2.5 py-1.5 text-xs">
            <LinkIcon className="h-3.5 w-3.5 text-primary" />
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://example.com"
              className="flex-1 min-w-[200px] rounded border border-border bg-card px-2 py-1 text-xs text-foreground focus:outline-none focus:border-primary"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyHyperlink();
                } else if (e.key === "Escape") {
                  setShowLinkInput(false);
                }
              }}
            />
            <button
              type="button"
              onClick={applyHyperlink}
              className="rounded bg-primary px-2.5 py-1 font-medium text-primary-foreground hover:opacity-90"
            >
              Apply Link
            </button>
            <button
              type="button"
              onClick={() => {
                editor?.chain().focus().extendMarkRange("link").unsetLink().run();
                setShowLinkInput(false);
                setLinkUrl("");
              }}
              className="rounded border border-border px-2 py-1 text-muted-foreground hover:text-foreground"
            >
              Remove
            </button>
            <button
              type="button"
              onClick={() => setShowLinkInput(false)}
              className="p-1 text-muted-foreground hover:text-foreground"
              aria-label="Close link editor"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Find & Replace Row */}
        {showFindBar && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-background/90 px-2.5 py-1.5 text-xs">
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="text"
              value={findQuery}
              onChange={(e) => {
                setFindQuery(e.target.value);
                setMatchIndex(0);
              }}
              placeholder="Find text..."
              aria-label="Find text"
              className="w-40 rounded border border-border bg-card px-2 py-1 text-xs text-foreground focus:outline-none focus:border-primary"
            />
            <Replace className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="text"
              value={replaceValue}
              onChange={(e) => setReplaceValue(e.target.value)}
              placeholder="Replace with..."
              aria-label="Replace with"
              className="w-40 rounded border border-border bg-card px-2 py-1 text-xs text-foreground focus:outline-none focus:border-primary"
            />
            <span className="text-[11px] text-muted-foreground min-w-[60px]">
              {matches.length > 0 ? `${(matchIndex % matches.length) + 1} / ${matches.length}` : "0 matches"}
            </span>
            <button
              type="button"
              onClick={() => jumpToMatch(matchIndex + 1)}
              disabled={matches.length === 0}
              className="rounded border border-border px-2 py-1 text-foreground hover:bg-muted disabled:opacity-40"
            >
              Next
            </button>
            <button
              type="button"
              onClick={handleReplaceCurrent}
              disabled={matches.length === 0}
              className="rounded border border-border px-2 py-1 text-foreground hover:bg-muted disabled:opacity-40"
            >
              Replace
            </button>
            <button
              type="button"
              onClick={handleReplaceAll}
              disabled={matches.length === 0}
              className="rounded bg-primary px-2 py-1 text-primary-foreground hover:opacity-90 disabled:opacity-40"
            >
              Replace All
            </button>
            <button
              type="button"
              onClick={() => setShowFindBar(false)}
              className="ml-auto p-1 text-muted-foreground hover:text-foreground"
              aria-label="Close find and replace"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Import / Compatibility Warnings */}
        {warnings.length > 0 && (
          <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
            <div className="flex-1 space-y-0.5">
              {warnings.map((w, idx) => (
                <div key={idx}>{w}</div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setWarnings([])}
              className="text-amber-300/80 hover:text-amber-200"
              aria-label="Dismiss warnings"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Document Canvas */}
      <div className="flex-1 overflow-auto bg-[#0f1320] p-4 sm:p-8">
        {loading ? (
          <div className="flex h-64 items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <span>Opening Word document...</span>
          </div>
        ) : loadError ? (
          <div className="mx-auto max-w-lg rounded-xl border border-destructive/40 bg-destructive/10 p-6 text-center text-sm text-destructive">
            <FileText className="mx-auto mb-2 h-8 w-8" />
            <p className="font-semibold">Unable to load Word document</p>
            <p className="mt-1 text-xs opacity-90">{loadError}</p>
          </div>
        ) : (
          <div
            className="mx-auto rounded-sm bg-white shadow-2xl ring-1 ring-black/15"
            style={sheetPaddingStyle}
          >
            <EditorContent editor={editor} />
          </div>
        )}
      </div>

      {/* Document Footer Bar */}
      <div className="flex items-center justify-between border-t border-border bg-card/80 px-4 py-1 text-[11px] text-muted-foreground">
        <div className="flex items-center gap-3">
          <span>{wordStats.words} words</span>
          <span>{wordStats.chars} characters</span>
          <span>{pageSettings.pageSize === "a4" ? "A4" : "US Letter"}</span>
          <span>Margins: {marginSpec.label}</span>
        </div>
        <span>Word Document (.docx) • Excluded from Java/Python compiler</span>
      </div>
    </div>
  );
}
