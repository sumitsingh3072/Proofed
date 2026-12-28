"""Parsers: turn a file into an ordered list of blocks (heading, paragraph, table, slide),
each tagged with its page. Chunking works on these blocks, not on raw text."""

from __future__ import annotations

import io
import re
import statistics
from dataclasses import dataclass

from .. import limits

CHARS_PER_PAGE = 3000  # page estimate for formats without pages (DOCX, HTML)
CLAUSE = re.compile(r"^(?:section\s+|§\s*|article\s+)?(\d{1,2}(?:\.\d{1,2}){0,3})[.)]?\s+(\S.*)$", re.I)


class ParseError(Exception):
    """A reason the user can act on; shown as 'Failed · <reason>'."""


@dataclass
class Block:
    page: int
    kind: str  # heading | para | table | slide
    text: str
    level: int = 0  # heading depth, 1 = top
    number: str = ""  # clause number such as "12.2", when the text starts with one


def clause_number(text: str) -> tuple[str, str] | None:
    m = CLAUSE.match(text.strip())
    if not m:
        return None
    num, rest = m.group(1), m.group(2)
    # "2025 revenue" or "30 days" are not clause numbers.
    if "." not in num and int(num) > 50:
        return None
    if re.match(r"^(days?|months?|years?|%|percent|hours?|business)\b", rest, re.I):
        return None
    return num, rest


def _para_or_clause(page: int, text: str) -> Block:
    found = clause_number(text)
    if found:
        num, _ = found
        return Block(page, "para", text, number=num)
    return Block(page, "para", text)


def parse_pdf(data: bytes) -> tuple[list[Block], int]:
    import pymupdf as fitz

    try:
        doc = fitz.open(stream=data, filetype="pdf")
    except Exception as e:
        raise ParseError("not a readable PDF") from e
    if doc.needs_pass:
        raise ParseError("password protected")
    pages = doc.page_count
    if pages > limits.FILE_PAGES:
        raise ParseError(f"over the {limits.FILE_PAGES}-page limit ({pages} pages)")

    raw: list[tuple[int, str, float, bool]] = []  # page, text, font size, bold
    table_blocks: list[Block] = []
    total_chars = 0
    for pno in range(pages):
        page = doc[pno]
        table_rects = []
        try:
            # use_layout=False: the default runs an AI model on every page, about 2 s each on Lambda.
            for t in page.find_tables(use_layout=False).tables:
                rows = t.extract()
                if len(rows) >= 2 and len(rows[0]) >= 2:
                    text = "\n".join(" | ".join((c or "").strip() for c in r) for r in rows)
                    table_blocks.append(Block(pno + 1, "table", text))
                    table_rects.append(fitz.Rect(t.bbox))
        except Exception:
            pass
        d = page.get_text("dict")
        for b in d.get("blocks", []):
            if b.get("type") != 0:
                continue
            if any(fitz.Rect(b["bbox"]).intersects(r) for r in table_rects):
                continue
            lines = []
            sizes = []
            bold = True
            for line in b.get("lines", []):
                spans = line.get("spans", [])
                txt = "".join(s["text"] for s in spans).strip()
                if txt:
                    lines.append(txt)
                    sizes.extend(s["size"] for s in spans if s["text"].strip())
                    bold = bold and all(("Bold" in s.get("font", "")) or (s.get("flags", 0) & 16) for s in spans if s["text"].strip())
            text = " ".join(lines).strip()
            if text:
                total_chars += len(text)
                raw.append((pno + 1, text, max(sizes) if sizes else 0, bold))
    if pages and total_chars < 40 * pages:
        raise ParseError("no text layer (scanned PDF); run OCR and upload again")

    body_size = statistics.median([r[2] for r in raw]) if raw else 10
    blocks: list[Block] = []
    for page, text, size, bold in raw:
        short = len(text) < 90 and not text.endswith((".", ";", ","))
        if short and (size >= body_size + 1.5 or bold):
            found = clause_number(text)
            level = 1 if size >= body_size + 4 else 2
            if found:
                level = found[0].count(".") + 1
            blocks.append(Block(page, "heading", text, level=level, number=found[0] if found else ""))
        else:
            blocks.append(_para_or_clause(page, text))
    # Put tables in reading order by page.
    for t in table_blocks:
        idx = max((i for i, b in enumerate(blocks) if b.page <= t.page), default=-1)
        blocks.insert(idx + 1, t)
    return blocks, pages


def _estimate_pages(blocks: list[Block]) -> int:
    chars = 0
    for b in blocks:
        b.page = 1 + chars // CHARS_PER_PAGE
        chars += len(b.text)
    return max(1, 1 + chars // CHARS_PER_PAGE) if blocks else 1


def parse_docx(data: bytes) -> tuple[list[Block], int]:
    import docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    try:
        d = docx.Document(io.BytesIO(data))
    except Exception as e:
        raise ParseError("not a readable DOCX") from e
    blocks: list[Block] = []
    for el in d.element.body.iterchildren():
        tag = el.tag.split("}")[-1]
        if tag == "p":
            p = Paragraph(el, d)
            text = p.text.strip()
            if not text:
                continue
            style = (p.style.name if p.style is not None else "") or ""
            m = re.match(r"Heading (\d)", style)
            if m or style == "Title":
                level = int(m.group(1)) if m else 1
                found = clause_number(text)
                blocks.append(Block(0, "heading", text, level=level, number=found[0] if found else ""))
            else:
                blocks.append(_para_or_clause(0, text))
        elif tag == "tbl":
            t = Table(el, d)
            rows = [" | ".join(c.text.strip() for c in r.cells) for r in t.rows]
            if rows:
                blocks.append(Block(0, "table", "\n".join(rows)))
    if not blocks:
        raise ParseError("no text found")
    pages = _estimate_pages(blocks)
    if pages > limits.FILE_PAGES:
        raise ParseError(f"over the {limits.FILE_PAGES}-page limit")
    return blocks, pages


def parse_pptx(data: bytes) -> tuple[list[Block], int]:
    from pptx import Presentation

    try:
        prs = Presentation(io.BytesIO(data))
    except Exception as e:
        raise ParseError("not a readable PPTX") from e
    blocks: list[Block] = []
    for i, slide in enumerate(prs.slides, start=1):
        title = ""
        if slide.shapes.title is not None and slide.shapes.title.has_text_frame:
            title = slide.shapes.title.text_frame.text.strip()
        parts = []
        for shape in slide.shapes:
            if shape == slide.shapes.title:
                continue
            if getattr(shape, "has_text_frame", False) and shape.has_text_frame:
                t = shape.text_frame.text.strip()
                if t:
                    parts.append(t)
            elif getattr(shape, "has_table", False) and shape.has_table:
                rows = [" | ".join(c.text.strip() for c in r.cells) for r in shape.table.rows]
                parts.append("\n".join(rows))
        if slide.has_notes_slide:
            notes = slide.notes_slide.notes_text_frame.text.strip()
            if notes:
                parts.append(f"Notes: {notes}")
        text = "\n".join(parts).strip()
        if title or text:
            blocks.append(Block(i, "slide", text or title, level=1, number=title or f"Slide {i}"))
    if not blocks:
        raise ParseError("no text found")
    pages = len(prs.slides)
    if pages > limits.FILE_PAGES:
        raise ParseError(f"over the {limits.FILE_PAGES}-slide limit")
    return blocks, pages


def parse_html(data: bytes) -> tuple[list[Block], int]:
    from selectolax.lexbor import LexborHTMLParser as HTMLParser

    tree = HTMLParser(data.decode("utf-8", errors="replace"))
    for bad in tree.css("script, style, nav, footer, noscript"):
        bad.decompose()
    root = tree.body or tree.root
    if root is None:
        raise ParseError("no text found")
    blocks: list[Block] = []
    for node in root.css("h1, h2, h3, h4, h5, h6, p, li, table, pre, blockquote"):
        tag = node.tag
        if tag in ("p", "li") and node.parent is not None and any(
            a.tag == "table" for a in _ancestors(node)
        ):
            continue
        if tag == "table":
            rows = []
            for tr in node.css("tr"):
                cells = [c.text(strip=True) for c in tr.css("th, td")]
                if cells:
                    rows.append(" | ".join(cells))
            if rows:
                blocks.append(Block(0, "table", "\n".join(rows)))
            continue
        text = re.sub(r"\s+", " ", node.text(separator=" ", strip=True)).strip()
        if not text:
            continue
        if tag[0] == "h":
            found = clause_number(text)
            blocks.append(Block(0, "heading", text, level=int(tag[1]), number=found[0] if found else ""))
        else:
            blocks.append(_para_or_clause(0, text))
    if not blocks:
        raise ParseError("no text found")
    return blocks, _estimate_pages(blocks)


def _ancestors(node):
    p = node.parent
    while p is not None:
        yield p
        p = p.parent


def parse(file_type: str, data: bytes) -> tuple[list[Block], int]:
    return {"PDF": parse_pdf, "DOCX": parse_docx, "PPTX": parse_pptx, "HTML": parse_html}[file_type](data)
