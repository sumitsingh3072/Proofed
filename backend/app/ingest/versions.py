"""Version detection at upload.

Fingerprint each document (title tokens, parties, first-page embedding), find
candidates (first-page cosine > 0.85, or the same distinctive title words), then
classify the relation: by the LLM when a key is set, otherwise by explicit cues
("amendment", "revised", "v2"...) plus shared parties and a later date.
High confidence links automatically; medium confidence is stored as a suggestion."""

from __future__ import annotations

import re
from datetime import date

from .. import llm
from ..models import cosine

CUES = re.compile(r"\b(amendment|amended|addendum|revised|revision|updated|supersedes|replaces|v\d+|version\s*\d+|renewal)\b",
                  re.I)
STOP = {
    "the", "a", "an", "of", "and", "for", "to", "in", "on", "agreement", "contract", "document", "form", "order",
    "amendment", "addendum", "revised", "updated", "version", "final", "draft", "copy", "no", "v1", "v2", "v3", "msa",
    "terms", "services", "service", "inc", "ltd", "llc", "1", "2", "3",
}


def title_tokens(name: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", name.lower()) if w not in STOP and len(w) > 2}


def parties(text: str) -> set[str]:
    """Capitalised names around 'between X and Y' or '(the "Customer")' near the top."""
    top = text[:2500]
    found: set[str] = set()
    m = re.search(r"between\s+(.{3,80}?)\s+and\s+(.{3,80}?)[,.(]", top, re.I | re.S)
    if m:
        for g in m.groups():
            found |= {w.lower() for w in re.findall(r"[A-Z][a-zA-Z]{2,}", g)}
    return found - {"the", "inc", "ltd", "llc", "limited", "corporation"}


def classify(old: dict, new: dict, api_key: str | None) -> tuple[str, float]:
    """Return (relation, confidence) for whether `new` amends/replaces/updates `old`."""
    if llm.available(api_key):
        try:
            prompt = (
                "Two documents from the same person's library. Does document B amend, replace or update document A? "
                "Answer JSON {\"relation\": \"amends\"|\"replaces\"|\"updates\"|\"unrelated\", \"confidence\": 0..1}.\n\n"
                f"A: {old['name']} (dated {old.get('doc_date')})\n{old['head'][:1500]}\n\n"
                f"B: {new['name']} (dated {new.get('doc_date')})\n{new['head'][:1500]}"
            )
            r = llm.generate(prompt, api_key=api_key, json_mode=True, max_tokens=80)
            j = llm.parse_json(r.text)
            rel = j.get("relation", "unrelated")
            conf = float(j.get("confidence", 0))
            return (rel if rel in ("amends", "replaces", "updates") else "unrelated"), conf
        except Exception:
            pass
    shared_title = title_tokens(old["name"]) & title_tokens(new["name"])
    shared_parties = parties(old["head"]) & parties(new["head"])
    cue = bool(CUES.search(new["name"])) or bool(CUES.search(new["head"][:600]))
    refers_back = any(t in new["head"].lower() for t in title_tokens(old["name"]))
    if not cue:
        return "unrelated", 0.0
    if not (shared_title or shared_parties):
        return "unrelated", 0.0
    relation = "amends" if re.search(r"amend|addendum", new["name"] + new["head"][:600], re.I) else "replaces"
    conf = 0.5 + 0.2 * bool(shared_title) + 0.15 * bool(shared_parties) + 0.15 * refers_back
    return relation, min(conf, 0.95)


def is_newer(old: dict, new: dict) -> bool:
    od, nd = old.get("doc_date"), new.get("doc_date")
    if isinstance(od, date) and isinstance(nd, date) and od != nd:
        return nd > od
    return True  # same or unknown dates: the later upload is the newer one


def candidates(new: dict, others: list[dict]) -> list[dict]:
    out = []
    nt = title_tokens(new["name"])
    for o in others:
        sim = cosine(new["vec"], o["vec"]) if new.get("vec") and o.get("vec") else 0.0
        if sim > 0.85 or (nt & title_tokens(o["name"])):
            out.append(o)
    return out


AUTO_LINK = 0.8
SUGGEST = 0.6
