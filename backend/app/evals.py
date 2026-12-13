"""Eval runs over the user's golden set, in a background thread, paced like every LLM call.

Metrics per question:
- recall: share of the expected sources (document names) the answer cited
- faithfulness: LLM judge (does each sentence follow from its sources?) or, offline,
  1.0 when the post-check passed untouched and 0.8 when it trimmed text
- relevance: LLM judge against the reference, or offline token overlap with the reference
- refusal correctness: questions with no expected sources must be refused
Run level: means, p95 latency, mean cost, and the gate against the user's thresholds."""

from __future__ import annotations

import logging
import re
import statistics
import threading
import time

from psycopg.types.json import Jsonb

from . import llm, usersettings
from .agent import pipeline
from .db import owner_claims, user_conn

log = logging.getLogger("proofed.evals")
_running: set[str] = set()


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def recall(expected: list[str], cited: list[str]) -> float:
    if not expected:
        return 1.0
    hits = sum(1 for e in expected if any(_norm(e) in _norm(c) or _norm(c) in _norm(e) for c in cited))
    return hits / len(expected)


def overlap(a: str, b: str) -> float:
    ta, tb = set(pipeline.terms(a)), set(pipeline.terms(b))
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(tb)


def judge(question: str, answer: str, reference: str, sources: str, api_key: str | None) -> tuple[float, float, float]:
    """Returns (faithfulness, relevance, cost)."""
    r = llm.generate(
        "Score an answer. faithfulness: share of its claims supported by the sources (0..1). relevance: how well it "
        "answers the question compared with the reference answer (0..1). Reply JSON "
        '{"faithfulness": x, "relevance": y}.\n\n'
        f"Question: {question}\nReference: {reference}\nAnswer: {answer}\nSources:\n{sources[:4000]}",
        api_key=api_key, json_mode=True, max_tokens=60,
    )
    j = llm.parse_json(r.text)
    return float(j.get("faithfulness", 0)), float(j.get("relevance", 0)), r.cost


def p95(values: list[float]) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    return s[min(len(s) - 1, int(round(0.95 * (len(s) - 1))))]


def execute(owner: str, run_id: str) -> None:
    claims = owner_claims(owner)
    with user_conn(claims) as conn:
        golden = conn.execute("select id, question, reference, sources from golden_questions order by n").fetchall()
        prof = usersettings.profile(conn)
        thresholds = usersettings.thresholds(conn)
        api_key = usersettings.gemini_key(conn)
        conn.execute("update eval_runs set progress_total = %s, profile_version = %s where id = %s",
                     (len(golden), prof["version"], run_id))
    rows: list[dict] = []
    latencies: list[float] = []
    costs: list[float] = []
    for i, g in enumerate(golden):
        with user_conn(claims) as conn:
            state = conn.execute("select gate from eval_runs where id = %s", (run_id,)).fetchone()
            if not state or state["gate"] != "running":
                return  # cancelled or deleted
            t0 = time.monotonic()
            res = pipeline.run(conn, owner, g["question"], [], prof, api_key)
            secs = time.monotonic() - t0
            m = res.message
            cited = [c["docName"] for c in m.get("citations", [])]
            answer = " ".join(p.get("text", "") for para in m.get("paragraphs", []) for p in para
                              if p.get("kind") != "cite")
            expect_refusal = not g["sources"]
            refused = bool(m.get("refused"))
            cost = res.trace.cost if res.trace else 0.0
            if expect_refusal:
                rec = 1.0 if refused else 0.0
                faith: float | str = 1.0 if refused else 0.0
                rel = 1.0 if refused else 0.0
            elif refused:
                rec, faith, rel = 0.0, "refused", 0.0
            else:
                rec = recall(g["sources"], cited)
                if llm.available(api_key):
                    try:
                        srcs = "\n".join(c.get("text", "")[:800] for c in m.get("citations", []))
                        faith, rel, jc = judge(g["question"], answer, g["reference"], srcs, api_key)
                        cost += jc
                    except Exception:
                        faith, rel = (1.0 if m.get("faithfulness") == "passed" else 0.8), overlap(answer, g["reference"])
                else:
                    faith = 1.0 if m.get("faithfulness") == "passed" else 0.8
                    rel = min(1.0, overlap(answer, g["reference"]) * 1.25) if g["reference"] else 1.0
            latencies.append(secs)
            costs.append(cost)
            row = {
                "question": g["question"],
                "recall": round(rec, 2),
                "faithful": faith if isinstance(faith, str) else round(faith, 2),
                "relevance": round(rel, 2),
                "hops": m.get("trace", {}).get("hops", 0),
                "seconds": round(secs, 2),
                "refused": refused,
            }
            rows.append(row)
            conn.execute(
                "update golden_questions set last_score = %s where id = %s",
                (Jsonb("refused" if refused and not expect_refusal else round(rec, 2)), g["id"]),
            )
            conn.execute("update eval_runs set progress_done = %s, per_question = %s where id = %s",
                         (i + 1, Jsonb(rows), run_id))

    def mean(key: str) -> float:
        vals = [r[key] if isinstance(r[key], int | float) else 0.0 for r in rows]
        return round(statistics.fmean(vals), 3) if vals else 0.0

    faithfulness, relevance, rec = mean("faithful"), mean("relevance"), mean("recall")
    p = round(p95(latencies), 2)
    cost = round(statistics.fmean(costs), 5) if costs else 0.0
    failed = []
    if faithfulness < thresholds["faithfulness"]:
        failed.append(f"faithfulness {faithfulness:.2f} < {thresholds['faithfulness']:.2f}")
    if relevance < thresholds["relevance"]:
        failed.append(f"relevance {relevance:.2f} < {thresholds['relevance']:.2f}")
    if rec < thresholds["recall"]:
        failed.append(f"recall {rec:.2f} < {thresholds['recall']:.2f}")
    if p > thresholds["p95"]:
        failed.append(f"p95 {p:.1f} s > {thresholds['p95']:.1f} s")
    if cost > thresholds["cost"]:
        failed.append(f"cost ${cost:.4f} > ${thresholds['cost']:.4f}")
    with user_conn(claims) as conn:
        conn.execute(
            "update eval_runs set faithfulness = %s, relevance = %s, recall = %s, p95 = %s, cost = %s, gate = %s, "
            "failed_on = %s, finished_at = now() where id = %s and gate = 'running'",
            (faithfulness, relevance, rec, p, cost, "failed" if failed else "passed", "; ".join(failed) or None, run_id),
        )
        conn.execute("update profiles set setup = setup || '{\"ranEval\": true}' where owner_id = %s", (owner,))


def start(owner: str, run_id: str) -> None:
    def work() -> None:
        _running.add(run_id)
        try:
            execute(owner, run_id)
        except Exception:
            log.exception("eval run %s failed", run_id)
            with user_conn(owner_claims(owner)) as conn:
                conn.execute("update eval_runs set gate = 'failed', failed_on = 'run error', finished_at = now() "
                             "where id = %s and gate = 'running'", (run_id,))
        finally:
            _running.discard(run_id)

    threading.Thread(target=work, name=f"eval-{run_id[:8]}", daemon=True).start()
