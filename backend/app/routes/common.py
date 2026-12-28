"""Shared request helpers and serializers (rows → the shapes the web app's types expect)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, date, datetime

from fastapi import Depends, HTTPException
from psycopg import Connection

from ..auth import Caller, current_user
from ..db import service_conn, user_conn


def conn_for(caller: Caller = Depends(current_user)) -> Iterator[Connection]:
    with user_conn(caller.user_id) as conn:
        yield conn


# scope="function": the transaction commits before the response is sent, so a failed commit
# is an error to the browser and the next request always sees this one's changes.
UserConn = Depends(conn_for, scope="function")


def app_flags() -> dict:
    with service_conn() as c:
        return c.execute("select signups_paused, read_only, announcement from app_settings where id = 1").fetchone()


def writable(caller: Caller = Depends(current_user)) -> Caller:
    """Dependency for write routes: blocked while the admin has read-only mode on."""
    if not caller.is_admin and app_flags()["read_only"]:
        raise HTTPException(503, "Proofed is in read-only mode for maintenance. Reading and asking still work.")
    return caller


def short_date(d: date | datetime | None) -> str | None:
    if d is None:
        return None
    if isinstance(d, datetime):
        d = d.date()
    return f"{d.day} {d.strftime('%b %Y')}"


def relative_day(ts: datetime | None) -> str:
    if ts is None:
        return ""
    now = datetime.now(UTC)
    days = (now.date() - ts.astimezone(UTC).date()).days
    if days <= 0:
        return "Today"
    if days == 1:
        return "Yesterday"
    return f"{ts.day} {ts.strftime('%b')}"


def doc_out(r: dict, superseded_by: dict[str, str] | None = None) -> dict:
    out = {
        "id": str(r["id"]),
        "name": r["name"],
        "type": r["type"],
        "pages": r["pages"],
        "sections": r["sections"],
        "sizeMb": round(r["size_bytes"] / 1024 / 1024, 2),
        "status": r["status"],
        "progress": r["progress"],
        "error": r["error"],
        "tags": r["tags"] or [],
        "added": relative_day(r["created_at"]),
        "docDate": short_date(r["doc_date"]),
        "docDateSource": "text" if r["doc_date_source"] in ("text", "llm") else r["doc_date_source"],
        "parseSeconds": r["parse_seconds"],
        "avgTokens": r["avg_tokens"],
        "docKind": r.get("doc_kind"),
    }
    if r["family_id"]:
        out["familyId"] = str(r["family_id"])
        out["versionNo"] = r["version_no"]
    if r["supersedes_id"]:
        out["supersedes"] = str(r["supersedes_id"])
    if superseded_by and str(r["id"]) in superseded_by:
        out["supersededBy"] = superseded_by[str(r["id"])]
    return {k: v for k, v in out.items() if v is not None or k in ("pages", "sections", "docDate")}


def list_docs(conn: Connection) -> list[dict]:
    # Upload links last 10 minutes; a file still "uploading" after 15 never arrived.
    conn.execute("update documents set status = 'failed', error = 'upload was interrupted; upload the file again' "
                 "where status = 'uploading' and created_at < now() - interval '15 minutes'")
    rows = conn.execute("select * from documents order by created_at desc").fetchall()
    sup = {str(r["supersedes_id"]): str(r["id"]) for r in rows if r["supersedes_id"]}
    return [doc_out(r, sup) for r in rows]
