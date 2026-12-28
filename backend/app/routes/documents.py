"""Collections, uploads, the library, document detail, page text and versions."""

from __future__ import annotations

import re
import uuid

from fastapi import APIRouter, Depends, HTTPException
from psycopg import Connection
from pydantic import BaseModel, Field

from .. import limits, queue, storage, usersettings
from ..auth import Caller, current_user
from ..db import user_conn
from ..ingest import runner
from ..retrieval.search import retrieve
from .common import UserConn, list_docs, writable
from .me import effective_limits, mark

router = APIRouter()


class CollectionIn(BaseModel):
    name: str
    preset: str = "mix"


@router.get("/collections")
def collections(conn: Connection = UserConn):
    rows = conn.execute("select id, name, preset from collections order by created_at").fetchall()
    return [{"id": str(r["id"]), "name": r["name"], "preset": r["preset"]} for r in rows]


@router.post("/collections")
def create_collection(body: CollectionIn, _: Caller = Depends(writable), conn: Connection = UserConn):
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
def documents(conn: Connection = UserConn):
    return list_docs(conn)


def _safe_name(name: str) -> str:
    base = re.sub(r"[^\w.\- ()]+", "_", name).strip() or "file"
    return base[:120]


class FileIn(BaseModel):
    name: str
    size: int
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


class UploadsIn(BaseModel):
    files: list[FileIn] = Field(min_length=1, max_length=50)
    tags: list[str] = []
    doc_kind: str = ""


@router.post("/documents/uploads")
def start_uploads(body: UploadsIn, caller: Caller = Depends(writable), conn: Connection = UserConn):
    """Checks type, size and quota limits, dedupes by sha256, and returns a form per accepted
    file that the browser posts straight to S3. Then it calls /documents/{id}/uploaded.
    Rejected files come back with a reason (and a failed row in the library)."""
    lim = effective_limits(conn)
    max_bytes = lim["fileMb"] * 1024 * 1024
    tag_list = [t.strip() for t in body.tags if t.strip()][:8]
    col = conn.execute("select id from collections order by created_at limit 1").fetchone()
    results = []
    for f in body.files:
        used = conn.execute(
            "select count(*) filter (where status <> 'failed') as files, "
            "coalesce(sum(size_bytes) filter (where status <> 'failed'), 0) as bytes from documents"
        ).fetchone()
        filename = _safe_name(f.name)
        ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
        ftype = limits.ALLOWED_TYPES.get(ext)
        name = re.sub(r"\.[^.]+$", "", filename)
        same = conn.execute("select id, name, status from documents where sha256 = %s", (f.sha256,)).fetchone()
        if same and same["status"] not in ("failed", "uploading"):
            results.append({"name": name, "error": f"already uploaded as {same['name']}", "duplicate": True})
            continue
        if same:  # an earlier attempt that failed or never finished is replaced
            conn.execute("delete from documents where id = %s", (same["id"],))
            if same["status"] == "uploading":
                used["files"] -= 1
        error = None
        if not ftype:
            error = "not a supported type (PDF, DOCX, PPTX, HTML)"
        elif f.size > max_bytes:
            error = f"over the {lim['fileMb']} MB limit"
        elif f.size <= 0:
            error = "empty file"
        elif used["files"] + 1 > lim["files"]:
            error = f"over your {lim['files']}-file limit"
        elif used["bytes"] + f.size > lim["storageMb"] * 1024 * 1024:
            error = f"over your {lim['storageMb']} MB storage"

        doc_id = str(uuid.uuid4())
        path = storage.object_path(caller.user_id, doc_id, filename)
        conn.execute(
            "insert into documents (id, collection_id, name, filename, type, doc_kind, size_bytes, sha256, storage_path, "
            "status, error, tags) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (doc_id, col["id"] if col else None, name, filename, ftype or "PDF", body.doc_kind[:80] or None, max(f.size, 0),
             # failed rows keep a unique placeholder hash so a fixed re-upload isn't flagged as duplicate
             f.sha256 if not error else f"failed:{doc_id}", path, "failed" if error else "uploading", error, tag_list),
        )
        if error:
            results.append({"id": doc_id, "name": name, "error": error})
        else:
            # S3 accepts exactly the size that was checked against the quota, and nothing larger.
            results.append({"id": doc_id, "name": name, "upload": storage.upload_form(path, f.size)})
    return {"results": results}


@router.post("/documents/{doc_id}/uploaded")
def finish_upload(doc_id: str, caller: Caller = Depends(writable)):
    """The browser's post to S3 succeeded: check the file is there and queue it."""
    with user_conn(caller.user_id) as conn:
        _doc(conn, doc_id)
        d = conn.execute("select status, storage_path from documents where id = %s for update", (doc_id,)).fetchone()
        if d["status"] != "uploading":
            return {"ok": True}  # a repeated call
        if storage.size(d["storage_path"]) is None:
            raise HTTPException(409, "The file didn't arrive. Upload it again.")
        runner.enqueue(conn, doc_id)
        mark(conn, caller.user_id, "uploaded")
    queue.send("ingest", caller.user_id, doc_id)
    return {"ok": True}


class IdsIn(BaseModel):
    ids: list[uuid.UUID]


@router.post("/documents/delete")
def delete_docs(body: IdsIn, caller: Caller = Depends(writable)):
    with user_conn(caller.user_id) as conn:
        rows = conn.execute("delete from documents where id = any(%s) returning storage_path", (body.ids,)).fetchall()
    # After the commit: a file left behind is better than a listed document whose file is gone.
    storage.remove([r["storage_path"] for r in rows])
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
def document(doc_id: str, conn: Connection = UserConn):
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
def page_text(doc_id: str, page: int, conn: Connection = UserConn):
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
def section(section_id: str, conn: Connection = UserConn):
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
def test_query(doc_id: str, q: str, conn: Connection = UserConn):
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
def file_url(doc_id: str, _: Caller = Depends(current_user), conn: Connection = UserConn):
    _doc(conn, doc_id)
    path = conn.execute("select storage_path from documents where id = %s", (doc_id,)).fetchone()["storage_path"]
    return {"url": storage.signed_url(path)}


@router.post("/documents/{doc_id}/unlink")
def unlink(doc_id: str, _: Caller = Depends(writable), conn: Connection = UserConn):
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
def link(doc_id: str, body: LinkIn, _: Caller = Depends(writable), conn: Connection = UserConn):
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
def retry(doc_id: str, caller: Caller = Depends(writable)):
    with user_conn(caller.user_id) as conn:
        if _doc(conn, doc_id)["status"] != "failed":
            raise HTTPException(409, "Only failed documents can be retried")
        d = conn.execute("select sha256, storage_path from documents where id = %s", (doc_id,)).fetchone()
        if d["sha256"].startswith("failed:") or storage.size(d["storage_path"]) is None:
            raise HTTPException(409, "Upload the file again to retry.")
        runner.enqueue(conn, doc_id)
    queue.send("ingest", caller.user_id, doc_id)
    return {"ok": True}
