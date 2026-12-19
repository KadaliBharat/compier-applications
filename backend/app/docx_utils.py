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
