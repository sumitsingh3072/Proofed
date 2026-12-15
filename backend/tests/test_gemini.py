"""Real Gemini answers, with as few calls as possible (the free tier is rate limited).

The key is saved as the test user's own Gemini key, so the rest of the suite keeps the
offline path. Skipped when no GEMINI_API_KEY is configured."""

import json

import pytest

from .conftest import GEMINI_KEY, upload, wait_ready
from .test_ingest_and_agent import answer_text, ask

pytestmark = pytest.mark.skipif(not GEMINI_KEY, reason="no GEMINI_API_KEY configured")


def test_gemini_cited_answer_and_refusal(client, make_user):
    u = make_user()
    client.post("/collections", headers=u.h, json={"name": "Vendor contracts", "preset": "contracts"})
    upload(client, u, "Northwind Cloud MSA.pdf")
    wait_ready(client, u)
    r = client.put("/settings/gemini-key", headers=u.h, json={"key": GEMINI_KEY})
    assert r.status_code == 200 and r.json()["geminiKeyLast4"] == GEMINI_KEY[-4:]

    m, _ = ask(client, u, "How much notice to cancel Northwind?")
    assert "LLM unavailable" not in json.dumps(m), "Gemini call failed (quota?) and the answer fell back to quoting"
    assert not m.get("refused"), m
    assert any(c["where"] == "section 12.2" and c["page"] == 14 for c in m["citations"]), m["citations"]
    text = answer_text(m)
    assert "90" in text or "ninety" in text.lower(), text
    nums = {p["n"] for para in m["paragraphs"] for p in para if p["kind"] == "cite"}
    assert nums and nums <= {c["n"] for c in m["citations"]}

    m, _ = ask(client, u, "What is the parental leave policy for new parents?")
    assert m.get("refused") is True, answer_text(m)
    assert m["citations"] == []
