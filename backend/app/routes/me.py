"""The signed-in account: profile, usage and limits, export, delete."""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from psycopg import Connection
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from .. import limits, queue, storage
from ..auth import Caller, current_user
from ..db import service_conn, user_conn
from .common import UserConn, app_flags, writable

router = APIRouter()
log = logging.getLogger("proofed.account")


def user_out(caller: Caller, conn: Connection) -> dict:
    p = conn.execute("select name, setup from profiles where owner_id = %s", (caller.user_id,)).fetchone()
    return {
        "id": caller.user_id,
        "email": caller.email,
        "name": (p and p["name"]) or caller.name or caller.email.split("@")[0],
        "verified": True,
        "isAdmin": caller.is_admin,
        "setup": (p and p["setup"]) or {},
    }


@router.get("/me")
def me(caller: Caller = Depends(current_user), conn: Connection = UserConn):
    return user_out(caller, conn)


class MeIn(BaseModel):
    name: str


@router.patch("/me")
def update_me(body: MeIn, caller: Caller = Depends(writable), conn: Connection = UserConn):
    conn.execute("update profiles set name = %s where owner_id = %s", (body.name.strip()[:80], caller.user_id))
    return user_out(caller, conn)


class SetupIn(BaseModel):
    key: str


@router.post("/me/setup")
def mark_setup(body: SetupIn, caller: Caller = Depends(current_user), conn: Connection = UserConn):
    if body.key not in ("uploaded", "asked", "rated", "ranEval"):
        raise HTTPException(400, "Unknown step")
    mark(conn, caller.user_id, body.key)
    return {"ok": True}


def mark(conn: Connection, user_id: str, key: str) -> None:
    conn.execute(
        "update profiles set setup = setup || %s where owner_id = %s", (Jsonb({key: True}), user_id)
    )


def effective_limits(conn: Connection) -> dict:
    lim = limits.as_dict()
    o = conn.execute("select * from quota_overrides where until > now()").fetchone()
    if o:
        lim["files"] += o["extra_files"]
        lim["storageMb"] += o["extra_storage_mb"]
        lim["questionsPerDay"] += o["extra_questions"]
    return lim


def usage(conn: Connection) -> dict:
    lim = effective_limits(conn)
    d = conn.execute(
        "select count(*) filter (where status <> 'failed') as files, "
        "coalesce(sum(size_bytes) filter (where status <> 'failed'), 0) as bytes from documents"
    ).fetchone()
    sections = conn.execute("select count(*) as n from chunks").fetchone()["n"]
    q = conn.execute(
        "select questions from usage_daily where day = (now() at time zone 'utc')::date"
    ).fetchone()
    now = datetime.now(UTC)
    midnight = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    mins = int((midnight - now).total_seconds() // 60)
    return {
        "files": [d["files"], lim["files"]],
        "storageMb": [round(d["bytes"] / 1024 / 1024, 1), lim["storageMb"]],
        "sections": [sections, lim["sections"]],
        "questionsToday": [q["questions"] if q else 0, lim["questionsPerDay"]],
        "resetsIn": f"{mins // 60} h {mins % 60} min",
        "limits": lim,
    }


@router.get("/me/usage")
def me_usage(conn: Connection = UserConn):
    return usage(conn)


@router.get("/status")
def status():
    """Public switches the UI shows: sign-up pause, read-only notice, announcement."""
    f = app_flags()
    return {"signupsPaused": f["signups_paused"], "readOnly": f["read_only"], "announcement": f["announcement"],
            "limits": limits.as_dict()}


@router.post("/me/export")
def start_export(caller: Caller = Depends(current_user)):
    """The worker builds the zip; the browser polls GET /me/export/{id} for the link."""
    with user_conn(caller.user_id) as conn:
        busy = conn.execute("select id from exports where status in ('queued', 'running') "
                            "and created_at > now() - interval '15 minutes'").fetchone()
        if busy:
            return {"id": str(busy["id"])}
        eid = str(conn.execute("insert into exports default values returning id").fetchone()["id"])
    queue.send("export", caller.user_id, eid)
    return {"id": eid}


@router.get("/me/export/{export_id}")
def export_status(export_id: uuid.UUID, conn: Connection = UserConn):
    e = conn.execute("select status, storage_path, error from exports where id = %s", (export_id,)).fetchone()
    if not e:
        raise HTTPException(404, "Export not found")
    url = storage.signed_url(e["storage_path"], download_as="proofed-export.zip") if e["status"] == "ready" else None
    return {"status": e["status"], "error": e["error"], "url": url}


@router.delete("/me")
def delete_account(caller: Caller = Depends(current_user)):
    """Removes every file, then the account; all rows cascade from it. The sign-in goes last."""
    if caller.via_api_key:
        raise HTTPException(403, "Sign in to delete the account")
    storage.remove_user(caller.user_id)
    with service_conn() as conn:
        conn.execute("delete from accounts where id = %s", (caller.user_id,))
    try:
        # Neon Auth has no self-service deletion, but its users live in this database.
        with service_conn() as conn:
            conn.execute('delete from neon_auth."user" where id = %s', (caller.user_id,))
    except Exception:
        log.exception("could not delete the sign-in for %s; remove it in the Neon console", caller.user_id)
    return {"ok": True}
