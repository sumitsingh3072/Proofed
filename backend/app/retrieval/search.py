"""Hybrid retrieval: keyword (ts_rank_cd) and vector (cosine) legs from match_chunks(),
fused with weighted reciprocal rank fusion, then reranked by the cross-encoder."""

from __future__ import annotations

from dataclasses import dataclass, field

from psycopg import Connection

from .. import models

RRF_K = 60


def passage_text(doc_name: str, section_path: str, text: str) -> str:
    """What the embedder and reranker see: the document name and section path give every
    chunk its context, so "Northwind" matches clause 12.2, not only the title page."""
    head = f"{doc_name} › {section_path}" if section_path else doc_name
    return f"{head}\n{text}"


@dataclass
class Candidate:
    id: str
    document_id: str
    doc_name: str
    doc_date: object
    supersedes_id: str | None
    page: int
    section_path: str
    heading: str | None
    text: str
    where: str
    keyword_rank: int | None = None
    vector_rank: int | None = None
    keyword_score: float = 0.0
    vector_score: float = 0.0
    fused: float = 0.0
    rerank: float = 0.0
    meta: dict = field(default_factory=dict)


def legs(conn: Connection, query: str, candidates: int, doc_ids: list[str] | None = None) -> list[dict]:
    vec = models.to_pgvector(models.embed_query(query))
    return conn.execute(
        "select chunk_id, leg, rank, score from match_chunks(%s::extensions.vector, %s, %s, %s::uuid[])",
        (vec, query, candidates, doc_ids),
    ).fetchall()


def hydrate(conn: Connection, ids: list[str]) -> dict[str, dict]:
    if not ids:
        return {}
    rows = conn.execute(
        "select c.id, c.document_id, c.page, c.section_path, c.heading, c.text, c.meta, "
        "d.name as doc_name, d.doc_date, d.supersedes_id "
        "from chunks c join documents d on d.id = c.document_id where c.id = any(%s::uuid[])",
        (ids,),
    ).fetchall()
    return {str(r["id"]): r for r in rows}


def fuse(rows: list[dict], keyword_weight: float) -> dict[str, Candidate | dict]:
    scores: dict[str, dict] = {}
    for r in rows:
        cid = str(r["chunk_id"])
        s = scores.setdefault(cid, {"keyword_rank": None, "vector_rank": None, "ks": 0.0, "vs": 0.0, "fused": 0.0})
        if r["leg"] == "keyword":
            s["keyword_rank"], s["ks"] = r["rank"], r["score"]
            s["fused"] += keyword_weight / (RRF_K + r["rank"])
        else:
            s["vector_rank"], s["vs"] = r["rank"], r["score"]
            s["fused"] += (1 - keyword_weight) / (RRF_K + r["rank"])
    return scores


def retrieve(conn: Connection, query: str, profile: dict, doc_ids: list[str] | None = None,
             keep: int | None = None, rerank: bool = True) -> list[Candidate]:
    n = int(profile.get("candidates", 20))
    keep = keep or int(profile.get("keepAfterRerank", 5))
    rows = legs(conn, query, n, doc_ids)
    scores = fuse(rows, float(profile.get("keywordWeight", 0.4)))
    top = sorted(scores.items(), key=lambda kv: -kv[1]["fused"])[: max(n, keep)]
    data = hydrate(conn, [cid for cid, _ in top])
    cands = []
    for cid, s in top:
        d = data.get(cid)
        if not d:
            continue
        cands.append(
            Candidate(
                id=cid,
                document_id=str(d["document_id"]),
                doc_name=d["doc_name"],
                doc_date=d["doc_date"],
                supersedes_id=str(d["supersedes_id"]) if d["supersedes_id"] else None,
                page=d["page"],
                section_path=d["section_path"],
                heading=d["heading"],
                text=d["text"],
                where=(d["meta"] or {}).get("where", f"page {d['page']}"),
                keyword_rank=s["keyword_rank"],
                vector_rank=s["vector_rank"],
                keyword_score=s["ks"],
                vector_score=s["vs"],
                fused=s["fused"],
                meta=d["meta"] or {},
            )
        )
    if rerank and cands:
        texts = [passage_text(c.doc_name, c.section_path, c.text) for c in cands]
        for c, sc in zip(cands, models.reranker().score(query, texts), strict=True):
            c.rerank = float(sc)
        cands.sort(key=lambda c: -c.rerank)
    else:
        for c in cands:
            c.rerank = c.fused
    return cands[:keep]


def playground(conn: Connection, query: str, profile: dict) -> dict:
    """The four columns of the retrieval playground, for one query."""
    n = int(profile.get("candidates", 20))
    rows = legs(conn, query, n)
    scores = fuse(rows, float(profile.get("keywordWeight", 0.4)))
    data = hydrate(conn, list(scores))

    def row(cid: str, rank: int, score: float, move: str | None = None) -> dict:
        d = data[cid]
        title = (d["meta"] or {}).get("where") or d["section_path"] or f"page {d['page']}"
        out = {"rank": rank, "id": cid, "title": f"{title} · {d['text'][:70]}", "doc": d["doc_name"],
               "score": f"{score:.2f}"}
        if move:
            out["move"] = move
        return out

    kw = sorted([r for r in rows if r["leg"] == "keyword"], key=lambda r: r["rank"])[:6]
    vec = sorted([r for r in rows if r["leg"] == "vector"], key=lambda r: r["rank"])[:6]
    fused = sorted(scores.items(), key=lambda kv: -kv[1]["fused"])
    fused_rank = {cid: i + 1 for i, (cid, _) in enumerate(fused)}
    reranked = retrieve(conn, query, profile, keep=6)
    rr_rows = []
    for i, c in enumerate(reranked, start=1):
        before = fused_rank.get(c.id)
        move = None
        if before and before != i:
            move = f"↑ from {before}" if before > i else f"↓ from {before}"
        rr_rows.append(row(c.id, i, c.rerank, move))
    return {
        "keyword": [row(str(r["chunk_id"]), r["rank"], r["score"]) for r in kw if str(r["chunk_id"]) in data],
        "vector": [row(str(r["chunk_id"]), r["rank"], r["score"]) for r in vec if str(r["chunk_id"]) in data],
        "fused": [row(cid, i + 1, s["fused"] * 100) for i, (cid, s) in enumerate(fused[:6]) if cid in data],
        "reranked": rr_rows,
    }
