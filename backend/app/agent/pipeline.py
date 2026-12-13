"""The agent: rewrite → retrieve → check evidence → search again for what's missing
(max hops from the profile) → prefer newest versions → answer with citations → post-check.

Rule: an answer may cite only chunks retrieved in this request. Unsupported sentences
are removed; with no supporting evidence the agent refuses instead of guessing.

With a Gemini key the rewrite, evidence check and answer use the LLM. Without one,
the same loop runs with heuristics and an extractive answer (sentences quoted from
the passages), so the app works and tests run offline."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date

from psycopg import Connection

from .. import llm, models
from ..retrieval.search import Candidate, retrieve
from ..tracing import Trace

REFUSAL_TEXT = (
    "I couldn't find this in your documents, so I won't guess. Try rephrasing, widen the collection filter, "
    "or upload the document that covers it."
)
STOP = set(
    "a an the of to in on for and or is are was were be been do does did what which who whom how much many when where "
    "why with by from at as it its this that these those we our us you your they their them i me my there any each "
    "every all both can could would should will shall may might must have has had not no than then about into over "
    "under between per if else also just tell give show say says said".split()
)
CROSS = re.compile(r"\b(compare|comparison|each|every|all|both|across|differ|difference|versus|vs\.?|which (?:of )?"
                   r"(?:the )?(?:contracts|documents|vendors|agreements|policies|files))\b", re.I)
FOLLOW = re.compile(r"^(and |what about|how about|why|so |then )|\b(it|that|they|them|those|this one|same)\b", re.I)
VALUE = re.compile(r"(\$\s?[\d,.]+|\d+(?:\.\d+)?\s?%|\b\d+\s*\(?\w*\)?\s*(?:business\s+)?(?:days?|months?|years?|hours?|weeks?)\b)",
                   re.I)


UNIT = r"(?:business\s+)?(?:days?|months?|years?|hours?|weeks?)"
_VALUES = re.compile(
    r"\$\s?[\d,.]+|\d+(?:\.\d+)?\s?%|[a-z-]*\s*\((\d+)\)\s*(" + UNIT + r")\b|\b(\d+)\s*(" + UNIT + r")\b", re.I
)
GENERIC_NAME = set("agreement contract order form amendment msa policy document schedule statement terms master services "
                   "service the of and v1 v2 v3 final draft signed copy".split())


def values_in(text: str) -> list[str]:
    """Amounts and durations in a sentence, normalised: "ninety (90) days" -> "90 days"."""
    out = []
    for m in _VALUES.finditer(text):
        if m.group(1):
            out.append(f"{m.group(1)} {m.group(2).lower()}")
        elif m.group(3):
            out.append(f"{m.group(3)} {m.group(4).lower()}")
        else:
            out.append(m.group(0).strip())
    return out


def stated_value(sentence: str, newest: bool) -> str | None:
    """The value a sentence sets. In "changed from 90 days to 60 days" the newest value is the last one."""
    vals = values_in(sentence)
    if not vals:
        return None
    if newest and len(vals) > 1 and re.search(r"\bto\b", sentence, re.I):
        return vals[-1]
    return vals[0]


def name_terms(name: str) -> set[str]:
    return {w for w in terms(name) if w not in GENERIC_NAME and not w.isdigit()}


def min_score() -> float:
    """Evidence threshold on the 0..1 rerank score; differs by reranker."""
    return 0.02 if type(models.reranker()).__name__ == "CrossEncoderReranker" else 0.12


def terms(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in STOP and len(w) > 1]


def sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.;!?])\s+(?=[A-Z(\d])|\n+", text)
    return [p.strip() for p in parts if len(p.strip()) > 3]


def best_sentence(text: str, query: str) -> str:
    q = set(terms(query))
    best, score = "", -1.0
    for s in sentences(text):
        st = set(terms(s))
        sc = len(q & st) + (0.5 if VALUE.search(s) else 0) - len(s) / 2000
        if sc > score:
            best, score = s, sc
    return best or text[:240]


def fmt_date(d) -> str:
    if isinstance(d, date):
        return f"{d.day} {d.strftime('%b %Y')}"
    return "undated"


@dataclass
class AgentResult:
    message: dict
    kept: list[Candidate] = field(default_factory=list)
    trace: Trace | None = None


# ---------- rewrite ----------

def rewrite(question: str, history: list[dict], api_key: str | None, trace: Trace) -> str:
    if not history:
        return question
    if llm.available(api_key):
        convo = "\n".join(f"{h['role']}: {h['text'][:400]}" for h in history[-8:])
        try:
            r = llm.generate(
                "Rewrite the last question so it stands alone, using the conversation for context. "
                'Reply JSON {"query": "..."}.\n\n' + convo + f"\nuser: {question}",
                api_key=api_key, json_mode=True, max_tokens=120,
            )
            trace.add_llm(r)
            q = llm.parse_json(r.text).get("query")
            if q:
                return q
        except Exception:
            pass
    if FOLLOW.search(question) or len(terms(question)) <= 3:
        prev = next((h["text"] for h in reversed(history) if h["role"] == "user"), "")
        return f"{question} ({prev})" if prev else question
    return question


# ---------- evidence check ----------

def llm_missing(question: str, kept: list[Candidate], api_key: str | None, trace: Trace) -> str | None:
    passages = "\n\n".join(f"[{i + 1}] {c.doc_name}, {c.where}: {c.text[:600]}" for i, c in enumerate(kept))
    try:
        r = llm.generate(
            "Do these passages contain everything needed to answer the question? Reply JSON "
            '{"enough": true|false, "search_for": "a short search query for what is missing, or empty"}.\n\n'
            f"Question: {question}\n\n{passages}",
            api_key=api_key, json_mode=True, max_tokens=80,
        )
        trace.add_llm(r)
        j = llm.parse_json(r.text)
        if j.get("enough"):
            return None
        return (j.get("search_for") or "").strip() or None
    except Exception:
        return None


# ---------- versions ----------

def newest_versions(conn: Connection, kept: list[Candidate], query: str, profile: dict) -> tuple[list[Candidate], dict | None]:
    """For kept chunks from a replaced document, fetch the matching clause from the newest version."""
    note = None
    extra: list[Candidate] = []
    seen_docs = {c.document_id for c in kept}
    for c in list(kept):
        newest_id = None
        cur = c.document_id
        for _ in range(10):
            row = conn.execute("select id from documents where supersedes_id = %s and status = 'ready' limit 1",
                               (cur,)).fetchone()
            if not row:
                break
            cur = newest_id = str(row["id"])
        if not newest_id:
            continue
        c.meta["version"] = "replaced"
        if newest_id in seen_docs:
            match = next((k for k in kept if k.document_id == newest_id), None)
        else:
            got = retrieve(conn, query, profile, doc_ids=[newest_id], keep=1)
            match = got[0] if got else None
            if match:
                extra.append(match)
                seen_docs.add(newest_id)
        if match and note is None:
            match.meta["version"] = "newest"
            old_s, new_s = best_sentence(c.text, query), best_sentence(match.text, query)
            ov, nv = stated_value(old_s, newest=False), stated_value(new_s, newest=True)
            note = {
                "old": c,
                "new": match,
                "oldValue": ov or old_s[:80],
                "newValue": nv or new_s[:80],
            }
        elif match:
            match.meta["version"] = "newest"
    return kept + extra, note


# ---------- answer ----------

SYSTEM = (
    "You answer questions using ONLY the numbered sources. Every sentence that states a fact must end with the "
    "source markers it relies on, like [1] or [1][3]. Never cite a number that isn't listed. Bold key names and "
    "values with **double asterisks**. If a source is marked REPLACED and a NEWEST version covers the same point, "
    "give the newest value and mention the change. Be concise: 1 to 3 short paragraphs. If the sources do not "
    "answer the question, reply exactly NOT_FOUND."
)


def llm_answer(question: str, cands: list[Candidate], api_key: str | None, trace: Trace) -> str:
    src = []
    for i, c in enumerate(cands, start=1):
        tag = {"replaced": " (REPLACED by a newer version)", "newest": " (NEWEST version)"}.get(c.meta.get("version", ""), "")
        src.append(f"[{i}] {c.doc_name}, dated {fmt_date(c.doc_date)}, p. {c.page}, {c.where}{tag}\n{c.text[:1500]}")
    r = llm.generate(f"Sources:\n\n{chr(10).join(src)}\n\nQuestion: {question}", system=SYSTEM, api_key=api_key,
                     max_tokens=700)
    trace.add_llm(r)
    return r.text.strip()


def extractive_answer(question: str, cands: list[Candidate], note: dict | None) -> str:
    lines = []
    per_doc: dict[str, int] = {}
    top = max((c.rerank for c in cands), default=0.0)
    # When the question names documents ("the Halcyon contract"), answer only from those.
    q = set(terms(question))
    named = {c.document_id for c in cands if name_terms(c.doc_name) & q}
    for i, c in enumerate(cands, start=1):
        if c.meta.get("version") == "replaced" and note:
            continue
        if named and c.document_id not in named and not CROSS.search(question):
            continue
        # Several passages from one document only when they score close to the best one.
        if per_doc.get(c.document_id, 0) >= 2 or (per_doc.get(c.document_id) and c.rerank < 0.5 * top):
            continue
        per_doc[c.document_id] = per_doc.get(c.document_id, 0) + 1
        s = best_sentence(c.text, question).rstrip(" .;")
        lines.append(f"**{c.doc_name}** ({c.where}): {s}. [{i}]")
        if len(lines) >= 4:
            break
    if note:
        old_n = cands.index(note["old"]) + 1
        new_n = cands.index(note["new"]) + 1
        lines.append(
            f"The newer **{note['new'].doc_name}** changes this from {note['oldValue']} [{old_n}] to "
            f"**{note['newValue']}** [{new_n}]."
        )
    return "\n\n".join(lines)


def post_check(text: str, n_sources: int) -> tuple[list[str], bool]:
    """Keep sentences backed by a valid citation; drop invalid markers and uncited factual claims.
    Returns (paragraphs, trimmed)."""
    trimmed = False
    paras = []
    for para in re.split(r"\n\s*\n", text.strip()):
        kept = []
        for s in re.split(r"(?<=[.!?])\s+(?=[A-Z*])", para.strip()):
            refs = [int(x) for x in re.findall(r"\[(\d+)\]", s)]
            valid = [r for r in refs if 1 <= r <= n_sources]
            if refs and not valid:
                trimmed = True
                continue
            if len(valid) != len(refs):
                s = re.sub(r"\[(\d+)\]", lambda m: m.group(0) if 1 <= int(m.group(1)) <= n_sources else "", s)
                trimmed = True
            if not valid and re.search(r"\d", s):
                trimmed = True  # an uncited number is an unsupported claim
                continue
            kept.append(s)
        if kept:
            paras.append(" ".join(kept))
    return paras, trimmed


def to_parts(para: str, renumber: dict[int, int]) -> list[dict]:
    parts: list[dict] = []
    for tok in re.split(r"(\*\*.+?\*\*|\[\d+\])", para):
        if not tok:
            continue
        if tok.startswith("**") and tok.endswith("**"):
            parts.append({"kind": "strong", "text": tok[2:-2]})
        elif re.fullmatch(r"\[\d+\]", tok):
            n = renumber.get(int(tok[1:-1]))
            if n:
                parts.append({"kind": "cite", "n": n})
        else:
            parts.append({"kind": "text", "text": tok.replace("**", "")})
    return parts


def follow_ups(question: str, cands: list[Candidate]) -> list[str]:
    docs = []
    for c in cands:
        if c.doc_name not in docs:
            docs.append(c.doc_name)
    out = []
    if len(docs) >= 2:
        out.append(f"How do {docs[0]} and {docs[1]} differ on this?")
    if docs:
        out.append(f"What else does {docs[0]} say about termination?")
        out.append(f"Are there any exceptions in {docs[0]}?")
    return out[:3]


def refusal(trace: Trace, steps: list[str], hops: int, read: int, rewrote: bool) -> dict:
    steps = steps + ["Stopped: not enough evidence to answer"]
    return {
        "role": "assistant",
        "refused": True,
        "paragraphs": [[{"kind": "text", "text": REFUSAL_TEXT}]],
        "citations": [],
        "trace": {"rewrote": rewrote, "hops": hops, "read": read, "kept": 0, "seconds": round(trace.seconds, 1),
                  "steps": steps},
        "followUps": ["Which documents are in scope?"],
    }


def run(conn: Connection, user_id: str, question: str, history: list[dict], profile: dict,
        api_key: str | None, doc_ids: list[str] | None = None) -> AgentResult:
    trace = Trace("question", user_id, question)
    use_llm = llm.available(api_key)
    steps: list[str] = []
    query = rewrite(question, history, api_key, trace)
    rewrote = query != question
    if rewrote:
        steps.append(f"Rewrote as: {query}")
    threshold = min_score()
    max_hops = max(1, int(profile.get("maxHops", 3)))
    keep = int(profile.get("keepAfterRerank", 5))

    kept: dict[str, Candidate] = {}
    read = 0
    hops = 0
    next_query: str | None = query
    cross = bool(CROSS.search(question))
    while next_query and hops < max_hops:
        hops += 1
        got = retrieve(conn, next_query, profile, doc_ids=doc_ids, keep=keep)
        read += int(profile.get("candidates", 20))
        good = [c for c in got if c.rerank >= threshold]
        for c in good:
            kept.setdefault(c.id, c)
        trace.span("hop", n=hops, query=next_query, scores=[round(c.rerank, 3) for c in got])
        top = max((c.rerank for c in got), default=0)
        steps.append(f"Hop {hops}: searched \"{next_query[:60]}\", kept {len(good)} of {len(got)} (best {top:.2f})")
        next_query = None
        if hops >= max_hops:
            break
        if cross and hops == 1:
            # Cross-document question: look inside each document not yet represented.
            have = {c.document_id for c in kept.values()}
            rows = conn.execute(
                "select id from documents where status = 'ready'" + (" and id = any(%s::uuid[])" if doc_ids else ""),
                ((doc_ids,) if doc_ids else ()),
            ).fetchall()
            others = [str(r["id"]) for r in rows if str(r["id"]) not in have][:8]
            if others:
                hops += 1
                added = 0
                for d in others:
                    for c in retrieve(conn, query, profile, doc_ids=[d], keep=1):
                        read += 1
                        if c.rerank >= threshold:
                            kept.setdefault(c.id, c)
                            added += 1
                steps.append(f"Hop {hops}: checked {len(others)} more documents one by one, added {added}")
            break
        if use_llm and kept:
            missing = llm_missing(question, list(kept.values())[:keep], api_key, trace)
            if missing:
                next_query = missing
        elif not kept:
            simpler = " ".join(terms(query))
            if simpler and simpler != next_query and simpler != query:
                next_query = simpler

    if not kept:
        msg = refusal(trace, steps, hops, read, rewrote)
        trace.finish("refused")
        return AgentResult(message=msg, kept=[], trace=trace)

    cands = sorted(kept.values(), key=lambda c: -c.rerank)[: max(keep, 8)]
    cands, note = newest_versions(conn, cands, query, profile)
    if note:
        steps.append(f"Found a newer version: {note['new'].doc_name} replaces {note['old'].doc_name}")

    raw = ""
    if use_llm:
        try:
            raw = llm_answer(question, cands, api_key, trace)
        except Exception as e:
            steps.append(f"LLM unavailable ({type(e).__name__}); answered by quoting the passages")
            raw = extractive_answer(question, cands, note)
    else:
        raw = extractive_answer(question, cands, note)
    if raw.strip() == "NOT_FOUND":
        msg = refusal(trace, steps + ["The passages found don't answer the question"], hops, read, rewrote)
        trace.finish("refused")
        return AgentResult(message=msg, kept=[], trace=trace)

    paras, trimmed = post_check(raw, len(cands))
    if not paras:
        msg = refusal(trace, steps + ["Every sentence failed the citation check"], hops, read, rewrote)
        trace.finish("refused")
        return AgentResult(message=msg, kept=[], trace=trace)
    steps.append("Checked every sentence against its sources" + (": removed unsupported text" if trimmed else ""))

    # Renumber citations by first appearance; keep only cited sources (plus the replaced one in a version note).
    order: list[int] = []
    for p in paras:
        for m in re.findall(r"\[(\d+)\]", p):
            if int(m) not in order:
                order.append(int(m))
    if note:
        old_i = cands.index(note["old"]) + 1
        if old_i not in order:
            order.append(old_i)
    renumber = {old: new for new, old in enumerate(order, start=1)}
    citations = []
    for old_n in order:
        c = cands[old_n - 1]
        cit = {
            "n": renumber[old_n],
            "docId": c.document_id,
            "docName": c.doc_name,
            "page": c.page,
            "where": c.where,
            "docDate": fmt_date(c.doc_date),
            "score": round(c.rerank, 2),
            "sectionId": c.id,
            "text": c.text,
            "quote": best_sentence(c.text, query),
        }
        if c.meta.get("version") in ("newest", "replaced"):
            cit["version"] = c.meta["version"]
        citations.append(cit)

    message = {
        "role": "assistant",
        "paragraphs": [to_parts(p, renumber) for p in paras],
        "citations": citations,
        "faithfulness": "trimmed" if trimmed else "passed",
        "trace": {"rewrote": rewrote, "hops": hops, "read": read, "kept": len(citations),
                  "seconds": round(trace.seconds, 1), "steps": steps},
        "followUps": follow_ups(question, cands),
    }
    if note:
        message["versionNote"] = {
            "docFamily": note["old"].doc_name,
            "oldId": note["old"].document_id,
            "newId": note["new"].document_id,
            "oldDoc": note["old"].doc_name,
            "oldDate": fmt_date(note["old"].doc_date),
            "oldValue": note["oldValue"],
            "oldCite": renumber[cands.index(note["old"]) + 1],
            "newDoc": note["new"].doc_name,
            "newDate": fmt_date(note["new"].doc_date),
            "newValue": note["newValue"],
        }
    trace.span("answer", citations=len(citations), trimmed=trimmed)
    trace.finish(" ".join(paras)[:2000])
    return AgentResult(message=message, kept=[cands[i - 1] for i in order], trace=trace)
