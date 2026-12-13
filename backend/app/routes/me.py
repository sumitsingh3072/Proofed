"""The signed-in account: profile, usage and limits, export, delete."""

from __future__ import annotations

import io
import json
import zipfile
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from psycopg import Connection
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from .. import limits, storage
from ..auth import Caller, current_user
from .common import app_flags, conn_for, writable

router = APIRouter()


def user_out(caller: Caller, conn: Connection) -> dict:
    p = conn.execute("select name, setup from profiles where owner_id = %s", (caller.user_id,)).fetchone()
    meta = caller.claims.get("user_metadata") or {}
    providers = (caller.claims.get("app_metadata") or {}).get("providers") or []
    return {
        "id": caller.user_id,
        "email": caller.email,
        "name": (p and p["name"]) or meta.get("name") or caller.email.split("@")[0],
        "verified": True,
        "isAdmin": caller.is_admin,
        "googleConnected": "google" in providers,
        "passwordChangedAt": "",
        "setup": (p and p["setup"]) or {},
    }


@router.get("/me")
def me(caller: Caller = Depends(current_user), conn: Connection = Depends(conn_for)):
    conn.execute("insert into profiles (owner_id) values (%s) on conflict do nothing", (caller.user_id,))
    return user_out(caller, conn)


class MeIn(BaseModel):
    name: str


@router.patch("/me")
def update_me(body: MeIn, caller: Caller = Depends(writable), conn: Connection = Depends(conn_for)):
    conn.execute("update profiles set name = %s where owner_id = %s", (body.name.strip()[:80], caller.user_id))
    return user_out(caller, conn)


class SetupIn(BaseModel):
    key: str


@router.post("/me/setup")
def mark_setup(body: SetupIn, caller: Caller = Depends(current_user), conn: Connection = Depends(conn_for)):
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
def me_usage(conn: Connection = Depends(conn_for)):
    return usage(conn)


@router.get("/status")
def status():
    """Public switches the UI shows: sign-up pause, read-only notice, announcement."""
    f = app_flags()
    return {"signupsPaused": f["signups_paused"], "readOnly": f["read_only"], "announcement": f["announcement"],
            "limits": limits.as_dict()}


@router.get("/me/export")
def export(caller: Caller = Depends(current_user), conn: Connection = Depends(conn_for)):
    """A zip with the original files, every chat with its citations, and eval results."""
    docs = conn.execute("select id, name, filename, storage_path from documents").fetchall()
    sessions = conn.execute("select id, title, created_at from chat_sessions order by created_at").fetchall()
    chats = []
    for s in sessions:
        msgs = conn.execute(
            "select role, content, created_at from messages where session_id = %s order by created_at", (s["id"],)
        ).fetchall()
        chats.append({"title": s["title"], "messages": [m["content"] | {"role": m["role"]} for m in msgs]})
    runs = conn.execute(
        "select n, change, faithfulness, relevance, recall, p95, cost, gate, per_question, created_at from eval_runs "
        "order by n"
    ).fetchall()
    golden = conn.execute("select n, question, reference, sources from golden_questions order by n").fetchall()

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for d in docs:
            try:
                z.writestr(f"files/{d['filename']}", storage.download(caller.token, d["storage_path"]))
            except Exception:
                z.writestr(f"files/{d['filename']}.missing.txt", "This file could not be read from storage.")
        z.writestr("chats.json", json.dumps(chats, indent=2, default=str))
        z.writestr("eval_runs.json", json.dumps(runs, indent=2, default=str))
        z.writestr("golden_set.json", json.dumps(golden, indent=2, default=str))
    buf.seek(0)
    return StreamingResponse(
        buf, media_type="application/zip", headers={"Content-Disposition": 'attachment; filename="proofed-export.zip"'}
    )


@router.delete("/me")
def delete_account(caller: Caller = Depends(current_user)):
    """Removes every file, then the account; all rows cascade from auth.users."""
    if not caller.token:
        raise HTTPException(403, "Sign in with your password to delete the account")
    from ..db import user_conn

    with user_conn(caller.claims) as conn:
        paths = [r["storage_path"] for r in conn.execute("select storage_path from documents").fetchall()]
    try:
        leftover = [f"{caller.user_id}/{p}" for p in storage.list_prefix(caller.token, caller.user_id)]
    except Exception:
        leftover = []
    storage.remove(caller.token, sorted(set(paths)))
    # Remove anything else under the user's folder (files of half-finished uploads).
    for folder in leftover:
        try:
            inner = storage.list_prefix(caller.token, folder)
            storage.remove(caller.token, [f"{folder}/{n}" for n in inner])
        except Exception:
            pass
    with user_conn(caller.claims) as conn:
        conn.execute("select public.delete_my_account()")
    return {"ok": True}
