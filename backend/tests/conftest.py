"""Integration fixtures. Tests run against a real Supabase (the local stack from
`supabase start`, or the one project): real Auth, Postgres with RLS, and Storage.

Test users are named test+<uuid>@proofed.test and are deleted, with their rows and
files, in teardown. The service role key is used here only to create and delete them."""

from __future__ import annotations

import os
import time
import uuid
from pathlib import Path

os.environ.setdefault("PROOFED_ENV_FILE", ".env.local")
os.environ.setdefault("RUN_INGEST_WORKER", "true")

# Gemini's free tier allows only a few dozen requests a day per model, and one run of this
# suite would use them all up. So the suite runs the offline (extractive) path, and
# tests/test_gemini.py checks real Gemini answers with a handful of calls, using the key
# as a user's own key. Set PROOFED_TEST_GEMINI=all to run every test with the server key.
from dotenv import dotenv_values  # noqa: E402

GEMINI_KEY = os.environ.get("GEMINI_API_KEY") or dotenv_values(os.environ["PROOFED_ENV_FILE"]).get("GEMINI_API_KEY") or ""
if os.environ.get("PROOFED_TEST_GEMINI") != "all":
    os.environ["GEMINI_API_KEY"] = ""

import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.config import get_settings  # noqa: E402

FIXTURES = Path(__file__).parent / "fixtures"
PASSWORD = "Test-only-pw-" + uuid.uuid4().hex[:12]


def _admin_headers() -> dict:
    s = get_settings()
    return {"Authorization": f"Bearer {s.supabase_service_role_key}", "apikey": s.supabase_service_role_key}


class TestUser:
    def __init__(self, admin: bool = False):
        s = get_settings()
        self.email = f"test+{uuid.uuid4().hex[:10]}@proofed.test"
        r = httpx.post(
            f"{s.supabase_url}/auth/v1/admin/users",
            headers=_admin_headers(),
            json={"email": self.email, "password": PASSWORD, "email_confirm": True,
                  "app_metadata": {"role": "admin"} if admin else {}},
        )
        r.raise_for_status()
        self.id = r.json()["id"]
        self.token = self.sign_in()

    def sign_in(self) -> str:
        s = get_settings()
        r = httpx.post(f"{s.supabase_url}/auth/v1/token?grant_type=password",
                       headers={"apikey": s.supabase_anon_key}, json={"email": self.email, "password": PASSWORD})
        r.raise_for_status()
        return r.json()["access_token"]

    @property
    def h(self) -> dict:
        return {"Authorization": f"Bearer {self.token}"}

    def delete(self) -> None:
        s = get_settings()
        from app import storage

        try:
            names = storage.list_prefix(self.token, self.id)
            for folder in names:
                inner = storage.list_prefix(self.token, f"{self.id}/{folder}")
                storage.remove(self.token, [f"{self.id}/{folder}/{n}" for n in inner])
        except Exception:
            pass
        httpx.delete(f"{s.supabase_url}/auth/v1/admin/users/{self.id}", headers=_admin_headers())


@pytest.fixture(scope="session")
def client():
    from app.main import app

    with TestClient(app) as c:
        yield c


@pytest.fixture
def make_user():
    made: list[TestUser] = []

    def make(admin: bool = False) -> TestUser:
        u = TestUser(admin)
        made.append(u)
        return u

    yield make
    for u in made:
        u.delete()


def upload(client, user: TestUser, *names: str, tags: str = "") -> dict:
    files = [("files", (n, (FIXTURES / n).read_bytes())) for n in names]
    r = client.post("/documents", headers=user.h, files=files, data={"tags": tags})
    assert r.status_code == 200, r.text
    return r.json()


def wait_ready(client, user: TestUser, timeout: float = 120) -> list[dict]:
    end = time.time() + timeout
    while time.time() < end:
        docs = client.get("/documents", headers=user.h).json()
        if docs and all(d["status"] in ("ready", "failed") for d in docs):
            return docs
        time.sleep(0.5)
    raise AssertionError(f"documents not ready: {[(d['name'], d['status']) for d in docs]}")


@pytest.fixture(scope="module")
def corpus_user(client):
    """One user with the full fixture corpus ingested, shared by retrieval tests."""
    u = TestUser()
    try:  # delete the user even when setup fails, so no test data is left behind
        client.post("/collections", headers=u.h, json={"name": "Vendor contracts", "preset": "contracts"})
        upload(client, u, "Northwind Cloud MSA.pdf", "Halcyon Analytics order form.docx",
               "Brightline Facilities agreement.html", "Q3 board pack.pptx")
        wait_ready(client, u)
        upload(client, u, "Halcyon amendment 1.docx")  # later upload: detected as the newer version
        wait_ready(client, u)
        yield u
    finally:
        u.delete()
