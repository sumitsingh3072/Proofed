"""Account export: a zip with the original files, every chat with its citations, and eval results.

Built by the worker and kept in S3 for a day, because the zip can be larger than the
6 MB a Lambda response may carry."""

from __future__ import annotations

import io
import json
import logging
import zipfile

from . import storage
from .db import user_conn

log = logging.getLogger("proofed.exports")


def build(owner: str) -> bytes:
    with user_conn(owner) as conn:
        docs = conn.execute("select id, filename, storage_path from documents where status = 'ready' "
                            "order by created_at").fetchall()
        sessions = conn.execute("select id, title from chat_sessions order by created_at").fetchall()
        chats = []
        for s in sessions:
            msgs = conn.execute("select role, content from messages where session_id = %s order by created_at",
                                (s["id"],)).fetchall()
            chats.append({"title": s["title"], "messages": [m["content"] | {"role": m["role"]} for m in msgs]})
        runs = conn.execute(
            "select n, change, faithfulness, relevance, recall, p95, cost, gate, per_question, created_at "
            "from eval_runs order by n").fetchall()
        golden = conn.execute("select n, question, reference, sources from golden_questions order by n").fetchall()

    buf = io.BytesIO()
    used: set[str] = set()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for d in docs:
            # Two different documents may share a file name.
            name = d["filename"] if d["filename"] not in used else f"{str(d['id'])[:8]} {d['filename']}"
            used.add(name)
            try:
                z.writestr(f"files/{name}", storage.download(d["storage_path"]))
            except Exception:
                log.exception("export: could not read a file")
                z.writestr(f"files/{name}.missing.txt", "This file could not be read from storage.")
        z.writestr("chats.json", json.dumps(chats, indent=2, default=str))
        z.writestr("eval_runs.json", json.dumps(runs, indent=2, default=str))
        z.writestr("golden_set.json", json.dumps(golden, indent=2, default=str))
    return buf.getvalue()


def run(owner: str, export_id: str) -> None:
    with user_conn(owner) as conn:
        row = conn.execute("update exports set status = 'running' where id = %s and status in ('queued', 'running') "
                           "returning id", (export_id,)).fetchone()
    if not row:
        return  # already built, or the account is gone
    path = storage.export_path(owner, export_id)
    try:
        storage.upload(path, build(owner), "application/zip")
        fields = ("ready", path, None)
    except Exception:
        log.exception("export %s failed", export_id)
        fields = ("failed", None, "could not build the export; try again")
    with user_conn(owner) as conn:
        conn.execute("update exports set status = %s, storage_path = %s, error = %s, finished_at = now() where id = %s",
                     (*fields, export_id))
