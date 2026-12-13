"""Collections, uploads, the library, document detail, page text and versions."""

from __future__ import annotations

import hashlib
import re
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from psycopg import Connection
from pydantic import BaseModel

from .. import limits, storage, usersettings
from ..auth import Caller, current_user
from ..ingest import runner
from ..retrieval.search import retrieve
from .common import conn_for, list_docs, writable
from .me import effective_limits, mark

router = APIRouter()


class CollectionIn(BaseModel):
    name: str
    preset: str = "mix"


@router.get("/collections")
def collections(conn: Connection = Depends(conn_for)):
    rows = conn.execute("select id, name, preset from collections order by created_at").fetchall()
    return [{"id": str(r["id"]), "name": r["name"], "preset": r["preset"]} for r in rows]


@router.post("/collections")
def create_collection(body: CollectionIn, _: Caller = Depends(writable), conn: Connection = Depends(conn_for)):
    name = body.name.strip()[:80] or "My documents"
    if body.preset not in ("contracts", "research", "policies", "slides", "course", "mix"):
        raise HTTPException(400, "Unknown preset")
    existing = conn.execute("select id from collections order by created_at limit 1").fetchone()
    if existing:  # one collection per account in this version: rename it
        conn.execute("update collections set name = %s, preset = %s where id = %s", (name, body.preset, existing["id"]))
        cid = existing["id"]
    else:
        cid = conn.execute("insert into collections (name, preset) values (%s, %s) returning id",
                           (name, body.preset)).fetchone()["id"]
    return {"id": str(cid), "name": name, "preset": body.preset}


@router.get("/documents")
def documents(conn: Connection = Depends(conn_for)):
    return list_docs(conn)


def _safe_name(name: str) -> str:
    base = re.sub(r"[^\w.\- ()]+", "_", name).strip() or "file"
    return base[:120]


@router.post("/documents")
async def upload(
    files: list[UploadFile] = File(...),
    tags: str = Form(""),
    doc_kind: str = Form(""),
    caller: Caller = Depends(writable),
    conn: Connection = Depends(conn_for),
):
    """Checks type, size, page and quota limits; dedupes by sha256; stores the file
    under {user}/{doc}/{name}; queues an ingest job. Rejected files come back with
    a reason (and a failed row in the library, so the user sees it)."""
    lim = effective_limits(conn)
    tag_list = [t.strip() for t in tags.split(",") if t.strip()][:8]
    col = conn.execute("select id from collections order by created_at limit 1").fetchone()
    used = conn.execute(
        "select count(*) filter (where status <> 'failed') as files, "
        "coalesce(sum(size_bytes) filter (where status <> 'failed'), 0) as bytes from documents"
    ).fetchone()
    n_files, used_bytes = used["files"], used["bytes"]
    results = []
    queued = False
    for f in files:
        data = await f.read()
        filename = _safe_name(f.filename or "file")
        ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
        ftype = limits.ALLOWED_TYPES.get(ext)
        name = re.sub(r"\.[^.]+$", "", filename)
        sha = hashlib.sha256(data).hexdigest()
        error = None
        if not ftype:
            error = "not a supported type (PDF, DOCX, PPTX, HTML)"
        elif len(data) > lim["fileMb"] * 1024 * 1024:
            error = f"over the {lim['fileMb']} MB limit"
        elif len(data) == 0:
            error = "empty file"
        elif conn.execute("select 1 from documents where sha256 = %s and status <> 'failed'", (sha,)).fetchone():
            dup = conn.execute("select name from documents where sha256 = %s", (sha,)).fetchone()
            results.append({"name": name, "error": f"already uploaded as {dup['name']}", "duplicate": True})
            continue
        elif n_files + 1 > lim["files"]:
            error = f"over your {lim['files']}-file limit"
        elif used_bytes + len(data) > lim["storageMb"] * 1024 * 1024:
            error = f"over your {lim['storageMb']} MB storage"

        doc_id = str(uuid.uuid4())
        path = storage.object_path(caller.user_id, doc_id, filename)
        # A failed earlier attempt with the same bytes is replaced, not duplicated.
        conn.execute("delete from documents where sha256 = %s and status = 'failed'", (sha,))
        conn.execute(
            "insert into documents (id, collection_id, name, filename, type, doc_kind, size_bytes, sha256, storage_path, "
            "status, error, tags) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (doc_id, col["id"] if col else None, name, filename, ftype or "PDF", doc_kind or None, len(data),
             # failed rows keep a unique placeholder hash so a fixed re-upload isn't flagged as duplicate
             sha if not error else f"failed:{doc_id}", path, "failed" if error else "uploading", error, tag_list),
        )
        if error:
            results.append({"id": doc_id, "name": name, "error": error})
            continue
        try:
            storage.upload(caller.token, path, data, f.content_type or "application/octet-stream")
        except Exception:
            conn.execute("update documents set status = 'failed', error = %s where id = %s",
                         ("could not store the file; try again", doc_id))
            results.append({"id": doc_id, "name": name, "error": "could not store the file; try again"})
            continue
        conn.execute("update documents set status = 'queued', progress = 0 where id = %s", (doc_id,))
        conn.execute("insert into ingest_jobs (document_id) values (%s)", (doc_id,))
        storage.hand_to_worker(doc_id, data)
        n_files += 1
        used_bytes += len(data)
        queued = True
        results.append({"id": doc_id, "name": name})
    mark(conn, caller.user_id, "uploaded")
    if queued:
        runner.wake()  # the worker also polls; the job is visible once this request commits
    return {"results": results}


@router.post("/documents/kick")
def kick(_: Caller = Depends(current_user)):
    runner.wake()
    return {"ok": True}


class IdsIn(BaseModel):
    ids: list[str]


@router.post("/documents/delete")
def delete_docs(body: IdsIn, caller: Caller = Depends(writable), conn: Connection = Depends(conn_for)):
    rows = conn.execute("select id, storage_path, status from documents where id = any(%s::uuid[])",
                        (body.ids,)).fetchall()
    paths = [r["storage_path"] for r in rows if r["status"] != "failed"]
    if paths:
        storage.remove(caller.token, paths)
    conn.execute("delete from documents where id = any(%s::uuid[])", (body.ids,))
    return {"deleted": len(rows)}


def _doc(conn: Connection, doc_id: str) -> dict:
    try:
        uuid.UUID(doc_id)
    except ValueError as e:
        raise HTTPException(404, "Document not found") from e
    docs = {d["id"]: d for d in list_docs(conn)}
    if doc_id not in docs:
        raise HTTPException(404, "Document not found")
    return docs[doc_id]


def _section(r: dict) -> dict:
    return {
        "id": str(r["id"]),
        "docId": str(r["document_id"]),
        "page": r["page"],
        "tokens": r["tokens"],
        "path": r["section_path"] or (r["meta"] or {}).get("where", ""),
        "where": (r["meta"] or {}).get("where", ""),
        "text": r["text"],
        "heading": r["heading"],
    }


@router.get("/documents/{doc_id}")
def document(doc_id: str, conn: Connection = Depends(conn_for)):
    d = _doc(conn, doc_id)
    outline = conn.execute("select outline from documents where id = %s", (doc_id,)).fetchone()["outline"]
    secs = conn.execute(
        "select id, document_id, page, tokens, section_path, heading, text, meta from chunks "
        "where document_id = %s order by ord limit 12", (doc_id,)
    ).fetchall()
    links = conn.execute(
        "select l.id, l.old_doc_id, l.new_doc_id, l.relation, l.confidence, l.status, o.name as old_name, n.name as new_name "
        "from version_links l join documents o on o.id = l.old_doc_id join documents n on n.id = l.new_doc_id "
        "where l.old_doc_id = %s or l.new_doc_id = %s", (doc_id, doc_id)
    ).fetchall()
    return {
        "doc": d,
        "outline": outline,
        "sections": [_section(r) for r in secs],
        "links": [
            {"id": str(r["id"]), "oldId": str(r["old_doc_id"]), "newId": str(r["new_doc_id"]), "oldName": r["old_name"],
             "newName": r["new_name"], "relation": r["relation"], "confidence": round(r["confidence"], 2),
             "status": r["status"]}
            for r in links
        ],
    }


@router.get("/documents/{doc_id}/pages/{page}")
def page_text(doc_id: str, page: int, conn: Connection = Depends(conn_for)):
    d = _doc(conn, doc_id)
    rows = conn.execute(
        "select id, document_id, page, tokens, section_path, heading, text, meta from chunks "
        "where document_id = %s and page = %s order by ord", (doc_id, page)
    ).fetchall()
    if not rows:  # a chunk that starts on an earlier page and runs over this one
        rows = conn.execute(
            "select id, document_id, page, tokens, section_path, heading, text, meta from chunks "
            "where document_id = %s and page <= %s order by page desc, ord desc limit 1", (doc_id, page)
        ).fetchall()
    return {"doc": d, "page": page, "sections": [_section(r) for r in rows]}


@router.get("/sections/{section_id}")
def section(section_id: str, conn: Connection = Depends(conn_for)):
    try:
        uuid.UUID(section_id)
    except ValueError as e:
        raise HTTPException(404, "Section not found") from e
    r = conn.execute(
        "select id, document_id, page, tokens, section_path, heading, text, meta from chunks where id = %s",
        (section_id,)).fetchone()
    if not r:
        raise HTTPException(404, "Section not found")
    return _section(r)


@router.get("/documents/{doc_id}/search")
def test_query(doc_id: str, q: str, conn: Connection = Depends(conn_for)):
    _doc(conn, doc_id)
    prof = usersettings.profile(conn)
    hits = retrieve(conn, q, prof, doc_ids=[doc_id], keep=5)
    return [
        {**_section({"id": h.id, "document_id": h.document_id, "page": h.page, "tokens": 0,
                     "section_path": h.section_path, "heading": h.heading, "text": h.text, "meta": h.meta}),
         "rank": f"{i + 1}", "score": round(h.rerank, 2)}
        for i, h in enumerate(hits)
    ]


@router.get("/documents/{doc_id}/file")
def file_url(doc_id: str, caller: Caller = Depends(current_user), conn: Connection = Depends(conn_for)):
    _doc(conn, doc_id)
    path = conn.execute("select storage_path from documents where id = %s", (doc_id,)).fetchone()["storage_path"]
    return {"url": storage.signed_url(caller.token, path, 60)}


@router.post("/documents/{doc_id}/unlink")
def unlink(doc_id: str, _: Caller = Depends(writable), conn: Connection = Depends(conn_for)):
    _doc(conn, doc_id)
    conn.execute("update documents set supersedes_id = null, family_id = null, version_no = null "
                 "where id = %s or supersedes_id = %s", (doc_id, doc_id))
    conn.execute("update documents set family_id = null, version_no = null where id in "
                 "(select old_doc_id from version_links where new_doc_id = %s)", (doc_id,))
    conn.execute("delete from version_links where old_doc_id = %s or new_doc_id = %s", (doc_id, doc_id))
    return {"ok": True}


class LinkIn(BaseModel):
    newer_id: str


@router.post("/documents/{doc_id}/link")
def link(doc_id: str, body: LinkIn, _: Caller = Depends(writable), conn: Connection = Depends(conn_for)):
    """'Link a newer version' (or accept a suggested link): body.newer_id replaces doc_id."""
    _doc(conn, doc_id)
    _doc(conn, body.newer_id)
    if doc_id == body.newer_id:
        raise HTTPException(400, "Pick a different document")
    conn.execute(
        "insert into version_links (old_doc_id, new_doc_id, relation, confidence, status) values (%s, %s, 'replaces', 1, 'linked') "
        "on conflict (old_doc_id, new_doc_id) do update set status = 'linked'", (doc_id, body.newer_id))
    runner.link_documents(conn, doc_id, body.newer_id)
    return {"ok": True}


@router.post("/documents/{doc_id}/retry")
def retry(doc_id: str, _: Caller = Depends(writable), conn: Connection = Depends(conn_for)):
    _doc(conn, doc_id)
    return {"ok": False, "reason": "Upload the file again to retry."}
