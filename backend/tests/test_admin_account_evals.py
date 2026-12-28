"""Phases 4–6: account export/delete, evals, API keys, settings, admin console."""

import io
import json
import time
import uuid
import zipfile

import httpx

from app.db import service_conn

from .conftest import make_token, upload, wait_ready

ADMIN_GET = ["/admin/overview"]
ADMIN_POST = ["/admin/users/00000000-0000-0000-0000-000000000000/suspend",
              "/admin/users/00000000-0000-0000-0000-000000000000/restore",
              "/admin/users/00000000-0000-0000-0000-000000000000/quota", "/admin/ingest/retry",
              "/admin/flags/readOnly", "/admin/flags/signupsPaused", "/admin/announcement"]


def test_non_admin_gets_404_on_every_admin_route(client, make_user):
    u = make_user()
    for path in ADMIN_GET:
        assert client.get(path, headers=u.h).status_code == 404, path
    for path in ADMIN_POST:
        assert client.post(path, headers=u.h, json={"value": True}).status_code == 404, path
    assert client.get("/admin/overview").status_code == 401


def _strings(obj):
    if isinstance(obj, dict):
        for v in obj.values():
            yield from _strings(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _strings(v)
    elif isinstance(obj, str):
        yield obj


def test_admin_overview_has_no_user_content(client, make_user):
    admin = make_user(admin=True)
    other = make_user()
    upload(client, other, "Halcyon Analytics order form.docx")
    wait_ready(client, other)
    sid = client.post("/sessions", headers=other.h, json={"title": "secret"}).json()["id"]
    question = "What does the zebra-quokka clause say about renewal?"
    client.post(f"/sessions/{sid}/ask", headers=other.h, json={"question": question})
    r = client.get("/admin/overview", headers=admin.h)
    assert r.status_code == 200
    body = r.json()
    assert set(body) >= {"headline", "kpis", "services", "limits", "days", "alerts", "users", "queue", "quality", "audit"}
    text = " ".join(_strings(body))
    assert "zebra-quokka" not in text
    assert "renews automatically" not in text and "Halcyon" not in text
    assert other.email not in text  # emails are masked
    me_row = next(u for u in body["users"] if u["id"] == other.id)
    assert set(me_row) == {"email", "id", "joined", "docs", "storageMb", "q7", "status"}
    assert "••@" in me_row["email"]


def test_every_admin_action_is_audited(client, make_user):
    admin = make_user(admin=True)
    target = make_user()
    with service_conn() as c:
        before = c.execute("select count(*) as n from admin_audit where actor_id = %s", (admin.id,)).fetchone()["n"]
    calls = [
        ("post", f"/admin/users/{target.id}/suspend", {"reason": "test"}),
        ("post", f"/admin/users/{target.id}/restore", {}),
        ("post", f"/admin/users/{target.id}/quota", {"extra_files": 10, "days": 7}),
        ("post", "/admin/ingest/retry", {}),
        ("post", "/admin/flags/readOnly", {"value": True}),
        ("post", "/admin/flags/readOnly", {"value": False}),
        ("post", "/admin/flags/signupsPaused", {"value": True}),
        ("post", "/admin/flags/signupsPaused", {"value": False}),
        ("post", "/admin/announcement", {"text": "Maintenance tonight"}),
        ("post", "/admin/announcement", {"text": ""}),
    ]
    for method, path, body in calls:
        r = getattr(client, method)(path, headers=admin.h, json=body)
        assert r.status_code == 200, (path, r.text)
    with service_conn() as c:
        after = c.execute("select count(*) as n from admin_audit where actor_id = %s", (admin.id,)).fetchone()["n"]
    assert after - before == len(calls)
    # The quota override reaches the user's limits.
    assert client.get("/me/usage", headers=target.h).json()["files"][1] == 30


def test_read_only_mode_blocks_writes(client, make_user):
    admin, u = make_user(admin=True), make_user()
    client.post("/admin/flags/readOnly", headers=admin.h, json={"value": True})
    try:
        r = client.post("/collections", headers=u.h, json={"name": "x", "preset": "mix"})
        assert r.status_code == 503 and "read-only" in r.json()["detail"]
        assert client.get("/status").json()["readOnly"] is True
    finally:
        client.post("/admin/flags/readOnly", headers=admin.h, json={"value": False})


def test_signups_paused_blocks_new_accounts(client, make_user):
    admin = make_user(admin=True)
    new = str(uuid.uuid4())
    h = {"Authorization": f"Bearer {make_token(new, 'paused@proofed.test')}"}
    client.post("/admin/flags/signupsPaused", headers=admin.h, json={"value": True})
    try:
        r = client.get("/me", headers=h)
        assert r.status_code == 403 and "paused" in r.json()["detail"]
        assert client.get("/me", headers=admin.h).status_code == 200  # existing accounts carry on
    finally:
        client.post("/admin/flags/signupsPaused", headers=admin.h, json={"value": False})
    assert client.get("/me", headers=h).status_code == 200


def test_suspended_account_is_locked_out(client, make_user):
    admin, u = make_user(admin=True), make_user()
    secret = client.post("/settings/api-keys", headers=u.h, json={"name": "ci"}).json()["secret"]
    client.post(f"/admin/users/{u.id}/suspend", headers=admin.h, json={"reason": "test"})
    assert client.get("/me", headers=u.h).status_code == 403
    assert client.get("/me", headers={"Authorization": f"Bearer {secret}"}).status_code == 401
    client.post(f"/admin/users/{u.id}/restore", headers=admin.h, json={})
    assert client.get("/me", headers=u.h).status_code == 200


def test_export_contains_files_chats_and_evals(client, make_user):
    u = make_user()
    upload(client, u, "Halcyon Analytics order form.docx")
    wait_ready(client, u)
    sid = client.post("/sessions", headers=u.h, json={"title": "renewal"}).json()["id"]
    client.post(f"/sessions/{sid}/ask", headers=u.h, json={"question": "How much notice to stop the Halcyon renewal?"})
    client.post("/golden", headers=u.h, json={"question": "Halcyon notice?", "reference": "90 days",
                                               "sources": ["Halcyon Analytics order form"]})
    client.post("/runs", headers=u.h, json={"change": "export test"})
    _wait_run(client, u)
    eid = client.post("/me/export", headers=u.h).json()["id"]
    end = time.time() + 30
    while (e := client.get(f"/me/export/{eid}", headers=u.h).json())["status"] not in ("ready", "failed"):
        assert time.time() < end, e
        time.sleep(0.2)
    assert e["status"] == "ready", e
    assert client.get(f"/me/export/{eid}", headers=make_user().h).status_code == 404
    z = zipfile.ZipFile(io.BytesIO(httpx.get(e["url"]).content))
    names = z.namelist()
    assert "files/Halcyon Analytics order form.docx" in names
    chats = json.loads(z.read("chats.json"))
    assert chats[0]["messages"][1]["citations"], "chat export keeps citations"
    runs = json.loads(z.read("eval_runs.json"))
    assert runs and runs[0]["gate"] in ("passed", "failed")


def _wait_run(client, u, timeout=180):
    end = time.time() + timeout
    while time.time() < end:
        runs = client.get("/runs", headers=u.h).json()
        if runs and runs[0]["gate"] != "running":
            return runs[0]
        time.sleep(0.5)
    raise AssertionError("run did not finish")


def test_delete_account_leaves_nothing(client, make_user):
    from app import storage

    u = make_user()
    upload(client, u, "Brightline Facilities agreement.html", "Q3 board pack.pptx")
    wait_ready(client, u)
    sid = client.post("/sessions", headers=u.h, json={"title": "t"}).json()["id"]
    client.post(f"/sessions/{sid}/ask", headers=u.h, json={"question": "When are invoices due?"})
    storage.upload(storage.export_path(u.id, "x"), b"zip")
    assert len(storage.list_prefix(u.id)) == 2
    assert client.delete("/me", headers=u.h).status_code == 200
    with service_conn() as c:
        for t in ["profiles", "collections", "documents", "chunks", "ingest_jobs", "chat_sessions", "messages",
                  "usage_daily", "user_settings"]:
            assert c.execute(f"select count(*) as n from {t} where owner_id = %s", (u.id,)).fetchone()["n"] == 0, t
        assert c.execute("select count(*) as n from accounts where id = %s", (u.id,)).fetchone()["n"] == 0
        assert c.execute('select count(*) as n from neon_auth."user" where id = %s', (u.id,)).fetchone()["n"] == 0
    assert storage.list_prefix(u.id) == [] and storage.list_prefix(f"exports/{u.id}") == []


def test_long_eval_run_continues_in_a_new_job(client, make_user, monkeypatch):
    from app import evals, queue
    from app.db import user_conn

    u = make_user()
    for i in range(3):
        client.post("/golden", headers=u.h, json={"question": f"Unknown thing {i}?", "sources": []})
    sent = []
    monkeypatch.setattr(queue, "send", lambda *a, **k: sent.append(a))
    rid = client.post("/runs", headers=u.h, json={"change": "slow"}).json()["id"]
    assert sent == [("eval", u.id, rid)]
    calls = {"n": 0}

    def one_question(*a, **k):
        calls["n"] += 1
        return pipeline_run(*a, **k)

    pipeline_run = evals.pipeline.run
    monkeypatch.setattr(evals.pipeline, "run", one_question)
    evals.run(u.id, rid, deadline=time.monotonic() - 1)  # no time left at all: nothing is answered
    assert calls["n"] == 0 and sent[-1] == ("eval", u.id, rid) and len(sent) == 2
    with user_conn(u.id) as c:  # one answer already saved by an earlier worker
        row = {"question": "Unknown thing 0?", "recall": 1.0, "faithful": 1.0, "relevance": 1.0, "hops": 1,
               "seconds": 0.1, "refused": True, "cost": 0.0}
        c.execute("update eval_runs set per_question = %s where id = %s", (json.dumps([row]), rid))
    evals.run(u.id, rid)
    assert calls["n"] == 2
    run = client.get("/runs", headers=u.h).json()[0]
    assert run["gate"] in ("passed", "failed")
    evals.run(u.id, rid)  # delivered twice: ignored
    assert calls["n"] == 2


def test_eval_run_gate_and_compare(client, make_user):
    u = make_user()
    upload(client, u, "Northwind Cloud MSA.pdf", "Brightline Facilities agreement.html")
    wait_ready(client, u)
    for q, ref, src in [
        ("How much notice is needed to stop the Northwind agreement renewing?", "90 days before the term ends",
         ["Northwind Cloud MSA"]),
        ("When are Brightline invoices due?", "within 14 days", ["Brightline Facilities agreement"]),
        ("What uptime does Northwind guarantee?", "99.9% monthly uptime", ["Northwind Cloud MSA"]),
        ("What is the office parking allowance?", "", []),
        ("Compare the notice periods for ending the Northwind and Brightline contracts.",
         "Northwind needs 90 days before renewal; Brightline 30 days", ["Northwind Cloud MSA", "Brightline Facilities agreement"]),
    ]:
        assert client.post("/golden", headers=u.h, json={"question": q, "reference": ref, "sources": src}).status_code == 200
    client.put("/settings/thresholds", headers=u.h, json={"faithfulness": 0.5, "relevance": 0.3, "recall": 0.95, "p95": 10,
                                                          "cost": 0.01})
    client.post("/runs", headers=u.h, json={"change": "baseline"})
    assert client.post("/runs", headers=u.h, json={"change": "second"}).status_code in (200, 409)
    good = _wait_run(client, u)
    assert good["gate"] == "passed", good
    assert good["recall"] >= 0.95
    # A deliberately bad profile fails the gate.
    client.put("/settings/profile", headers=u.h, json={"keepAfterRerank": 1, "candidates": 1, "maxHops": 1})
    client.post("/runs", headers=u.h, json={"change": "top-k 1"})
    bad = _wait_run(client, u)
    assert bad["gate"] == "failed" and bad["failedOn"]
    cmp = client.get("/runs/compare", params={"a": good["id"], "b": bad["id"]}, headers=u.h).json()
    assert len(cmp["rows"]) == 5
    assert any(r["regressed"] for r in cmp["rows"])
    golden = client.get("/golden", headers=u.h).json()
    assert all(g["lastScore"] is not None for g in golden)


def test_api_key_auth_and_settings(client, make_user):
    u = make_user()
    created = client.post("/settings/api-keys", headers=u.h, json={"name": "ci"}).json()
    secret = created["secret"]
    assert created["apiKeys"][0]["prefix"].endswith(secret[-4:])
    r = client.get("/me/usage", headers={"Authorization": f"Bearer {secret}"})
    assert r.status_code == 200
    kid = created["apiKeys"][0]["id"]
    client.delete(f"/settings/api-keys/{kid}", headers=u.h)
    assert client.get("/me/usage", headers={"Authorization": f"Bearer {secret}"}).status_code == 401
    # Gemini key is stored encrypted and only the last 4 come back.
    r = client.put("/settings/gemini-key", headers=u.h, json={"key": "AIzaTEST-not-a-real-key-123456wxyz"}).json()
    assert r["geminiKeyLast4"] == "wxyz"
    with service_conn() as c:
        row = c.execute("select gemini_key_enc from user_settings where owner_id = %s", (u.id,)).fetchone()
        assert b"AIzaTEST" not in bytes(row["gemini_key_enc"])
    client.put("/settings/gemini-key", headers=u.h, json={"key": ""})
    s = client.get("/settings", headers=u.h).json()
    assert s["geminiKeyLast4"] == "" and s["profile"]["version"] >= 1
    p = client.put("/settings/profile", headers=u.h, json={**s["profile"], "keywordWeight": 0.6}).json()
    assert p["version"] == s["profile"]["version"] + 1 and p["keywordWeight"] == 0.6


def test_daily_question_limit(client, make_user):
    u = make_user()
    with service_conn() as c:
        c.execute("insert into usage_daily (owner_id, day, questions) values (%s, (now() at time zone 'utc')::date, 30)",
                  (u.id,))
    sid = client.post("/sessions", headers=u.h, json={"title": "t"}).json()["id"]
    r = client.post(f"/sessions/{sid}/ask", headers=u.h, json={"question": "anything?"})
    assert r.status_code == 429 and "30 questions" in r.json()["detail"]
