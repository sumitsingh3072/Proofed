"""Structure-aware chunking.

- A heading or a numbered clause (12, 12.2) starts a new chunk, so a citation can
  point at "section 12.2" rather than an arbitrary window.
- Tables stay whole; each slide is one chunk.
- Long runs of paragraphs split at the preset's token target, with a small overlap.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from .parse import Block

# Section size targets per collection preset (tokens) and overlap (tokens).
PRESETS: dict[str, tuple[int, int]] = {
    "contracts": (300, 40),
    "research": (450, 60),
    "policies": (350, 40),
    "slides": (400, 0),
    "course": (450, 60),
    "mix": (400, 50),
}


def count_tokens(text: str) -> int:
    return max(1, round(len(re.findall(r"\S+", text)) * 1.3))


@dataclass
class Chunk:
    ord: int
    page: int
    section_path: str
    heading: str | None
    text: str
    tokens: int
    where: str  # citation label: "section 12.2", "slide 4", "table, p. 3"
    meta: dict = field(default_factory=dict)


@dataclass
class OutlineItem:
    title: str
    page: int
    sections: int
    depth: int


def _where(number: str, kind: str, page: int, path: list[str]) -> str:
    if kind == "slide":
        return f"slide {page}"
    if number:
        return f"section {number}"
    if kind == "table":
        return f"table on p. {page}"
    return path[-1] if path else f"page {page}"


def chunk_blocks(blocks: list[Block], preset: str = "mix", target: int | None = None,
                 overlap: int | None = None) -> tuple[list[Chunk], list[OutlineItem]]:
    tgt, ovl = PRESETS.get(preset, PRESETS["mix"])
    target = target or tgt
    overlap = ovl if overlap is None else overlap

    chunks: list[Chunk] = []
    outline: list[OutlineItem] = []
    path: list[tuple[int, str]] = []  # (level, title)
    cur: list[Block] = []
    cur_heading: str | None = None
    cur_number = ""

    def path_str() -> list[str]:
        return [t for _, t in path]

    def flush() -> None:
        nonlocal cur, cur_heading, cur_number
        if not cur:
            return
        text = "\n".join(b.text for b in cur).strip()
        if text:
            page = cur[0].page
            kind = "table" if all(b.kind == "table" for b in cur) else "para"
            chunks.append(
                Chunk(
                    ord=len(chunks),
                    page=page,
                    section_path=" › ".join(path_str()),
                    heading=cur_heading,
                    text=text,
                    tokens=count_tokens(text),
                    where=_where(cur_number, kind, page, path_str()),
                )
            )
            if outline:
                outline[-1].sections += 1
        cur = []
        cur_heading = None

    def push_path(level: int, title: str, page: int) -> None:
        while path and path[-1][0] >= level:
            path.pop()
        path.append((level, title))
        outline.append(OutlineItem(title=title, page=page, sections=0, depth=min(level - 1, 3)))

    for b in blocks:
        if b.kind == "slide":
            flush()
            title = b.number or f"Slide {b.page}"
            push_path(1, title, b.page)
            cur = [b]
            cur_heading = title
            cur_number = ""
            chunks_before = len(chunks)
            flush()
            chunks[chunks_before].where = f"slide {b.page}"
            continue
        if b.kind == "heading":
            flush()
            level = b.level or 1
            push_path(level, b.text, b.page)
            cur_heading = b.text
            cur_number = b.number
            continue
        if b.kind == "table":
            flush()
            cur = [b]
            cur_number = ""
            flush()
            continue
        # paragraph
        if b.number:
            # A numbered clause starts its own chunk. Top-level numbers ("12. Term")
            # with a short title act as headings.
            flush()
            depth = b.number.count(".") + 1
            if depth == 1 and len(b.text) < 90:
                push_path(1, b.text, b.page)
                cur_heading = b.text
                cur_number = b.number
                continue
            cur_number = b.number
            cur_heading = cur_heading
        size = sum(count_tokens(x.text) for x in cur)
        if cur and size + count_tokens(b.text) > target:
            carry = cur[-1] if overlap and count_tokens(cur[-1].text) <= overlap else None
            number = cur_number
            flush()
            cur_number = number
            if carry is not None:
                cur = [carry]
        cur.append(b)
    flush()
    return chunks, outline
