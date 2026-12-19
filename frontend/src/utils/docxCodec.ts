import JSZip from "jszip";
import {
  AlignmentType,
  BorderStyle,
  Document as DocxDocument,
  ExternalHyperlink,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
  convertInchesToTwip,
} from "docx";

export const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const DOCX_DATA_URI_PREFIX = `data:${DOCX_MIME};base64,`;

export type MarginPreset = "normal" | "narrow" | "moderate" | "wide";
export type PageSizePreset = "letter" | "a4";

export interface DocxPageSettings {
  marginPreset: MarginPreset;
  pageSize: PageSizePreset;
}

export interface DocxImportResult {
  html: string;
  pageSettings: DocxPageSettings;
  warnings: string[];
}

export const MARGIN_PRESETS: Record<
  MarginPreset,
  { label: string; topIn: number; bottomIn: number; leftIn: number; rightIn: number }
> = {
  normal: { label: "Normal (1 in)", topIn: 1, bottomIn: 1, leftIn: 1, rightIn: 1 },
  narrow: { label: "Narrow (0.5 in)", topIn: 0.5, bottomIn: 0.5, leftIn: 0.5, rightIn: 0.5 },
  moderate: { label: "Moderate (0.75 in)", topIn: 0.75, bottomIn: 0.75, leftIn: 0.75, rightIn: 0.75 },
  wide: { label: "Wide (1.5 in)", topIn: 1, bottomIn: 1, leftIn: 1.5, rightIn: 1.5 },
};

export function isDocxPath(path: string | null | undefined): boolean {
  return (path || "").trim().toLowerCase().endsWith(".docx");
}

export function isBinaryDocumentNode(node: { path: string; is_binary?: boolean }): boolean {
  return Boolean(node.is_binary) || isDocxPath(node.path);
}

export function dataUriToUint8Array(payload: string): Uint8Array {
  const trimmed = (payload || "").trim();
  if (!trimmed) return new Uint8Array(0);
  let b64 = trimmed;
  if (trimmed.startsWith("data:")) {
    const comma = trimmed.indexOf(",");
    if (comma === -1) throw new Error("Malformed Word document data URI.");
    b64 = trimmed.slice(comma + 1);
  } else if (trimmed.startsWith("base64:")) {
    b64 = trimmed.slice(7);
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function uint8ArrayToDocxDataUri(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return `${DOCX_DATA_URI_PREFIX}${btoa(parts.join(""))}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sanitizeUrl(raw: string): string | null {
  const trimmed = (raw || "").trim();
  if (!trimmed) return null;
  if (/^(https?:|mailto:)/i.test(trimmed)) return trimmed;
  return null;
}

function wAttr(el: Element, localName: string): string | null {
  return (
    el.getAttribute(`w:${localName}`) ??
    el.getAttributeNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main", localName) ??
    el.getAttribute(localName)
  );
}

function directChildren(el: Element, localName: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < el.children.length; i++) {
    const child = el.children[i]!;
    if (child.localName === localName) out.push(child);
  }
  return out;
}

function firstChild(el: Element, localName: string): Element | null {
  for (let i = 0; i < el.children.length; i++) {
    const child = el.children[i]!;
    if (child.localName === localName) return child;
  }
  return null;
}

const WORD_HIGHLIGHT_TO_CSS: Record<string, string> = {
  yellow: "#fef08a",
  green: "#bbf7d0",
  cyan: "#bae6fd",
  magenta: "#fbcfe8",
  blue: "#bfdbfe",
  red: "#fecaca",
  darkblue: "#c7d2fe",
  darkcyan: "#a5f3fc",
  darkgreen: "#a7f3d0",
  darkmagenta: "#f5d0fe",
  darkred: "#fca5a5",
  darkyellow: "#fde68a",
  lightgray: "#e2e8f0",
  darkgray: "#cbd5e1",
};

function parseRunHtml(rEl: Element): string {
  const rPr = firstChild(rEl, "rPr");
  let bold = false;
  let italic = false;
  let underline = false;
  let strike = false;
  const styles: string[] = [];
  let highlightColor = "";

  if (rPr) {
    const bEl = firstChild(rPr, "b");
    if (bEl && wAttr(bEl, "val") !== "0" && wAttr(bEl, "val") !== "false") bold = true;
    const iEl = firstChild(rPr, "i");
    if (iEl && wAttr(iEl, "val") !== "0" && wAttr(iEl, "val") !== "false") italic = true;
    const uEl = firstChild(rPr, "u");
    if (uEl && wAttr(uEl, "val") !== "none") underline = true;
    const sEl = firstChild(rPr, "strike");
    if (sEl && wAttr(sEl, "val") !== "0") strike = true;

    const colEl = firstChild(rPr, "color");
    const colVal = colEl ? wAttr(colEl, "val") : null;
    if (colVal && /^[0-9A-Fa-f]{6}$/.test(colVal) && colVal.toLowerCase() !== "auto") {
      styles.push(`color:#${colVal}`);
    }

    const hlEl = firstChild(rPr, "highlight");
    const hlVal = hlEl ? (wAttr(hlEl, "val") || "").toLowerCase() : "";
    if (hlVal && hlVal !== "none") {
      highlightColor = WORD_HIGHLIGHT_TO_CSS[hlVal] || "#fef08a";
    } else {
      const shdEl = firstChild(rPr, "shd");
      const shdFill = shdEl ? wAttr(shdEl, "fill") : null;
      if (shdFill && /^[0-9A-Fa-f]{6}$/.test(shdFill) && shdFill.toLowerCase() !== "ffffff") {
        highlightColor = `#${shdFill}`;
      }
    }

    const fontsEl = firstChild(rPr, "rFonts");
    const fontName = fontsEl ? wAttr(fontsEl, "ascii") || wAttr(fontsEl, "hAnsi") : null;
    if (fontName) {
      styles.push(`font-family:${escapeHtml(fontName)}`);
    }

    const szEl = firstChild(rPr, "sz");
    const szHalfPts = szEl ? Number(wAttr(szEl, "val")) : NaN;
    if (!Number.isNaN(szHalfPts) && szHalfPts > 0) {
      const pt = Math.round((szHalfPts / 2) * 10) / 10;
      styles.push(`font-size:${pt}pt`);
    }
  }

  let inner = "";
  for (let i = 0; i < rEl.children.length; i++) {
    const child = rEl.children[i]!;
    if (child.localName === "t") {
      inner += escapeHtml(child.textContent || "");
    } else if (child.localName === "br") {
      inner += "<br />";
    } else if (child.localName === "tab") {
      inner += "    ";
    }
  }
  if (!inner) return "";

  if (styles.length > 0) {
    inner = `<span style="${styles.join(";")}">${inner}</span>`;
  }
  if (highlightColor) {
    inner = `<mark data-color="${highlightColor}" style="background-color:${highlightColor}">${inner}</mark>`;
  }
  if (underline) inner = `<u>${inner}</u>`;
  if (strike) inner = `<s>${inner}</s>`;
  if (italic) inner = `<em>${inner}</em>`;
  if (bold) inner = `<strong>${inner}</strong>`;
  return inner;
}

function parseParagraphContent(pEl: Element, rels: Map<string, string>): string {
  let out = "";
  for (let i = 0; i < pEl.children.length; i++) {
    const child = pEl.children[i]!;
    if (child.localName === "r") {
      out += parseRunHtml(child);
    } else if (child.localName === "hyperlink") {
      const rId =
        child.getAttribute("r:id") ||
        child.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ||
        "";
      const target = sanitizeUrl(rels.get(rId) || "");
      const linkInner = directChildren(child, "r").map(parseRunHtml).join("");
      if (target && linkInner) {
        out += `<a href="${escapeHtml(target)}" target="_blank" rel="noopener noreferrer">${linkInner}</a>`;
      } else {
        out += linkInner;
      }
    }
  }
  return out;
}

interface ParagraphMeta {
  tag: "p" | "h1" | "h2" | "h3" | "h4";
  align: string;
  indentLevel: number;
  listType: "bullet" | "ordered" | null;
  listLevel: number;
  innerHtml: string;
}

function parseParagraph(
  pEl: Element,
  rels: Map<string, string>,
  numFormats: Map<string, "bullet" | "ordered">
): ParagraphMeta {
  const pPr = firstChild(pEl, "pPr");
  let tag: ParagraphMeta["tag"] = "p";
  let align = "";
  let indentLevel = 0;
  let listType: ParagraphMeta["listType"] = null;
  let listLevel = 0;

  if (pPr) {
    const pStyle = firstChild(pPr, "pStyle");
    const styleVal = (pStyle ? wAttr(pStyle, "val") : "") || "";
    const lowStyle = styleVal.toLowerCase();
    if (lowStyle === "heading1" || lowStyle === "title") tag = "h1";
    else if (lowStyle === "heading2" || lowStyle === "subtitle") tag = "h2";
    else if (lowStyle === "heading3") tag = "h3";
    else if (lowStyle === "heading4") tag = "h4";

    const jc = firstChild(pPr, "jc");
    const jcVal = jc ? (wAttr(jc, "val") || "").toLowerCase() : "";
    if (jcVal === "center" || jcVal === "right" || jcVal === "left") align = jcVal;
    else if (jcVal === "both") align = "justify";

    const ind = firstChild(pPr, "ind");
    const leftTwips = ind ? Number(wAttr(ind, "left") || 0) : 0;
    if (!Number.isNaN(leftTwips) && leftTwips > 0) {
      indentLevel = Math.min(6, Math.max(0, Math.round(leftTwips / 720)));
    }

    const numPr = firstChild(pPr, "numPr");
    if (numPr) {
      const numIdEl = firstChild(numPr, "numId");
      const ilvlEl = firstChild(numPr, "ilvl");
      const numId = numIdEl ? wAttr(numIdEl, "val") || "" : "";
      const ilvl = ilvlEl ? Number(wAttr(ilvlEl, "val") || 0) : 0;
      if (numId && numId !== "0") {
        listType = numFormats.get(numId) || "bullet";
        listLevel = Number.isNaN(ilvl) ? 0 : Math.min(4, Math.max(0, ilvl));
      }
    }
  }

  return {
    tag,
    align,
    indentLevel,
    listType,
    listLevel,
    innerHtml: parseParagraphContent(pEl, rels),
  };
}

function buildStyledBlock(meta: ParagraphMeta, isInsideList = false): string {
  const attrs: string[] = [];
  const styleParts: string[] = [];
  if (meta.align) styleParts.push(`text-align:${meta.align}`);
  if (!isInsideList && meta.indentLevel > 0) {
    attrs.push(`data-indent="${meta.indentLevel}"`);
    styleParts.push(`margin-left:${meta.indentLevel * 24}px`);
  }
  if (styleParts.length > 0) attrs.push(`style="${styleParts.join(";")}"`);
  const attrStr = attrs.length > 0 ? ` ${attrs.join(" ")}` : "";
  const content = meta.innerHtml || "";
  if (isInsideList) {
    return `<p${attrStr}>${content}</p>`;
  }
  return `<${meta.tag}${attrStr}>${content}</${meta.tag}>`;
}

function parseTableHtml(
  tblEl: Element,
  rels: Map<string, string>,
  numFormats: Map<string, "bullet" | "ordered">
): string {
  const rows = directChildren(tblEl, "tr");
  if (rows.length === 0) return "";
  const rowHtmls = rows.map((trEl, rIdx) => {
    const trPr = firstChild(trEl, "trPr");
    const isHdrRow = Boolean(trPr && firstChild(trPr, "tblHeader")) || rIdx === 0;
    const cells = directChildren(trEl, "tc");
    const cellTag = isHdrRow ? "th" : "td";
    const cellsHtml = cells
      .map((tcEl) => {
        const paras = directChildren(tcEl, "p").map((pEl) =>
          buildStyledBlock(parseParagraph(pEl, rels, numFormats))
        );
        return `<${cellTag}>${paras.join("") || "<p></p>"}</${cellTag}>`;
      })
      .join("");
    return `<tr>${cellsHtml}</tr>`;
  });
  return `<table><tbody>${rowHtmls.join("")}</tbody></table>`;
}

function detectPageSettings(docXml: Document): DocxPageSettings {
  const sectPr = docXml.getElementsByTagNameNS("*", "sectPr")[0] || docXml.getElementsByTagName("w:sectPr")[0];
  let marginPreset: MarginPreset = "normal";
  let pageSize: PageSizePreset = "letter";

  if (sectPr) {
    const pgSz = firstChild(sectPr, "pgSz");
    const wVal = pgSz ? Number(wAttr(pgSz, "w") || 0) : 0;
    if (wVal > 11500 && wVal < 12050) pageSize = "a4";

    const pgMar = firstChild(sectPr, "pgMar");
    if (pgMar) {
      const leftMar = Number(wAttr(pgMar, "left") || 1440);
      if (leftMar <= 850) marginPreset = "narrow";
      else if (leftMar <= 1200) marginPreset = "moderate";
      else if (leftMar >= 1900) marginPreset = "wide";
    }
  }
  return { marginPreset, pageSize };
}

export async function docxContentToEditorModel(content: string): Promise<DocxImportResult> {
  const warnings: string[] = [];
  const defaultPageSettings: DocxPageSettings = { marginPreset: "normal", pageSize: "letter" };

  if (!content || !content.trim()) {
    return { html: "<p></p>", pageSettings: defaultPageSettings, warnings };
  }

  let bytes: Uint8Array;
  try {
    bytes = dataUriToUint8Array(content);
  } catch {
    return {
      html: `<p>${escapeHtml(content)}</p>`,
      pageSettings: defaultPageSettings,
      warnings: ["Loaded document fallback content."],
    };
  }
  if (bytes.length === 0) {
    return { html: "<p></p>", pageSettings: defaultPageSettings, warnings };
  }

  const zip = await JSZip.loadAsync(bytes);
  const docFile = zip.file("word/document.xml");
  if (!docFile) {
    throw new Error("Invalid .docx archive: missing word/document.xml");
  }

  const parser = new DOMParser();
  const docXml = parser.parseFromString(await docFile.async("string"), "application/xml");

  // Parse hyperlinks rels
  const rels = new Map<string, string>();
  const relsFile = zip.file("word/_rels/document.xml.rels");
  if (relsFile) {
    const relsXml = parser.parseFromString(await relsFile.async("string"), "application/xml");
    const relEls = relsXml.getElementsByTagName("Relationship");
    for (let i = 0; i < relEls.length; i++) {
      const rel = relEls[i]!;
      const id = rel.getAttribute("Id") || "";
      const target = rel.getAttribute("Target") || "";
      if (id && target) rels.set(id, target);
    }
  }

  // Parse numbering definitions (bullet vs decimal)
  const numFormats = new Map<string, "bullet" | "ordered">();
  const numberingFile = zip.file("word/numbering.xml");
  if (numberingFile) {
    const numXml = parser.parseFromString(await numberingFile.async("string"), "application/xml");
    const abstractMap = new Map<string, "bullet" | "ordered">();
    const absEls = numXml.getElementsByTagNameNS("*", "abstractNum");
    for (let i = 0; i < absEls.length; i++) {
      const abs = absEls[i]!;
      const absId = wAttr(abs, "abstractNumId") || "";
      const lvl = firstChild(abs, "lvl");
      const numFmt = lvl ? firstChild(lvl, "numFmt") : null;
      const fmtVal = (numFmt ? wAttr(numFmt, "val") : "") || "";
      abstractMap.set(absId, fmtVal === "bullet" ? "bullet" : "ordered");
    }
    const numEls = numXml.getElementsByTagNameNS("*", "num");
    for (let i = 0; i < numEls.length; i++) {
      const num = numEls[i]!;
      const numId = wAttr(num, "numId") || "";
      const absRef = firstChild(num, "abstractNumId");
      const absId = absRef ? wAttr(absRef, "val") || "" : "";
      if (numId) numFormats.set(numId, abstractMap.get(absId) || "bullet");
    }
  }

  if (
    docXml.getElementsByTagNameNS("*", "drawing").length > 0 ||
    docXml.getElementsByTagNameNS("*", "pict").length > 0
  ) {
    warnings.push("Embedded drawings/images in this .docx are preserved as unsupported visual elements and omitted in text preview.");
  }

  const body = docXml.getElementsByTagNameNS("*", "body")[0];
  if (!body) {
    return { html: "<p></p>", pageSettings: defaultPageSettings, warnings };
  }

  const blocks: string[] = [];
  let openList: "bullet" | "ordered" | null = null;
  const closeOpenList = () => {
    if (openList === "bullet") blocks.push("</ul>");
    else if (openList === "ordered") blocks.push("</ol>");
    openList = null;
  };

  for (let i = 0; i < body.children.length; i++) {
    const child = body.children[i]!;
    if (child.localName === "p") {
      const meta = parseParagraph(child, rels, numFormats);
      if (meta.listType) {
        if (openList && openList !== meta.listType) closeOpenList();
        if (!openList) {
          openList = meta.listType;
          blocks.push(openList === "bullet" ? "<ul>" : "<ol>");
        }
        blocks.push(`<li>${buildStyledBlock(meta, true)}</li>`);
      } else {
        closeOpenList();
        blocks.push(buildStyledBlock(meta, false));
      }
    } else if (child.localName === "tbl") {
      closeOpenList();
      blocks.push(parseTableHtml(child, rels, numFormats));
    }
  }
  closeOpenList();

  return {
    html: blocks.join("") || "<p></p>",
    pageSettings: detectPageSettings(docXml),
    warnings,
  };
}

// ---------- HTML -> Genuine Microsoft Word (.docx) Export ----------

interface RunContext {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  highlightColor?: string;
  font?: string;
  halfPoints?: number;
  linkHref?: string;
}

function cssColorToHex(color: string | null | undefined): string | undefined {
  if (!color) return undefined;
  const c = color.trim();
  const hex6 = /^#([0-9A-Fa-f]{6})$/.exec(c);
  if (hex6) return hex6[1]!.toUpperCase();
  const hex3 = /^#([0-9A-Fa-f]{3})$/.exec(c);
  if (hex3) {
    const [r, g, b] = hex3[1]!.split("");
    return `${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(c);
  if (rgb) {
    return [rgb[1], rgb[2], rgb[3]]
      .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  }
  return undefined;
}

function cssSizeToHalfPoints(size: string | null | undefined): number | undefined {
  if (!size) return undefined;
  const m = /^([0-9.]+)\s*(pt|px)$/i.exec(size.trim());
  if (!m) return undefined;
  const val = Number(m[1]);
  if (Number.isNaN(val) || val <= 0) return undefined;
  const pt = m[2]!.toLowerCase() === "px" ? val * 0.75 : val;
  return Math.max(12, Math.min(144, Math.round(pt * 2)));
}

const CSS_TO_WORD_HIGHLIGHT: Record<string, "yellow" | "green" | "cyan" | "magenta" | "blue" | "red"> = {
  FEF08A: "yellow",
  FDE047: "yellow",
  BBF7D0: "green",
  BAE6FD: "cyan",
  FBCFE8: "magenta",
  BFDBFE: "blue",
  FECACA: "red",
};

function collectParagraphChildren(
  node: Node,
  ctx: RunContext,
  out: Array<TextRun | ExternalHyperlink>
): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent || "";
    if (!text) return;
    const hlHex = cssColorToHex(ctx.highlightColor);
    const wordHl = hlHex ? CSS_TO_WORD_HIGHLIGHT[hlHex] : undefined;
    const run = new TextRun({
      text,
      bold: ctx.bold,
      italics: ctx.italic,
      underline: ctx.underline ? { type: UnderlineType.SINGLE } : undefined,
      strike: ctx.strike,
      color: ctx.color,
      font: ctx.font,
      size: ctx.halfPoints,
      highlight: wordHl,
      shading: !wordHl && hlHex ? { type: ShadingType.CLEAR, color: "auto", fill: hlHex } : undefined,
    });
    if (ctx.linkHref) {
      out.push(
        new ExternalHyperlink({
          link: ctx.linkHref,
          children: [run],
        })
      );
    } else {
      out.push(run);
    }
    return;
  }

  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag === "br") {
    out.push(new TextRun({ break: 1 }));
    return;
  }

  const next: RunContext = { ...ctx };
  if (tag === "strong" || tag === "b") next.bold = true;
  if (tag === "em" || tag === "i") next.italic = true;
  if (tag === "u") next.underline = true;
  if (tag === "s" || tag === "del") next.strike = true;
  if (tag === "mark") {
    next.highlightColor = el.getAttribute("data-color") || el.style.backgroundColor || "#fef08a";
  }
  if (tag === "a") {
    const href = sanitizeUrl(el.getAttribute("href") || "");
    if (href) {
      next.linkHref = href;
      next.underline = true;
      if (!next.color) next.color = "4F46E5";
    }
  }
  if (el.style.color) {
    const hex = cssColorToHex(el.style.color);
    if (hex) next.color = hex;
  }
  if (el.style.backgroundColor && tag !== "mark") {
    next.highlightColor = el.style.backgroundColor;
  }
  if (el.style.fontFamily) {
    next.font = el.style.fontFamily.replace(/['"]/g, "").split(",")[0]?.trim() || next.font;
  }
  if (el.style.fontSize) {
    const hp = cssSizeToHalfPoints(el.style.fontSize);
    if (hp) next.halfPoints = hp;
  }

  el.childNodes.forEach((child) => collectParagraphChildren(child, next, out));
}

function alignmentFromEl(el: HTMLElement): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  const align = (el.style.textAlign || "").toLowerCase();
  if (align === "center") return AlignmentType.CENTER;
  if (align === "right") return AlignmentType.RIGHT;
  if (align === "justify") return AlignmentType.JUSTIFIED;
  if (align === "left") return AlignmentType.LEFT;
  return undefined;
}

function indentLevelFromEl(el: HTMLElement): number {
  const dataAttr = Number(el.getAttribute("data-indent") || 0);
  if (!Number.isNaN(dataAttr) && dataAttr > 0) return dataAttr;
  const ml = el.style.marginLeft;
  if (ml) {
    const px = parseFloat(ml);
    if (!Number.isNaN(px) && px > 0) return Math.round(px / 24);
  }
  return 0;
}

function htmlParagraphToDocx(
  el: HTMLElement,
  opts?: { bulletLevel?: number; numberingRef?: string; numberingLevel?: number }
): Paragraph {
  const tag = el.tagName.toLowerCase();
  const children: Array<TextRun | ExternalHyperlink> = [];
  collectParagraphChildren(el, {}, children);
  if (children.length === 0) children.push(new TextRun(""));

  const heading =
    tag === "h1"
      ? HeadingLevel.HEADING_1
      : tag === "h2"
      ? HeadingLevel.HEADING_2
      : tag === "h3"
      ? HeadingLevel.HEADING_3
      : tag === "h4"
      ? HeadingLevel.HEADING_4
      : undefined;

  const indentLevel = indentLevelFromEl(el);

  return new Paragraph({
    heading,
    alignment: alignmentFromEl(el),
    indent: !opts && indentLevel > 0 ? { left: indentLevel * 720 } : undefined,
    bullet: opts?.bulletLevel !== undefined ? { level: opts.bulletLevel } : undefined,
    numbering:
      opts?.numberingRef !== undefined
        ? { reference: opts.numberingRef, level: opts.numberingLevel ?? 0 }
        : undefined,
    spacing: { after: 140 },
    children,
  });
}

function listElToDocxParagraphs(
  listEl: HTMLElement,
  level = 0
): Paragraph[] {
  const out: Paragraph[] = [];
  const isOrdered = listEl.tagName.toLowerCase() === "ol";
  for (let i = 0; i < listEl.children.length; i++) {
    const li = listEl.children[i] as HTMLElement;
    if (li.tagName.toLowerCase() !== "li") continue;
    const inlineParas: HTMLElement[] = [];
    const nestedLists: HTMLElement[] = [];
    for (let j = 0; j < li.children.length; j++) {
      const ch = li.children[j] as HTMLElement;
      const t = ch.tagName.toLowerCase();
      if (t === "ul" || t === "ol") nestedLists.push(ch);
      else if (t === "p" || t.startsWith("h")) inlineParas.push(ch);
    }
    const clampedLevel = Math.min(4, level);
    if (inlineParas.length > 0) {
      inlineParas.forEach((p, idx) => {
        out.push(
          htmlParagraphToDocx(
            p,
            idx === 0
              ? isOrdered
                ? { numberingRef: "codz-ordered", numberingLevel: clampedLevel }
                : { bulletLevel: clampedLevel }
              : undefined
          )
        );
      });
    } else {
      out.push(
        htmlParagraphToDocx(
          li,
          isOrdered
            ? { numberingRef: "codz-ordered", numberingLevel: clampedLevel }
            : { bulletLevel: clampedLevel }
        )
      );
    }
    nestedLists.forEach((nl) => out.push(...listElToDocxParagraphs(nl, level + 1)));
  }
  return out;
}

function tableElToDocx(tblEl: HTMLElement): Table {
  const rows: TableRow[] = [];
  const trEls = Array.from(tblEl.querySelectorAll("tr")).filter((tr) => tr.closest("table") === tblEl);
  trEls.forEach((tr) => {
    const cellEls = Array.from(tr.children).filter(
      (c) => c.tagName.toLowerCase() === "td" || c.tagName.toLowerCase() === "th"
    ) as HTMLElement[];
    const cells = cellEls.map((cellEl) => {
      const isHeader = cellEl.tagName.toLowerCase() === "th";
      const cellParas: Paragraph[] = [];
      for (let i = 0; i < cellEl.children.length; i++) {
        const ch = cellEl.children[i] as HTMLElement;
        const tag = ch.tagName.toLowerCase();
        if (tag === "ul" || tag === "ol") cellParas.push(...listElToDocxParagraphs(ch, 0));
        else cellParas.push(htmlParagraphToDocx(ch));
      }
      if (cellParas.length === 0) cellParas.push(htmlParagraphToDocx(cellEl));
      return new TableCell({
        shading: isHeader ? { type: ShadingType.CLEAR, color: "auto", fill: "EEF2FF" } : undefined,
        margins: { top: 100, bottom: 100, left: 140, right: 140 },
        borders: {
          top: { style: BorderStyle.SINGLE, size: 6, color: "CBD5E1" },
          bottom: { style: BorderStyle.SINGLE, size: 6, color: "CBD5E1" },
          left: { style: BorderStyle.SINGLE, size: 6, color: "CBD5E1" },
          right: { style: BorderStyle.SINGLE, size: 6, color: "CBD5E1" },
        },
        children: cellParas,
      });
    });
    if (cells.length > 0) {
      rows.push(new TableRow({ tableHeader: cellEls.some((c) => c.tagName.toLowerCase() === "th"), children: cells }));
    }
  });

  if (rows.length === 0) {
    rows.push(new TableRow({ children: [new TableCell({ children: [new Paragraph("")] })] }));
  }

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows,
  });
}

export async function editorHtmlToDocxBytes(
  html: string,
  pageSettings: DocxPageSettings,
  title?: string
): Promise<Uint8Array> {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(`<div>${html || "<p></p>"}</div>`, "text/html");
  const root = parsed.body.firstElementChild as HTMLElement | null;

  const children: Array<Paragraph | Table> = [];
  if (root) {
    for (let i = 0; i < root.children.length; i++) {
      const el = root.children[i] as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (tag === "ul" || tag === "ol") {
        children.push(...listElToDocxParagraphs(el, 0));
      } else if (tag === "table") {
        children.push(tableElToDocx(el));
      } else {
        children.push(htmlParagraphToDocx(el));
      }
    }
  }
  if (children.length === 0) {
    children.push(new Paragraph(""));
  }

  const m = MARGIN_PRESETS[pageSettings.marginPreset] || MARGIN_PRESETS.normal;
  const pageSizeDims =
    pageSettings.pageSize === "a4"
      ? { width: convertInchesToTwip(8.27), height: convertInchesToTwip(11.69) }
      : { width: convertInchesToTwip(8.5), height: convertInchesToTwip(11) };

  const doc = new DocxDocument({
    title: title || "Codz Document",
    creator: "Codz Studio",
    numbering: {
      config: [
        {
          reference: "codz-ordered",
          levels: [
            { level: 0, format: "decimal", text: "%1.", alignment: AlignmentType.START },
            { level: 1, format: "lowerLetter", text: "%2.", alignment: AlignmentType.START },
            { level: 2, format: "lowerRoman", text: "%3.", alignment: AlignmentType.START },
          ],
        },
      ],
    },
    styles: {
      default: {
        document: {
          run: {
            font: "Calibri",
            size: 22,
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: pageSizeDims,
            margin: {
              top: convertInchesToTwip(m.topIn),
              bottom: convertInchesToTwip(m.bottomIn),
              left: convertInchesToTwip(m.leftIn),
              right: convertInchesToTwip(m.rightIn),
            },
          },
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  return new Uint8Array(await blob.arrayBuffer());
}

export async function editorHtmlToDocxDataUri(
  html: string,
  pageSettings: DocxPageSettings,
  title?: string
): Promise<string> {
  const bytes = await editorHtmlToDocxBytes(html, pageSettings, title);
  return uint8ArrayToDocxDataUri(bytes);
}
