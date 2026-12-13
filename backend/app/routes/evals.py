"""Golden set, feedback inbox, eval runs and run compare."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from psycopg import Connection
from pydantic import BaseModel

from .. import evals
from ..auth import Caller
from .common import conn_for, relative_day, writable

router = APIRouter()


def _uuid(v: str) -> str:
    try:
        return str(uuid.UUID(v))
    except ValueError as e:
        raise HTTPException(404, "Not found") from e


def golden_out(r: dict) -> dict:
    return {"id": str(r["id"]), "n": r["n"], "question": r["question"], "reference": r["reference"],
            "sources": r["sources"], "lastScore": r["last_score"]}


@router.get("/golden")
def golden(conn: Connection = Depends(conn_for)):
    return [golden_out(r) for r in conn.execute("select * from golden_questions order by n").fetchall()]


class GoldenIn(BaseModel):
    question: str
    reference: str = ""
    sources: list[str] = []
    feedback_id: str | None = None


@router.post("/golden")
def add_golden(body: GoldenIn, _: Caller = Depends(writable), conn: Connection = Depends(conn_for)):
    if not body.question.strip():
        raise HTTPException(400, "Write the question first")
    n = conn.execute("select coalesce(max(n), 0) + 1 as n from golden_questions").fetchone()["n"]
    r = conn.execute(
        "insert into golden_questions (n, question, reference, sources) values (%s, %s, %s, %s) returning *",
        (n, body.question.strip(), body.reference.strip(), [s.strip() for s in body.sources if s.strip()]),
    ).fetchone()
    if body.feedback_id:
        conn.execute("update feedback set dismissed = true where id = %s", (_uuid(body.feedback_id),))
    return golden_out(r)


@router.delete("/golden/{gid}")
def remove_golden(gid: str, _: Caller = Depends(writable), conn: Connection = Depends(conn_for)):
    conn.execute("delete from golden_questions where id = %s", (_uuid(gid),))
    return {"ok": True}


@router.get("/feedback")
def inbox(conn: Connection = Depends(conn_for)):
    rows = conn.execute(
        "select id, question, comment, created_at from feedback where value = 'down' and not dismissed "
        "order by created_at desc"
    ).fetchall()
    return [{"id": str(r["id"]), "question": r["question"], "comment": r["comment"],
             "when": f"You · {relative_day(r['created_at']).lower()}"} for r in rows]


@router.post("/feedback/{fid}/dismiss")
def dismiss(fid: str, conn: Connection = Depends(conn_for)):
    conn.execute("update feedback set dismissed = true where id = %s", (_uuid(fid),))
    return {"ok": True}


def run_out(r: dict) -> dict:
    out = {
        "id": str(r["id"]), "n": r["n"], "when": relative_day(r["created_at"]), "change": r["change"],
        "commit": r["commit_sha"], "faithfulness": round(r["faithfulness"], 2), "relevance": round(r["relevance"], 2),
        "recall": round(r["recall"], 2), "p95": round(r["p95"], 1), "cost": round(r["cost"], 4), "gate": r["gate"],
        "profileVersion": r["profile_version"],
    }
    if r["failed_on"]:
        out["failedOn"] = r["failed_on"]
    if r["gate"] == "running":
        out["progress"] = [r["progress_done"], max(r["progress_total"], 1)]
    return out


@router.get("/runs")
def runs(conn: Connection = Depends(conn_for)):
    rows = conn.execute("select * from eval_runs where gate <> 'cancelled' order by n desc limit 30").fetchall()
    return [run_out(r) for r in rows]


class RunIn(BaseModel):
    change: str = ""


@router.post("/runs")
def start_run(body: RunIn, tasks: BackgroundTasks, caller: Caller = Depends(writable),
              conn: Connection = Depends(conn_for)):
    if conn.execute("select 1 from eval_runs where gate = 'running'").fetchone():
        raise HTTPException(409, "A run is already in progress. Cancel it or wait for it to finish.")
    total = conn.execute("select count(*) as n from golden_questions").fetchone()["n"]
    if total == 0:
        raise HTTPException(400, "Add at least one golden question first.")
    n = conn.execute("select coalesce(max(n), 0) + 1 as n from eval_runs").fetchone()["n"]
    from ..config import get_settings

    r = conn.execute(
        "insert into eval_runs (n, change, commit_sha, progress_total) values (%s, %s, %s, %s) returning *",
        (n, body.change.strip()[:120] or "Manual run", get_settings().commit_sha, total),
    ).fetchone()
    # Background tasks run after this request's transaction commits, so the thread sees the row.
    tasks.add_task(evals.start, caller.user_id, str(r["id"]))
    return run_out(r)


@router.post("/runs/{rid}/cancel")
def cancel_run(rid: str, conn: Connection = Depends(conn_for)):
    conn.execute("update eval_runs set gate = 'cancelled', finished_at = now() where id = %s and gate = 'running'",
                 (_uuid(rid),))
    return {"ok": True}


@router.get("/runs/compare")
def compare(a: str, b: str, conn: Connection = Depends(conn_for)):
    ra = conn.execute("select * from eval_runs where id = %s", (_uuid(a),)).fetchone()
    rb = conn.execute("select * from eval_runs where id = %s", (_uuid(b),)).fetchone()
    if not ra or not rb:
        raise HTTPException(404, "Run not found")
    before = {q["question"]: q for q in ra["per_question"]}
    rows = []
    for q in rb["per_question"]:
        p = before.get(q["question"])
        if not p:
            continue
        fa, fb = p["faithful"], q["faithful"]
        fa_n = fa if isinstance(fa, int | float) else 0
        regressed = q["recall"] < p["recall"] - 0.05 or (isinstance(fb, str) and not isinstance(fa, str)) or (
            isinstance(fb, int | float) and fb < fa_n - 0.05
        )
        rows.append({"question": q["question"], "recall": [p["recall"], q["recall"]],
                     "faithful": [fa_n, fb], "hops": q["hops"], "regressed": bool(regressed)})
    return {"a": run_out(ra), "b": run_out(rb), "rows": rows}
