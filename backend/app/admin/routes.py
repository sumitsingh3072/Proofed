"""Admin console. Every route needs app_metadata.role == "admin" and answers 404 otherwise.

Only this module uses the service connection for cross-account reads, and it reads
counts and sizes only: never another user's text, questions or answers. Every action
writes a row to admin_audit. Suspending a user uses the Supabase Auth admin API,
the one place the service role key is used."""

from __future__ import annotations

import time
import uuid
from datetime import UTC, datetime, timedelta

import httpx
from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from .. import llm
from ..auth import Caller, require_admin
from ..config import get_settings
from ..db import service_conn
from ..ingest import runner

router = APIRouter(prefix="/admin", dependencies=[Depends(require_admin)])


def mask_email(email: str) -> str:
    local, _, domain = (email or "").partition("@")
    return f"{local[:3]}••@{domain}" if domain else "••"


def audit(conn, actor: str, action: str, target: str = "", detail: dict | None = None) -> None:
    conn.execute("insert into admin_audit (actor_id, action, target, detail) values (%s, %s, %s, %s)",
                 (actor, action, target, Jsonb(detail or {})))


def _service_checks() -> list[dict]:
    s = get_settings()
    out = []
    t0 = time.monotonic()
    try:
        with service_conn() as c:
            c.execute("select 1")
        db = ("Healthy", "ok", f"{(time.monotonic() - t0) * 1000:.0f} ms round trip")
    except Exception:
        db = ("Down", "bad", "Database unreachable")
    worker_alive = runner._thread is not None and runner._thread.is_alive()
    out.append({"name": "API", "host": "FastAPI", "info": f"Commit {s.commit_sha}", "status": "Live", "tone": "ok"})
    out.append({"name": "Ingest worker", "host": "In the API process", "info": "Thread running" if worker_alive else
                "Thread stopped", "status": "Live" if worker_alive else "Stopped", "tone": "ok" if worker_alive else "bad"})
    out.append({"name": "Postgres and pgvector", "host": "Supabase", "info": db[2], "status": db[0], "tone": db[1]})
    redis = bool(s.upstash_redis_rest_url and s.upstash_redis_rest_token)
    out.append({"name": "Chat memory", "host": "Upstash Redis" if redis else "In-process fallback",
                "info": "Configured" if redis else "Set UPSTASH_REDIS_REST_URL to share memory across processes",
                "status": "Healthy" if redis else "Fallback", "tone": "ok" if redis else "warn"})
    out.append({"name": "Gemini API", "host": "Google AI Studio",
                "info": "Server key set" if llm.available() else "No server key: answers quote passages verbatim",
                "status": "Configured" if llm.available() else "Not set", "tone": "ok" if llm.available() else "warn"})
    lf = bool(s.langfuse_public_key and s.langfuse_secret_key)
    out.append({"name": "Tracing", "host": "Langfuse", "info": "Sending traces" if lf else "Keys not set",
                "status": "Healthy" if lf else "Off", "tone": "ok" if lf else "muted"})
    return out


@router.get("/overview")
def overview(caller: Caller = Depends(require_admin)):
    now = datetime.now(UTC)
    with service_conn() as c:
        users = c.execute(
            "select u.id, u.email, u.created_at, u.banned_until, u.last_sign_in_at, "
            "(select count(*) from documents d where d.owner_id = u.id and d.status <> 'failed') as docs, "
            "(select coalesce(sum(size_bytes), 0) from documents d where d.owner_id = u.id and d.status <> 'failed') as bytes, "
            "(select coalesce(sum(questions), 0) from usage_daily q where q.owner_id = u.id and q.day > current_date - 7) as q7 "
            "from auth.users u order by bytes desc, u.created_at desc limit 50"
        ).fetchall()
        n_users = c.execute("select count(*) as n, count(*) filter (where created_at > now() - interval '7 days') as week "
                            "from auth.users").fetchone()
        active = c.execute("select count(*) as n from usage_daily where day = current_date").fetchone()["n"]
        docs = c.execute("select count(*) as n, count(*) filter (where created_at > now() - interval '7 days') as week "
                         "from documents where status <> 'failed'").fetchone()
        q_today = c.execute("select coalesce(sum(questions), 0) as n from usage_daily where day = current_date").fetchone()["n"]
        answers = c.execute(
            "select count(*) as n, count(*) filter (where (content ->> 'refused')::boolean) as refused "
            "from messages where role = 'assistant' and created_at > now() - interval '7 days'").fetchone()
        downs = c.execute("select count(*) filter (where value = 'down') as down, count(*) as n from feedback "
                          "where created_at > now() - interval '7 days'").fetchone()
        db_mb = c.execute("select pg_database_size(current_database()) / 1048576.0 as mb").fetchone()["mb"]
        files_gb = c.execute("select coalesce(sum((metadata ->> 'size')::bigint), 0) / 1073741824.0 as gb "
                             "from storage.objects where bucket_id = 'documents'").fetchone()["gb"]
        days = c.execute(
            "select g.day::date as day, coalesce(sum(q.questions), 0) as questions, count(q.owner_id) as active "
            "from generate_series(current_date - 13, current_date, interval '1 day') g(day) "
            "left join usage_daily q on q.day = g.day::date group by g.day order by g.day").fetchall()
        queue = c.execute("select count(*) filter (where status = 'queued') as waiting, "
                          "count(*) filter (where status = 'running') as processing, "
                          "count(*) filter (where status = 'failed' and updated_at > now() - interval '7 days') as failed "
                          "from ingest_jobs").fetchone()
        reasons = c.execute("select error, count(*) as n from documents where status = 'failed' group by error "
                            "order by n desc limit 3").fetchall()
        parse = c.execute("select percentile_cont(0.95) within group (order by parse_seconds) as p95 from documents "
                          "where parse_seconds is not null").fetchone()["p95"]
        evals_ = c.execute("select avg(faithfulness) as f, avg(recall) as r, avg(p95) as p from eval_runs "
                           "where gate in ('passed', 'failed') and finished_at > now() - interval '7 days'").fetchone()
        audit_rows = c.execute("select a.created_at, a.action, a.target, u.email from admin_audit a "
                               "left join auth.users u on u.id = a.actor_id order by a.created_at desc limit 12").fetchall()
        flags = c.execute("select * from app_settings where id = 1").fetchone()

    refused_pct = (answers["refused"] / answers["n"] * 100) if answers["n"] else 0.0
    down_pct = (downs["down"] / downs["n"] * 100) if downs["n"] else 0.0
    services = _service_checks()
    bad = [s for s in services if s["tone"] == "bad"]
    db_pct = db_mb / 500 * 100
    headline = (f"{len(bad)} service{'s' if len(bad) != 1 else ''} down." if bad else "All services up.") + \
        f" Database is at {db_pct:.0f}% of the free limit."
    alerts = []
    if db_pct > 60:
        alerts.append({"title": f"Database at {db_pct:.0f}% of 500 MB", "detail": "Vectors take most of it.",
                       "when": now.strftime("%H:%M"), "tone": "warn"})
    if queue["failed"]:
        alerts.append({"title": f"{queue['failed']} failed ingests this week",
                       "detail": "Retry them from the ingest queue panel.", "when": now.strftime("%H:%M"), "tone": "warn"})
    for s in bad:
        alerts.append({"title": f"{s['name']} is down", "detail": s["info"], "when": now.strftime("%H:%M"), "tone": "bad"})
    if not alerts:
        alerts.append({"title": "No alerts", "detail": "Nothing needs attention.", "when": now.strftime("%H:%M"),
                       "tone": "ok"})

    def status_of(u: dict) -> str:
        if u["banned_until"] and u["banned_until"] > now:
            return "Suspended"
        if u["docs"] >= 20:
            return "At file limit"
        last = u["last_sign_in_at"]
        if last and (now - last).days >= 14:
            return f"Inactive {(now - last).days} d"
        return "Active"

    return {
        "headline": headline,
        "refreshed": now.strftime("%a %d %b, %H:%M UTC") + " · just now",
        "kpis": [
            {"label": "Users", "value": f"{n_users['n']:,}", "delta": f"+{n_users['week']} this week", "tone": "ok"},
            {"label": "Active today", "value": f"{active:,}",
             "delta": f"{(active / n_users['n'] * 100 if n_users['n'] else 0):.0f}% of users", "tone": "muted"},
            {"label": "Documents", "value": f"{docs['n']:,}", "delta": f"+{docs['week']} this week", "tone": "ok"},
            {"label": "Questions today", "value": f"{q_today:,}", "delta": "across all users", "tone": "ok"},
            {"label": "Refused, not found", "value": f"{refused_pct:.1f}%", "delta": "target under 8%",
             "tone": "muted" if refused_pct < 8 else "warn"},
            {"label": "Spend this month", "value": "$0.00", "delta": "all free tiers", "tone": "ok"},
        ],
        "services": services,
        "limits": [
            {"name": "Database", "per": "Supabase", "used": round(db_mb), "cap": 500, "unit": "MB"},
            {"name": "File storage", "per": "Supabase", "used": round(files_gb, 3), "cap": 1, "unit": "GB"},
            {"name": "Questions (≈ Gemini calls ÷ 3)", "per": "today", "used": int(q_today), "cap": 500, "unit": ""},
        ],
        "days": [[str(d["day"].day), int(d["questions"]), int(d["active"])] for d in days],
        "alerts": alerts,
        "users": [
            {"email": mask_email(u["email"]), "id": str(u["id"]), "joined": f"{u['created_at'].day} {u['created_at']:%b}",
             "docs": u["docs"], "storageMb": round(u["bytes"] / 1048576, 1), "q7": int(u["q7"]), "status": status_of(u)}
            for u in users
        ],
        "queue": {
            "waiting": queue["waiting"], "processing": queue["processing"], "failed": queue["failed"],
            "note": (f"p95 parse and index: {parse:.1f} s per file." if parse else "No files processed yet.")
            + (" Failures: " + ", ".join(f"{r['n']} {r['error']}" for r in reasons) + "." if reasons else ""),
        },
        "quality": [
            {"name": "Faithfulness", "value": f"{evals_['f']:.2f}" if evals_["f"] is not None else "–", "tone": "ok"},
            {"name": "Context recall", "value": f"{evals_['r']:.2f}" if evals_["r"] is not None else "–", "tone": "ok"},
            {"name": "Not helpful ratings, 7 d", "value": f"{down_pct:.1f}%", "tone": "ok" if down_pct < 10 else "warn"},
            {"name": "p95 answer time", "value": f"{evals_['p']:.1f} s" if evals_["p"] is not None else "–",
             "tone": "ok"},
        ],
        "audit": [
            {"when": f"{a['created_at'].day} {a['created_at']:%b %H:%M}", "what": f"{a['action']}"
             + (f" {a['target']}" if a["target"] else ""),
             "who": "you" if a["email"] == caller.email else mask_email(a["email"] or "")} for a in audit_rows
        ],
        "flags": {"signupsPaused": flags["signups_paused"], "readOnly": flags["read_only"],
                  "announcement": flags["announcement"]},
    }


def _uid(v: str) -> str:
    try:
        return str(uuid.UUID(v))
    except ValueError as e:
        raise HTTPException(404, "User not found") from e


def _auth_admin(method: str, path: str, json: dict) -> None:
    s = get_settings()
    if not s.supabase_service_role_key:
        raise HTTPException(503, "SUPABASE_SERVICE_ROLE_KEY is not set")
    r = httpx.request(method, f"{s.supabase_url.rstrip('/')}/auth/v1/admin/{path}", json=json, timeout=15,
                      headers={"Authorization": f"Bearer {s.supabase_service_role_key}",
                               "apikey": s.supabase_service_role_key})
    if r.status_code >= 300:
        raise HTTPException(502, "Supabase Auth refused the change")


class ReasonIn(BaseModel):
    reason: str = ""


@router.post("/users/{uid}/suspend")
def suspend(uid: str, body: ReasonIn, caller: Caller = Depends(require_admin)):
    uid = _uid(uid)
    if uid == caller.user_id:
        raise HTTPException(400, "You can't suspend yourself")
    _auth_admin("PUT", f"users/{uid}", {"ban_duration": "876000h"})
    with service_conn() as c:
        audit(c, caller.user_id, f"Suspended {uid[:8]}", body.reason, {"user": uid})
    return {"ok": True}


@router.post("/users/{uid}/restore")
def restore(uid: str, caller: Caller = Depends(require_admin)):
    uid = _uid(uid)
    _auth_admin("PUT", f"users/{uid}", {"ban_duration": "none"})
    with service_conn() as c:
        audit(c, caller.user_id, f"Restored {uid[:8]}", "", {"user": uid})
    return {"ok": True}


class QuotaIn(BaseModel):
    extra_files: int = 0
    extra_storage_mb: int = 0
    extra_questions: int = 0
    days: int = 7


@router.post("/users/{uid}/quota")
def raise_quota(uid: str, body: QuotaIn, caller: Caller = Depends(require_admin)):
    uid = _uid(uid)
    if not 1 <= body.days <= 90:
        raise HTTPException(400, "1 to 90 days")
    until = datetime.now(UTC) + timedelta(days=body.days)
    with service_conn() as c:
        c.execute(
            "insert into quota_overrides (owner_id, extra_files, extra_storage_mb, extra_questions, until) "
            "values (%s, %s, %s, %s, %s) on conflict (owner_id) do update set extra_files = excluded.extra_files, "
            "extra_storage_mb = excluded.extra_storage_mb, extra_questions = excluded.extra_questions, until = excluded.until",
            (uid, body.extra_files, body.extra_storage_mb, body.extra_questions, until))
        audit(c, caller.user_id, f"Raised quota for {uid[:8]} for {body.days} days", "", body.model_dump())
    return {"ok": True}


@router.post("/ingest/retry")
def retry_failed(caller: Caller = Depends(require_admin)):
    """Requeue failed jobs whose file is still in this process's hand-off cache; others need a re-upload."""
    from .. import storage

    with service_conn() as c:
        rows = c.execute("select j.id, j.document_id from ingest_jobs j join documents d on d.id = j.document_id "
                         "where j.status = 'failed' and d.status = 'failed'").fetchall()
        ok = [r for r in rows if storage.peek_for_worker(str(r["document_id"])) is not None]
        for r in ok:
            c.execute("update ingest_jobs set status = 'queued', attempts = 0, error = null where id = %s", (r["id"],))
            c.execute("update documents set status = 'queued', error = null where id = %s", (r["document_id"],))
        audit(c, caller.user_id, f"Retried {len(ok)} failed ingests", "", {"found": len(rows)})
    runner.wake()
    return {"retried": len(ok), "needReupload": len(rows) - len(ok)}


class FlagIn(BaseModel):
    value: bool


@router.post("/flags/{flag}")
def set_flag(flag: str, body: FlagIn, caller: Caller = Depends(require_admin)):
    col = {"signupsPaused": "signups_paused", "readOnly": "read_only"}.get(flag)
    if not col:
        raise HTTPException(404, "Not found")
    with service_conn() as c:
        c.execute(f"update app_settings set {col} = %s, updated_at = now() where id = 1", (body.value,))
        label = {"signups_paused": "sign-ups", "read_only": "read-only mode"}[col]
        verb = ("Paused " if body.value else "Resumed ") if col == "signups_paused" else ("Turned on " if body.value else "Turned off ")
        audit(c, caller.user_id, verb + label)
    return {"ok": True}


class AnnounceIn(BaseModel):
    text: str | None = None


@router.post("/announcement")
def announcement(body: AnnounceIn, caller: Caller = Depends(require_admin)):
    text = (body.text or "").strip()[:200] or None
    with service_conn() as c:
        c.execute("update app_settings set announcement = %s, updated_at = now() where id = 1", (text,))
        audit(c, caller.user_id, f'Posted announcement: "{text}"' if text else "Cleared the announcement")
    return {"ok": True}

