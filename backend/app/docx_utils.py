"""Shared helpers for Microsoft Word (.docx) binary validation, blank creation, and safe preview."""

from __future__ import annotations

import base64
import binascii
import io
import zipfile
from typing import Union

from docx import Document
from fastapi import HTTPException, status

DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
DOCX_DATA_URI_PREFIX = f"data:{DOCX_MIME};base64,"
UNSUPPORTED_LEGACY_DOC_EXTS = (".doc", ".docm", ".dot", ".dotx", ".dotm")


def is_docx_path(path: str | None) -> bool:
    return (path or "").strip().lower().endswith(".docx")


def reject_unsupported_office_doc(path: str | None) -> None:
    lower = (path or "").strip().lower()
    if any(lower.endswith(ext) for ext in UNSUPPORTED_LEGACY_DOC_EXTS):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only modern .docx Word documents are supported (.doc, .docm, and template formats are not supported).",
        )


def create_blank_docx_bytes(title: str = "") -> bytes:
    """Create a valid minimal Word (.docx) binary package."""
    doc = Document()
    if title.strip():
        doc.add_heading(title.strip(), level=1)
    else:
        doc.add_paragraph("")
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def encode_docx_data_uri(raw_bytes: bytes) -> str:
    return f"{DOCX_DATA_URI_PREFIX}{base64.b64encode(raw_bytes).decode('ascii')}"


def decode_docx_bytes(payload: Union[str, bytes]) -> bytes:
    """Decode raw bytes or a base64/data-URI payload into raw .docx bytes."""
    if isinstance(payload, bytes):
        return payload
    text = (payload or "").strip()
    if not text:
        return b""
    if text.startswith("data:"):
        comma_idx = text.find(",")
        if comma_idx == -1:
            raise HTTPException(status_code=400, detail="Malformed Word document payload.")
        b64_part = text[comma_idx + 1 :]
    elif text.startswith("base64:"):
        b64_part = text[7:]
    else:
        b64_part = text
    try:
        return base64.b64decode(b64_part, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 Word document payload.") from exc


def validate_docx_bytes(raw_bytes: bytes, *, max_bytes: int) -> bytes:
    """Verify size limits, ZIP container integrity, anti-zip-bomb bounds, and python-docx readability."""
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Word document file is empty.")
    if len(raw_bytes) > max_bytes:
        mb = max(1, max_bytes // (1024 * 1024))
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Word document exceeds the {mb} MB size limit.",
        )

    bio = io.BytesIO(raw_bytes)
    if not zipfile.is_zipfile(bio):
        raise HTTPException(
            status_code=400,
            detail="Invalid .docx file: expected an OpenXML Word archive.",
        )

    try:
        bio.seek(0)
        with zipfile.ZipFile(bio, "r") as zf:
            names = set(zf.namelist())
            if "[Content_Types].xml" not in names or "word/document.xml" not in names:
                raise HTTPException(
                    status_code=400,
                    detail="Invalid .docx archive: missing Word document structure.",
                )
            total_uncompressed = sum(info.file_size for info in zf.infolist())
            if total_uncompressed > max_bytes * 6:
                raise HTTPException(
                    status_code=400,
                    detail="Word document uncompressed XML size exceeds safe limits.",
                )
        bio.seek(0)
        Document(bio)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail="Could not parse Word document (.docx). The file may be corrupted or unsupported.",
        ) from exc

    return raw_bytes


def decode_and_validate_docx_bytes(payload: Union[str, bytes], *, max_bytes: int) -> bytes:
    """Turn an empty creation payload or encoded/raw .docx bytes into validated .docx bytes."""
    if isinstance(payload, str) and not payload.strip():
        return create_blank_docx_bytes()
    raw = decode_docx_bytes(payload)
    if not raw:
        return create_blank_docx_bytes()
    return validate_docx_bytes(raw, max_bytes=max_bytes)


def extract_docx_preview_text(raw_bytes: bytes, *, max_chars: int = 20000) -> str:
    """Extract clean read-only text preview of paragraphs and tables for admin support views."""
    size_kb = max(1, round(len(raw_bytes) / 1024))
    header = f"[Microsoft Word Document (.docx) — {size_kb} KB ({len(raw_bytes)} bytes)]\n"
    try:
        doc = Document(io.BytesIO(raw_bytes))
        lines: list[str] = []
        for p in doc.paragraphs:
            txt = (p.text or "").strip()
            if txt:
                style_name = (p.style.name if p.style else "") or ""
                if style_name.startswith("Heading"):
                    lines.append(f"## {txt}")
                else:
                    lines.append(txt)
        for t_idx, table in enumerate(doc.tables, start=1):
            lines.append(f"\n[Table {t_idx}]")
            for row in table.rows:
                cells = [c.text.replace("\n", " ").strip() for c in row.cells]
                lines.append(" | ".join(cells))
        body = "\n".join(lines).strip() or "(Empty Word document)"
        combined = f"{header}\n{body}"
        return combined[:max_chars]
    except Exception:
        return f"{header}\n(Binary Word document content cannot be previewed as text)"


def _inline_runs_to_blocknote(paragraph) -> list[dict]:
    items: list[dict] = []
    for run in paragraph.runs:
        text = run.text or ""
        if not text:
            continue
        styles: dict[str, bool] = {}
        if run.bold:
            styles["bold"] = True
        if run.italic:
            styles["italic"] = True
        if run.underline:
            styles["underline"] = True
        if run.font and run.font.strike:
            styles["strike"] = True
        entry: dict = {"type": "text", "text": text, "styles": styles}
        items.append(entry)
    if not items and (paragraph.text or "").strip():
        items.append({"type": "text", "text": paragraph.text, "styles": {}})
    return items


def docx_bytes_to_blocknote_blocks(raw_bytes: bytes) -> list[dict]:
    """Convert legacy .docx bytes into BlockNote JSON blocks non-destructively."""
    from docx.oxml.table import CT_Tbl
    from docx.oxml.text.paragraph import CT_P
    from docx.table import Table as DocxTable
    from docx.text.paragraph import Paragraph as DocxParagraph

    doc = Document(io.BytesIO(raw_bytes))
    blocks: list[dict] = []
    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            p = DocxParagraph(child, doc)
            text = (p.text or "").strip()
            style_name = (p.style.name if p.style else "") or ""
            inlines = _inline_runs_to_blocknote(p)
            if not text and not inlines:
                continue
            if style_name.startswith("Heading"):
                level = 1
                for digit in ("1", "2", "3"):
                    if digit in style_name:
                        level = int(digit)
                        break
                blocks.append({
                    "type": "heading",
                    "props": {"level": level},
                    "content": inlines,
                    "children": [],
                })
            elif "List Bullet" in style_name:
                blocks.append({
                    "type": "bulletListItem",
                    "content": inlines,
                    "children": [],
                })
            elif "List Number" in style_name:
                blocks.append({
                    "type": "numberedListItem",
                    "content": inlines,
                    "children": [],
                })
            else:
                blocks.append({
                    "type": "paragraph",
                    "content": inlines,
                    "children": [],
                })
        elif isinstance(child, CT_Tbl):
            tbl = DocxTable(child, doc)
            rows_payload = []
            for row in tbl.rows:
                cells = [
                    [{"type": "text", "text": c.text.strip(), "styles": {}}] if c.text.strip() else []
                    for c in row.cells
                ]
                rows_payload.append({"cells": cells})
            if rows_payload:
                blocks.append({
                    "type": "table",
                    "content": {
                        "type": "tableContent",
                        "rows": rows_payload,
                    },
                    "children": [],
                })
    if not blocks:
        blocks.append({"type": "paragraph", "content": [], "children": []})
    return blocks


def _append_blocknote_inlines(paragraph, content) -> None:
    if isinstance(content, str):
        if content:
            paragraph.add_run(content)
        return
    if not isinstance(content, list):
        return
    for item in content:
        if not isinstance(item, dict):
            continue
        item_type = item.get("type")
        if item_type == "link":
            link_text_items = item.get("content") or []
            _append_blocknote_inlines(paragraph, link_text_items)
            href = (item.get("href") or "").strip()
            if href:
                r = paragraph.add_run(f" ({href})")
                r.italic = True
            continue
        text = str(item.get("text") or "")
        if not text:
            continue
        styles = item.get("styles") if isinstance(item.get("styles"), dict) else {}
        run = paragraph.add_run(text)
        if styles.get("bold"):
            run.bold = True
        if styles.get("italic"):
            run.italic = True
        if styles.get("underline"):
            run.underline = True
        if styles.get("strike"):
            run.font.strike = True
        if styles.get("code"):
            run.font.name = "Consolas"


def _flatten_inline_plain_text(content) -> str:
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ""
    parts: list[str] = []
    for item in content:
        if isinstance(item, dict):
            if item.get("type") == "link":
                parts.append(_flatten_inline_plain_text(item.get("content")))
            else:
                parts.append(str(item.get("text") or ""))
    return "".join(parts)


def blocknote_blocks_to_docx_bytes(title: str, blocks: list[dict]) -> tuple[bytes, list[str]]:
    """Convert BlockNote Structured JSON blocks into a genuine .docx document non-destructively.

    Returns ``(docx_bytes, warnings)`` so callers can inform users if any unsupported
    media or custom blocks could not be migrated verbatim.
    """
    from docx.shared import Pt, RGBColor
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    def _shade_paragraph(paragraph, hex_fill: str) -> None:
        pPr = paragraph._p.get_or_add_pPr()
        shd = OxmlElement("w:shd")
        shd.set(qn("w:val"), "clear")
        shd.set(qn("w:color"), "auto")
        shd.set(qn("w:fill"), hex_fill)
        pPr.append(shd)

    def _walk_blocks(doc, block_list: list[dict], warnings: list[str], depth: int = 0) -> None:
        for block in block_list or []:
            if not isinstance(block, dict):
                continue
            btype = str(block.get("type") or "paragraph")
            props = block.get("props") if isinstance(block.get("props"), dict) else {}
            content = block.get("content")
            children = block.get("children") if isinstance(block.get("children"), list) else []

            if btype == "heading":
                raw_lvl = props.get("level", 1)
                try:
                    level = max(1, min(3, int(raw_lvl)))
                except (TypeError, ValueError):
                    level = 1
                h = doc.add_heading("", level=level)
                _append_blocknote_inlines(h, content)
            elif btype == "paragraph":
                p = doc.add_paragraph()
                _append_blocknote_inlines(p, content)
            elif btype == "bulletListItem":
                p = doc.add_paragraph(style="List Bullet")
                _append_blocknote_inlines(p, content)
            elif btype == "numberedListItem":
                p = doc.add_paragraph(style="List Number")
                _append_blocknote_inlines(p, content)
            elif btype == "checkListItem":
                checked = bool(props.get("checked"))
                p = doc.add_paragraph()
                p.add_run("[x] " if checked else "[ ] ").bold = True
                _append_blocknote_inlines(p, content)
            elif btype == "quote":
                p = doc.add_paragraph()
                p.paragraph_format.left_indent = Pt(20)
                _shade_paragraph(p, "F1F5F9")
                _append_blocknote_inlines(p, content)
                for r in p.runs:
                    r.italic = True
            elif btype == "divider":
                p = doc.add_paragraph()
                pPr = p._p.get_or_add_pPr()
                pBdr = OxmlElement("w:pBdr")
                bottom = OxmlElement("w:bottom")
                bottom.set(qn("w:val"), "single")
                bottom.set(qn("w:sz"), "6")
                bottom.set(qn("w:space"), "1")
                bottom.set(qn("w:color"), "CBD5E1")
                pBdr.append(bottom)
                pPr.append(pBdr)
            elif btype == "codeBlock":
                lang = str(props.get("language") or "").strip()
                if lang:
                    lp = doc.add_paragraph()
                    lr = lp.add_run(f"Code ({lang}):")
                    lr.bold = True
                    lr.font.size = Pt(9)
                    lr.font.color.rgb = RGBColor(0x47, 0x55, 0x69)
                cp = doc.add_paragraph()
                _shade_paragraph(cp, "F1F5F9")
                code_text = _flatten_inline_plain_text(content)
                cr = cp.add_run(code_text)
                cr.font.name = "Consolas"
                cr.font.size = Pt(9.5)
            elif btype == "table":
                rows_data = content.get("rows") if isinstance(content, dict) else []
                if isinstance(rows_data, list) and rows_data:
                    col_count = max(
                        (len(r.get("cells") or []) for r in rows_data if isinstance(r, dict)),
                        default=0,
                    )
                    if col_count > 0:
                        tbl = doc.add_table(rows=len(rows_data), cols=col_count)
                        tbl.style = "Table Grid"
                        for r_idx, row_obj in enumerate(rows_data):
                            cells = (row_obj.get("cells") or []) if isinstance(row_obj, dict) else []
                            for c_idx in range(col_count):
                                cell_val = cells[c_idx] if c_idx < len(cells) else []
                                cell_para = tbl.cell(r_idx, c_idx).paragraphs[0]
                                if isinstance(cell_val, list):
                                    _append_blocknote_inlines(cell_para, cell_val)
                                elif isinstance(cell_val, dict):
                                    _append_blocknote_inlines(cell_para, cell_val.get("content"))
                                elif cell_val:
                                    cell_para.add_run(str(cell_val))
            else:
                warnings.append(f"Block type '{btype}' could not be converted verbatim; check original JSON backup.")
                fallback_txt = _flatten_inline_plain_text(content)
                if fallback_txt:
                    p = doc.add_paragraph()
                    p.add_run(fallback_txt)

            if children:
                _walk_blocks(doc, children, warnings, depth + 1)

    doc = Document()
    warnings: list[str] = []
    if title and title.strip():
        doc.add_heading(title.strip(), level=0)
    _walk_blocks(doc, blocks, warnings)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue(), warnings
