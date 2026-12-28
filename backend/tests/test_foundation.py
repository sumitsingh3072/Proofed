"""Phase 1: auth, isolation (RLS + storage), usage limits."""

import base64
import hashlib
import json
import time

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from app import limits, storage
from app.db import user_conn

from .conftest import FIXTURES, ORIGIN, make_token, upload, upload_bytes, wait_ready


def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["db"] is True


def test_no_token_is_401(client):
    assert client.get("/me").status_code == 401
    assert client.get("/documents").status_code == 401


def test_only_valid_neon_tokens_are_accepted(client, make_user):
    u = make_user()
    assert client.get("/me", headers=u.h).json()["email"] == u.email

    def status(token: str) -> int:
        return client.get("/me", headers={"Authorization": f"Bearer {token}"}).status_code

    assert status("nonsense") == 401
    assert status(make_token(u.id, u.email, exp=int(time.time()) - 60)) == 401
    assert status(make_token(u.id, u.email, key=Ed25519PrivateKey.generate())) == 401
    assert status(make_token(u.id, u.email, iss="https://evil.test")) == 401
    assert status(make_token(u.id, u.email, aud="https://evil.test")) == 401
    assert status(make_token(u.id, u.email, role="anonymous")) == 401
    hs = jwt.encode({"sub": u.id, "email": u.email, "iss": ORIGIN, "aud": ORIGIN, "exp": int(time.time()) + 600},
                    "a-secret-that-is-at-least-32-bytes", algorithm="HS256")
    assert status(hs) == 401
    assert status(make_token(u.id, u.email, emailVerified=False)) == 403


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

    with user_conn(a.id) as c:
        a_counts = {t: c.execute(f"select count(*) as n from {t}").fetchone()["n"] for t in TABLES}
    assert all(a_counts[t] > 0 for t in ["documents", "chunks", "chat_sessions", "messages", "feedback",
                                          "golden_questions", "usage_daily", "api_keys", "user_settings"])
    with user_conn(b.id) as c:
        for t in TABLES:
            assert c.execute(f"select count(*) as n from {t} where owner_id = %s", (a.id,)).fetchone()["n"] == 0, t
            upd = c.execute(f"update {t} set owner_id = owner_id where owner_id = %s", (a.id,))
            assert upd.rowcount == 0, t
            dele = c.execute(f"delete from {t} where owner_id = %s", (a.id,))
            assert dele.rowcount == 0, t
    with user_conn(a.id) as c:
        after = {t: c.execute(f"select count(*) as n from {t}").fetchone()["n"] for t in TABLES}
    assert after == a_counts

    # Files: links and deletes go through the document row, which B can't see.
    path = client.get("/documents", headers=a.h).json()[0]
    with user_conn(a.id) as c:
        sp = c.execute("select storage_path from documents where id = %s", (path["id"],)).fetchone()["storage_path"]
    assert client.get(f"/documents/{path['id']}/file", headers=b.h).status_code == 404
    assert client.post("/documents/delete", headers=b.h, json={"ids": [path["id"]]}).json()["deleted"] == 0
    assert storage.download(sp)[:2] == b"PK"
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
    assert "X-Amz-Expires=60" in url
    assert httpx.get(url.split("?")[0].replace("/proofed-test/", "/proofed-test-other/")).status_code != 200


def test_upload_limits_are_enforced_by_s3_and_by_the_api(client, make_user):
    u = make_user()
    body = b"<html><body><p>Notice is thirty days.</p></body></html>"
    ask = {"files": [{"name": "a.html", "size": len(body), "sha256": hashlib.sha256(body).hexdigest()}]}
    res = client.post("/documents/uploads", headers=u.h, json=ask).json()["results"][0]
    conditions = json.loads(base64.b64decode(res["upload"]["fields"]["policy"]))["conditions"]
    assert ["content-length-range", 1, len(body)] in conditions
    # Saying it's uploaded when it isn't changes nothing.
    assert client.post(f"/documents/{res['id']}/uploaded", headers=u.h).status_code == 409
    # Starting again replaces the unfinished attempt instead of calling it a duplicate.
    again = client.post("/documents/uploads", headers=u.h, json=ask).json()["results"][0]
    assert again["id"] != res["id"] and "upload" in again
    assert len(client.get("/documents", headers=u.h).json()) == 1
    # Bytes that differ from the promised hash are refused by the worker.
    form = again["upload"]
    httpx.post(form["url"], data=form["fields"], files={"file": body.replace(b"thirty", b"ninety")})
    client.post(f"/documents/{again['id']}/uploaded", headers=u.h)
    doc = wait_ready(client, u)[0]
    assert doc["status"] == "failed" and "changed during upload" in doc["error"]


def test_failed_ingest_can_be_retried_from_s3(client, make_user):
    u = make_user()
    upload_bytes(client, u, {"Halcyon.docx": (FIXTURES / "Halcyon Analytics order form.docx").read_bytes()})
    doc = wait_ready(client, u)[0]
    assert client.post(f"/documents/{doc['id']}/retry", headers=u.h).status_code == 409
    with user_conn(u.id) as c:
        c.execute("update documents set status = 'failed', error = 'x'")
    assert client.post(f"/documents/{doc['id']}/retry", headers=u.h).status_code == 200
    assert wait_ready(client, u)[0]["status"] == "ready"
