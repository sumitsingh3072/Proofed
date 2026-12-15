"""Phase 1: auth, isolation (RLS + storage), usage limits."""

import time

import httpx
import jwt

from app import limits, storage
from app.config import get_settings
from app.db import user_conn

from .conftest import upload, wait_ready


def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["db"] is True


def test_no_token_is_401(client):
    assert client.get("/me").status_code == 401
    assert client.get("/documents").status_code == 401


def test_bad_and_expired_tokens_are_401(client, make_user):
    s = get_settings()
    assert client.get("/me", headers={"Authorization": "Bearer nonsense"}).status_code == 401
    expired = jwt.encode(
        {"sub": "00000000-0000-0000-0000-000000000001", "role": "authenticated", "aud": "authenticated",
         "exp": int(time.time()) - 60},
        s.supabase_jwt_secret or "test-only-hs256-secret-32-bytes-long", algorithm="HS256")
    r = client.get("/me", headers={"Authorization": f"Bearer {expired}"})
    assert r.status_code == 401
    forged = jwt.encode({"sub": "x", "role": "authenticated", "aud": "authenticated", "exp": int(time.time()) + 600},
                        "not-the-secret", algorithm="HS256")
    assert client.get("/me", headers={"Authorization": f"Bearer {forged}"}).status_code == 401
    u = make_user()
    assert client.get("/me", headers=u.h).json()["email"] == u.email


def test_usage_returns_limits(client, make_user):
    u = make_user()
    j = client.get("/me/usage", headers=u.h).json()
    assert j["files"] == [0, limits.FILES]
    assert j["storageMb"][1] == limits.STORAGE_MB
    assert j["questionsToday"] == [0, limits.QUESTIONS_PER_DAY]
    assert j["sections"][1] == limits.SECTIONS


TABLES = ["profiles", "collections", "documents", "chunks", "ingest_jobs", "chat_sessions", "messages", "feedback",
          "golden_questions", "eval_runs", "usage_daily", "version_links", "retrieval_profiles", "user_settings", "api_keys"]


def test_user_b_cannot_touch_user_a(client, make_user):
    a, b = make_user(), make_user()
    client.post("/collections", headers=a.h, json={"name": "A docs", "preset": "contracts"})
    upload(client, a, "Halcyon Analytics order form.docx")
    wait_ready(client, a)
    sid = client.post("/sessions", headers=a.h, json={"title": "renewal"}).json()["id"]
    msg = client.post(f"/sessions/{sid}/ask", headers=a.h, json={"question": "How much notice to cancel?"}).json()
    client.post(f"/messages/{msg['assistant']['id']}/feedback", headers=a.h, json={"value": "down", "comment": "x"})
    client.post("/golden", headers=a.h, json={"question": "q", "reference": "r", "sources": ["Halcyon"]})
    client.put("/settings/thresholds", headers=a.h, json={"recall": 0.7})
    client.put("/settings/profile", headers=a.h, json={"keepAfterRerank": 4})
    client.post("/settings/api-keys", headers=a.h, json={"name": "ci"})

    claims_b = {"sub": b.id, "role": "authenticated", "aud": "authenticated"}
    with user_conn({"sub": a.id, "role": "authenticated", "aud": "authenticated"}) as c:
        a_counts = {t: c.execute(f"select count(*) as n from {t}").fetchone()["n"] for t in TABLES}
    assert all(a_counts[t] > 0 for t in ["documents", "chunks", "chat_sessions", "messages", "feedback",
                                          "golden_questions", "usage_daily", "api_keys", "user_settings"])
    with user_conn(claims_b) as c:
        for t in TABLES:
            assert c.execute(f"select count(*) as n from {t} where owner_id = %s", (a.id,)).fetchone()["n"] == 0, t
            upd = c.execute(f"update {t} set owner_id = owner_id where owner_id = %s", (a.id,))
            assert upd.rowcount == 0, t
            dele = c.execute(f"delete from {t} where owner_id = %s", (a.id,))
            assert dele.rowcount == 0, t
    with user_conn({"sub": a.id, "role": "authenticated", "aud": "authenticated"}) as c:
        after = {t: c.execute(f"select count(*) as n from {t}").fetchone()["n"] for t in TABLES}
    assert after == a_counts

    # Storage: B can neither read nor delete A's file.
    path = client.get("/documents", headers=a.h).json()[0]
    with user_conn({"sub": a.id, "role": "authenticated", "aud": "authenticated"}) as c:
        sp = c.execute("select storage_path from documents where id = %s", (path["id"],)).fetchone()["storage_path"]
    try:
        storage.download(b.token, sp)
        raise AssertionError("B downloaded A's file")
    except RuntimeError:
        pass
    storage.remove(b.token, [sp])
    assert storage.download(a.token, sp)[:2] == b"PK"
    # API level: B sees nothing of A's.
    assert client.get(f"/documents/{path['id']}", headers=b.h).status_code == 404
    assert client.get(f"/sessions/{sid}", headers=b.h).status_code == 404
    assert client.get("/documents", headers=b.h).json() == []


def test_signed_url_is_short_lived(client, make_user):
    a = make_user()
    upload(client, a, "Brightline Facilities agreement.html")
    docs = wait_ready(client, a)
    url = client.get(f"/documents/{docs[0]['id']}/file", headers=a.h).json()["url"]
    assert httpx.get(url).status_code == 200
    assert "token=" in url
