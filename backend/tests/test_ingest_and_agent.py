"""Phases 2, 3 and 6: ingestion, the agent, isolation of retrieval, versions."""

import time

from app.db import user_conn

from .conftest import FIXTURES, upload, wait_ready


def by_name(docs):
    return {d["name"]: d for d in docs}


def ask(client, user, question, sid=None, **kw):
    sid = sid or client.post("/sessions", headers=user.h, json={"title": question}).json()["id"]
    r = client.post(f"/sessions/{sid}/ask", headers=user.h, json={"question": question, **kw})
    assert r.status_code == 200, r.text
    return r.json()["assistant"], sid


def answer_text(m):
    return " ".join(p.get("text", "") for para in m.get("paragraphs", []) for p in para)


def test_fixtures_ingest_to_ready_with_expected_sections(client, corpus_user):
    docs = by_name(client.get("/documents", headers=corpus_user.h).json())
    assert all(d["status"] == "ready" for d in docs.values()), docs
    assert docs["Northwind Cloud MSA"]["pages"] == 38
    assert docs["Northwind Cloud MSA"]["sections"] >= 60
    assert docs["Northwind Cloud MSA"]["docDate"] == "1 Feb 2025"
    assert docs["Halcyon Analytics order form"]["sections"] == 6
    assert docs["Q3 board pack"]["sections"] == 6  # one per slide
    assert docs["Brightline Facilities agreement"]["sections"] == 6
    nw = client.get(f"/documents/{docs['Northwind Cloud MSA']['id']}", headers=corpus_user.h).json()
    assert any(o["title"].startswith("12. Term") and o["page"] == 14 for o in nw["outline"])
    page = client.get(f"/documents/{docs['Northwind Cloud MSA']['id']}/pages/14", headers=corpus_user.h).json()
    assert any(s["where"] == "section 12.2" for s in page["sections"])


def test_oversize_duplicate_and_scanned(client, make_user):
    u = make_user()
    big = b"%PDF-1.4\n" + b"0" * (11 * 1024 * 1024)
    r = client.post("/documents", headers=u.h, files=[("files", ("big.pdf", big))]).json()
    assert r["results"][0]["error"] == "over the 10 MB limit"
    upload(client, u, "Halcyon Analytics order form.docx")
    dup = upload(client, u, "Halcyon Analytics order form.docx")
    assert dup["results"][0].get("duplicate") and "already uploaded" in dup["results"][0]["error"]
    upload(client, u, "Scanned letter.pdf")
    docs = by_name(wait_ready(client, u))
    assert docs["Scanned letter"]["status"] == "failed"
    assert "no text layer" in docs["Scanned letter"]["error"]
    assert docs["big"]["status"] == "failed"
    r = client.post("/documents", headers=u.h, files=[("files", ("notes.txt", b"hello"))]).json()
    assert "not a supported type" in r["results"][0]["error"]


def test_northwind_notice_cites_12_2_on_page_14(client, corpus_user):
    m, _ = ask(client, corpus_user, "How much notice to cancel Northwind?")
    assert not m.get("refused"), m
    cites = m["citations"]
    assert any(c["docName"] == "Northwind Cloud MSA" and c["where"] == "section 12.2" and c["page"] == 14 for c in cites), cites
    assert "90" in answer_text(m) or "ninety" in answer_text(m).lower()
    # Rule: every citation is a chunk retrieved for this answer and exists for this user.
    with user_conn({"sub": corpus_user.id, "role": "authenticated", "aud": "authenticated"}) as c:
        for cit in cites:
            assert c.execute("select 1 from chunks where id = %s", (cit["sectionId"],)).fetchone()
    nums = {p["n"] for para in m["paragraphs"] for p in para if p["kind"] == "cite"}
    assert nums <= {c["n"] for c in cites}


def test_unanswerable_question_is_refused(client, corpus_user):
    m, _ = ask(client, corpus_user, "What is the parental leave policy for new parents?")
    assert m.get("refused") is True, answer_text(m)
    assert m["citations"] == []


def test_cross_document_question_cites_two_documents(client, corpus_user):
    m, _ = ask(client, corpus_user, "Compare the notice periods for ending each contract.")
    assert not m.get("refused")
    assert len({c["docId"] for c in m["citations"]}) >= 2, m["citations"]


def test_halcyon_amendment_is_linked_and_answer_uses_60_days(client, corpus_user):
    docs = by_name(client.get("/documents", headers=corpus_user.h).json())
    old, new = docs["Halcyon Analytics order form"], docs["Halcyon amendment 1"]
    assert new.get("supersedes") == old["id"]
    assert old.get("supersededBy") == new["id"]
    m, _ = ask(client, corpus_user, "How much notice do we need to give to stop the Halcyon order renewing?")
    assert not m.get("refused")
    assert "60" in answer_text(m) or "sixty" in answer_text(m).lower(), answer_text(m)
    assert m.get("versionNote"), m
    cited = {c["docName"]: c for c in m["citations"]}
    assert "Halcyon amendment 1" in cited and "Halcyon Analytics order form" in cited
    assert cited["Halcyon Analytics order form"]["version"] == "replaced"
    assert cited["Halcyon amendment 1"]["version"] == "newest"


def test_unrelated_similar_title_not_linked(client, corpus_user):
    upload(client, corpus_user, "Northwind Cloud security whitepaper.pdf")
    docs = by_name(wait_ready(client, corpus_user))
    wp, msa = docs["Northwind Cloud security whitepaper"], docs["Northwind Cloud MSA"]
    assert "supersedes" not in wp and "supersededBy" not in msa
    client.post("/documents/delete", headers=corpus_user.h, json={"ids": [wp["id"]]})


def test_user_b_never_retrieves_user_a_chunks(client, corpus_user, make_user):
    b = make_user()
    upload(client, b, "Brightline Facilities agreement.html")
    wait_ready(client, b)
    m, _ = ask(client, b, "How much notice to cancel Northwind?")
    a_docs = {d["id"] for d in client.get("/documents", headers=corpus_user.h).json()}
    assert not any(c["docId"] in a_docs for c in m["citations"])
    r = client.post("/playground", headers=b.h, json={"query": "Northwind ninety days notice non-renewal"}).json()
    ids = {row["id"] for col in r.values() for row in col}
    with user_conn({"sub": corpus_user.id, "role": "authenticated", "aud": "authenticated"}) as c:
        a_chunks = {str(x["id"]) for x in c.execute("select id from chunks").fetchall()}
    assert not ids & a_chunks


def test_follow_up_uses_chat_memory(client, corpus_user):
    m1, sid = ask(client, corpus_user, "What uptime does Northwind guarantee?")
    assert any(c["where"].startswith("section 7") for c in m1["citations"]), m1["citations"]
    m2, _ = ask(client, corpus_user, "And what credit applies below it?", sid=sid)
    assert not m2.get("refused")
    assert any(c["where"] == "section 7.2" for c in m2["citations"]), m2["citations"]


def test_scope_filter_and_feedback_inbox(client, corpus_user):
    s = client.get("/scope", params={"doc_type": "PPTX"}, headers=corpus_user.h).json()
    assert s["inScope"] == 1 and s["total"] >= 5
    m, _ = ask(client, corpus_user, "How many engineers will we hire in Q4?", doc_type="PPTX")
    assert {c["docName"] for c in m["citations"]} == {"Q3 board pack"}
    assert "6" in answer_text(m)
    r = client.post(f"/messages/{m['id']}/feedback", headers=corpus_user.h, json={"value": "down", "comment": "too short"})
    assert r.status_code == 200
    inbox = client.get("/feedback", headers=corpus_user.h).json()
    assert any(f["comment"] == "too short" and "engineers" in f["question"] for f in inbox)


def test_p95_answer_time(client, corpus_user):
    qs = ["What uptime does Northwind guarantee?", "When are Brightline invoices due?", "Who can terminate Brightline?",
          "What is the late payment interest?", "Where is data hosted?", "What is the liability cap?",
          "How long is confidential information protected?", "What insurance must Northwind hold?",
          "How fast must a data breach be reported?", "What did revenue do in Q3?"] * 2
    sid = client.post("/sessions", headers=corpus_user.h, json={"title": "speed"}).json()["id"]
    times = []
    for q in qs:
        t0 = time.monotonic()
        client.post(f"/sessions/{sid}/ask", headers=corpus_user.h, json={"question": q})
        times.append(time.monotonic() - t0)
    times.sort()
    assert times[int(0.95 * (len(times) - 1))] < 6.0, times


def test_suggestions_from_documents(client, corpus_user):
    s = client.get("/suggestions", headers=corpus_user.h).json()
    assert 1 <= len(s) <= 4 and all(x["q"].endswith("?") for x in s)


def test_test_query_and_page(client, corpus_user):
    docs = by_name(client.get("/documents", headers=corpus_user.h).json())
    nid = docs["Northwind Cloud MSA"]["id"]
    hits = client.get(f"/documents/{nid}/search", params={"q": "late payment interest"}, headers=corpus_user.h).json()
    assert hits[0]["where"] == "section 11.2", hits[0]


_ = FIXTURES
