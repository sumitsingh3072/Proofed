"""Chat sessions, asking, feedback and suggested questions."""

from __future__ import annotations

import re
import uuid

from fastapi import APIRouter, Depends, HTTPException
from psycopg import Connection
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from .. import kv, usersettings
from ..agent import pipeline
from ..auth import Caller, current_user
from .common import conn_for, relative_day
from .me import effective_limits, mark

router = APIRouter()
MEMORY_TURNS = 8


def _uuid(v: str, what: str = "Chat") -> str:
    try:
        return str(uuid.UUID(v))
    except ValueError as e:
        raise HTTPException(404, f"{what} not found") from e


def msg_out(r: dict) -> dict:
    content = dict(r["content"])
    content["id"] = str(r["id"])
    content["role"] = r["role"]
    return content


def session_out(conn: Connection, s: dict, with_messages: bool = True) -> dict:
    out = {"id": str(s["id"]), "title": s["title"], "updated": relative_day(s["updated_at"]), "messages": []}
    if with_messages:
        rows = conn.execute(
            "select m.id, m.role, m.content, f.value as feedback from messages m "
            "left join feedback f on f.message_id = m.id where m.session_id = %s order by m.created_at", (s["id"],)
        ).fetchall()
        msgs = []
        for r in rows:
            m = msg_out(r)
            if r["feedback"]:
                m["feedback"] = r["feedback"]
            msgs.append(m)
        out["messages"] = msgs
    return out


@router.get("/sessions")
def sessions(conn: Connection = Depends(conn_for)):
    rows = conn.execute("select * from chat_sessions order by updated_at desc limit 50").fetchall()
    return [session_out(conn, s) for s in rows]


class NewSession(BaseModel):
    title: str


@router.post("/sessions")
def new_session(body: NewSession, _: Caller = Depends(current_user), conn: Connection = Depends(conn_for)):
    t = body.title.strip() or "New question"
    title = t if len(t) <= 48 else t[:46] + "…"
    s = conn.execute("insert into chat_sessions (title) values (%s) returning *", (title,)).fetchone()
    return session_out(conn, s, with_messages=False)


@router.get("/sessions/{sid}")
def get_session(sid: str, conn: Connection = Depends(conn_for)):
    s = conn.execute("select * from chat_sessions where id = %s", (_uuid(sid),)).fetchone()
    if not s:
        raise HTTPException(404, "Chat not found")
    return session_out(conn, s)


@router.delete("/sessions/{sid}")
def delete_session(sid: str, caller: Caller = Depends(current_user), conn: Connection = Depends(conn_for)):
    conn.execute("delete from chat_sessions where id = %s", (_uuid(sid),))
    kv.delete(f"chat:{caller.user_id}:{sid}")
    return {"ok": True}


class AskIn(BaseModel):
    question: str
    doc_type: str | None = None


def scope_ids(conn: Connection, doc_type: str | None) -> tuple[list[str] | None, int, int]:
    rows = conn.execute("select id, type from documents where status = 'ready'").fetchall()
    total = len(rows)
    if not doc_type or doc_type == "Any":
        return None, total, total
    ids = [str(r["id"]) for r in rows if r["type"] == doc_type]
    return ids, len(ids), total


@router.get("/scope")
def scope(doc_type: str | None = None, conn: Connection = Depends(conn_for)):
    _, n, total = scope_ids(conn, doc_type)
    return {"inScope": n, "total": total}


def history(conn: Connection, user_id: str, sid: str) -> list[dict]:
    mem = kv.get_json(f"chat:{user_id}:{sid}")
    if mem:
        return mem["turns"]
    rows = conn.execute(
        "select role, content from messages where session_id = %s order by created_at desc limit %s",
        (sid, MEMORY_TURNS * 2),
    ).fetchall()
    turns = []
    for r in reversed(rows):
        c = r["content"]
        text = c.get("text") or " ".join(
            p.get("text", "") for para in c.get("paragraphs", []) for p in para if p.get("kind") != "cite"
        )
        turns.append({"role": r["role"], "text": text})
    return turns


def remember(user_id: str, sid: str, turns: list[dict]) -> None:
    kept = turns[-MEMORY_TURNS * 2 :]
    older = turns[: -MEMORY_TURNS * 2]
    summary = "; ".join(t["text"][:80] for t in older if t["role"] == "user")
    kv.set_json(f"chat:{user_id}:{sid}", {"turns": kept, "summary": summary})


@router.post("/sessions/{sid}/ask")
def ask(sid: str, body: AskIn, caller: Caller = Depends(current_user), conn: Connection = Depends(conn_for)):
    sid = _uuid(sid)
    question = re.sub(r"\s+", " ", body.question).strip()
    if not question:
        raise HTTPException(400, "Type a question first")
    if len(question) > 1000:
        raise HTTPException(400, "Keep questions under 1,000 characters")
    s = conn.execute("select id from chat_sessions where id = %s", (sid,)).fetchone()
    if not s:
        raise HTTPException(404, "Chat not found")
    lim = effective_limits(conn)
    used = conn.execute("select public.bump_question_count() as n").fetchone()["n"]
    if used > lim["questionsPerDay"]:
        raise HTTPException(429, f"You've used today's {lim['questionsPerDay']} questions. They reset at midnight UTC.")

    turns = history(conn, caller.user_id, sid)
    doc_ids, _, _ = scope_ids(conn, body.doc_type)
    prof = usersettings.profile(conn)
    api_key = usersettings.gemini_key(conn)
    user_row = conn.execute(
        "insert into messages (session_id, role, content) values (%s, 'user', %s) returning id, role, content",
        (sid, Jsonb({"text": question})),
    ).fetchone()
    if doc_ids == []:
        result_msg = pipeline.refusal(pipeline.Trace("question", caller.user_id, question),
                                      ["No documents match the filter"], 0, 0, False)
    else:
        result_msg = pipeline.run(conn, caller.user_id, question, turns, prof, api_key, doc_ids).message
    a_row = conn.execute(
        "insert into messages (session_id, role, content) values (%s, 'assistant', %s) returning id, role, content",
        (sid, Jsonb(result_msg)),
    ).fetchone()
    conn.execute("update chat_sessions set updated_at = now() where id = %s", (sid,))
    mark(conn, caller.user_id, "asked")
    answer_text = " ".join(
        p.get("text", "") for para in result_msg.get("paragraphs", []) for p in para if p.get("kind") != "cite"
    )
    remember(caller.user_id, sid, turns + [{"role": "user", "text": question}, {"role": "assistant", "text": answer_text}])
    return {"user": msg_out(user_row), "assistant": msg_out(a_row)}


class FeedbackIn(BaseModel):
    value: str
    comment: str = ""


@router.post("/messages/{mid}/feedback")
def feedback(mid: str, body: FeedbackIn, caller: Caller = Depends(current_user), conn: Connection = Depends(conn_for)):
    if body.value not in ("up", "down"):
        raise HTTPException(400, "Use up or down")
    m = conn.execute("select id, session_id, created_at from messages where id = %s and role = 'assistant'",
                     (_uuid(mid, "Message"),)).fetchone()
    if not m:
        raise HTTPException(404, "Message not found")
    q = conn.execute(
        "select content from messages where session_id = %s and role = 'user' and created_at < %s "
        "order by created_at desc limit 1", (m["session_id"], m["created_at"])
    ).fetchone()
    question = q["content"].get("text", "") if q else ""
    conn.execute(
        "insert into feedback (message_id, value, comment, question) values (%s, %s, %s, %s) "
        "on conflict (message_id) do update set value = excluded.value, comment = excluded.comment, dismissed = false",
        (m["id"], body.value, body.comment.strip()[:500] or ("Not helpful" if body.value == "down" else ""), question),
    )
    mark(conn, caller.user_id, "rated")
    return {"ok": True}


@router.get("/suggestions")
def suggestions(conn: Connection = Depends(conn_for)):
    """Starter questions written from the user's own documents (headings and clause titles)."""
    docs = conn.execute(
        "select id, name, outline from documents where status = 'ready' order by created_at limit 6"
    ).fetchall()
    out: list[dict] = []
    topics = {
        "renew": "Does {d} renew automatically, and how much notice is needed to cancel?",
        "terminat": "Who can terminate {d}, and on what grounds?",
        "payment": "What are the payment terms in {d}?",
        "fee": "What fees does {d} set out?",
        "uptime": "What uptime does {d} guarantee, and what credit applies below it?",
        "service level": "What service levels does {d} promise?",
        "liabilit": "How is liability capped in {d}?",
        "confidential": "What does {d} say about confidentiality?",
        "data": "How does {d} handle personal data?",
        "leave": "How much leave does {d} allow?",
        "summary": "What are the key points of {d}?",
    }
    for d in docs:
        titles = " ".join(o.get("title", "") for o in (d["outline"] or [])).lower()
        for key, tmpl in topics.items():
            if key in titles:
                out.append({"q": tmpl.format(d=d["name"]), "from": d["name"]})
                break
        else:
            out.append({"q": f"What are the key points of {d['name']}?", "from": d["name"]})
    if len(docs) >= 2:
        out.append({"q": f"Compare {docs[0]['name']} and {docs[1]['name']}: what are the main differences?",
                    "from": f"{docs[0]['name']}, {docs[1]['name']}"})
    return out[:4]
