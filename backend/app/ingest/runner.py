"""In-process ingest worker (Render Free has no background workers).

A daemon thread claims jobs with `for update skip locked`, so several API
processes could share the table safely. Each job runs as its owner (RLS applies).
Parse errors fail at once with the reason; other errors retry up to 3 times."""

from __future__ import annotations

import logging
import threading
import time

from psycopg.types.json import Jsonb

from .. import models, storage, usersettings
from ..db import owner_claims, service_conn, user_conn
from ..retrieval.search import passage_text
from . import dates, versions
from .chunk import chunk_blocks
from .parse import ParseError, parse

log = logging.getLogger("proofed.ingest")
MAX_ATTEMPTS = 3
_stop = threading.Event()
_thread: threading.Thread | None = None
_wake = threading.Event()


def claim() -> dict | None:
    with service_conn() as conn:
        return conn.execute(
            """
            update ingest_jobs set status = 'running', attempts = attempts + 1, locked_at = now(), updated_at = now()
            where id = (
              select id from ingest_jobs
              where status = 'queued' or (status = 'running' and locked_at < now() - interval '10 minutes')
              order by created_at
              for update skip locked
              limit 1
            )
            returning id, owner_id, document_id, attempts
            """
        ).fetchone()


def _set_doc(owner: str, doc_id: str, **fields) -> None:
    cols = ", ".join(f"{k} = %s" for k in fields)
    with user_conn(owner_claims(owner)) as conn:
        conn.execute(f"update documents set {cols} where id = %s", (*fields.values(), doc_id))


def _finish_job(job_id: str, status: str, error: str | None = None) -> None:
    with service_conn() as conn:
        conn.execute(
            "update ingest_jobs set status = %s, error = %s, updated_at = now() where id = %s", (status, error, job_id)
        )


def process(job: dict) -> None:
    owner, doc_id = str(job["owner_id"]), str(job["document_id"])
    claims = owner_claims(owner)
    t0 = time.monotonic()
    with user_conn(claims) as conn:
        doc = conn.execute(
            "select d.*, coalesce(c.preset, 'mix') as preset from documents d "
            "left join collections c on c.id = d.collection_id where d.id = %s",
            (doc_id,),
        ).fetchone()
        prof = usersettings.profile(conn)
        api_key = usersettings.gemini_key(conn)
    if not doc:
        _finish_job(str(job["id"]), "failed", "document deleted")
        return
    data = storage.peek_for_worker(doc_id)
    if data is None:
        raise ParseError("upload was interrupted; upload the file again")

    _set_doc(owner, doc_id, status="parsing", progress=10, error=None)
    blocks, pages = parse(doc["type"], data)
    _set_doc(owner, doc_id, status="parsing", progress=100, pages=pages)

    custom = prof["version"] > 1
    chunks, outline = chunk_blocks(
        blocks,
        doc["preset"],
        target=prof["sectionTokens"] if custom else None,
        overlap=prof["overlap"] if custom else None,
    )
    if not chunks:
        raise ParseError("no text found")
    with user_conn(claims) as conn:
        used = conn.execute("select count(*) as n from chunks where document_id <> %s", (doc_id,)).fetchone()["n"]
    from .. import limits

    if used + len(chunks) > limits.SECTIONS:
        raise ParseError(f"over your {limits.SECTIONS:,}-section limit")
    _set_doc(owner, doc_id, status="splitting", progress=5)

    emb = models.embedder()
    vectors: list[list[float]] = []
    batch = 32
    for i in range(0, len(chunks), batch):
        part = chunks[i : i + batch]
        vectors.extend(emb.embed([passage_text(doc["name"], c.section_path, c.text) for c in part]))
        pct = 5 + int(90 * min(len(chunks), i + batch) / len(chunks))
        _set_doc(owner, doc_id, status="splitting", progress=pct)

    full_text = "\n".join(b.text for b in blocks)
    doc_date, date_source = dates.extract(full_text, doc["filename"], api_key)

    with user_conn(claims) as conn:
        conn.execute("delete from chunks where document_id = %s", (doc_id,))
        with conn.cursor() as cur:
            cur.executemany(
                "insert into chunks (owner_id, document_id, ord, page, section_path, heading, text, tokens, embedding, meta) "
                "values (%s, %s, %s, %s, %s, %s, %s, %s, %s::extensions.vector, %s)",
                [
                    (owner, doc_id, c.ord, c.page, c.section_path, c.heading, c.text, c.tokens,
                     models.to_pgvector(v), Jsonb({"where": c.where}))
                    for c, v in zip(chunks, vectors, strict=True)
                ],
            )
        conn.execute(
            "update documents set status = 'ready', progress = 100, sections = %s, avg_tokens = %s, outline = %s, "
            "parse_seconds = %s, doc_date = %s, doc_date_source = %s, error = null where id = %s",
            (
                len(chunks),
                round(sum(c.tokens for c in chunks) / len(chunks)),
                Jsonb([o.__dict__ for o in outline]),
                round(time.monotonic() - t0, 1),
                doc_date,
                date_source,
                doc_id,
            ),
        )
    storage.take_for_worker(doc_id)
    detect_versions(owner, doc_id, api_key)


def _fingerprint(conn, doc_id: str) -> dict | None:
    d = conn.execute("select id, name, doc_date, family_id, version_no from documents where id = %s",
                     (doc_id,)).fetchone()
    if not d:
        return None
    rows = conn.execute(
        "select text, embedding::text as e from chunks where document_id = %s order by ord limit 3", (doc_id,)
    ).fetchall()
    head = "\n".join(r["text"] for r in rows)
    vec = [float(x) for x in rows[0]["e"].strip("[]").split(",")] if rows and rows[0]["e"] else None
    return {**d, "id": str(d["id"]), "head": head, "vec": vec}


def detect_versions(owner: str, doc_id: str, api_key: str | None) -> None:
    claims = owner_claims(owner)
    with user_conn(claims) as conn:
        new = _fingerprint(conn, doc_id)
        others_ids = [
            str(r["id"])
            for r in conn.execute(
                "select id from documents where status = 'ready' and id <> %s", (doc_id,)
            ).fetchall()
        ]
        others = [f for f in (_fingerprint(conn, i) for i in others_ids) if f]
    if not new:
        return
    for cand in versions.candidates(new, others):
        old, newer = (cand, new) if versions.is_newer(cand, new) else (new, cand)
        relation, conf = versions.classify(old, newer, api_key)
        if relation == "unrelated" or conf < versions.SUGGEST:
            continue
        status = "linked" if conf >= versions.AUTO_LINK else "suggested"
        with user_conn(claims) as conn:
            conn.execute(
                "insert into version_links (old_doc_id, new_doc_id, relation, confidence, status) values (%s, %s, %s, %s, %s) "
                "on conflict (old_doc_id, new_doc_id) do nothing",
                (old["id"], newer["id"], relation, conf, status),
            )
            if status == "linked":
                link_documents(conn, old["id"], newer["id"])


def link_documents(conn, old_id: str, new_id: str) -> None:
    old = conn.execute("select id, family_id, version_no from documents where id = %s", (old_id,)).fetchone()
    family = old["family_id"] or old["id"]
    vno = (old["version_no"] or 1) + 1
    conn.execute("update documents set family_id = %s, version_no = coalesce(version_no, 1) where id = %s",
                 (family, old_id))
    conn.execute("update documents set family_id = %s, version_no = %s, supersedes_id = %s where id = %s",
                 (family, vno, old_id, new_id))
    conn.execute("update version_links set status = 'linked' where old_doc_id = %s and new_doc_id = %s",
                 (old_id, new_id))


def run_one() -> bool:
    job = claim()
    if not job:
        return False
    owner, doc_id = str(job["owner_id"]), str(job["document_id"])
    try:
        process(job)
        _finish_job(str(job["id"]), "done")
    except ParseError as e:
        reason = str(e)
        _set_doc(owner, doc_id, status="failed", error=reason, progress=0)
        storage.take_for_worker(doc_id)
        _finish_job(str(job["id"]), "failed", reason)
    except Exception as e:
        log.exception("ingest failed for %s", doc_id)
        if job["attempts"] >= MAX_ATTEMPTS:
            reason = f"processing error ({type(e).__name__}) after {MAX_ATTEMPTS} tries"
            _set_doc(owner, doc_id, status="failed", error=reason, progress=0)
            storage.take_for_worker(doc_id)
            _finish_job(str(job["id"]), "failed", reason)
        else:
            _finish_job(str(job["id"]), "queued", str(e)[:300])
    return True


def wake() -> None:
    _wake.set()


def _loop() -> None:
    while not _stop.is_set():
        try:
            worked = run_one()
        except Exception:
            log.exception("ingest loop error")
            worked = False
        if not worked:
            _wake.wait(2.0)
            _wake.clear()


def start() -> None:
    global _thread
    if _thread and _thread.is_alive():
        return
    _stop.clear()
    _thread = threading.Thread(target=_loop, name="ingest-worker", daemon=True)
    _thread.start()


def stop() -> None:
    _stop.set()
    _wake.set()
