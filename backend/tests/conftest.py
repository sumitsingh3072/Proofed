"""Integration fixtures: a real Postgres with RLS, a local S3 and SQS (moto), and tokens
signed with a throwaway key in the shape Neon Auth uses. Nothing here touches Neon or AWS.

Needs a Postgres with pgvector and a superuser login:
    docker run -d --name proofed-test-db -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:5577:5432 pgvector/pgvector:pg17
Set TEST_DATABASE_URL to use another one. Each pytest process creates and drops its own
database, so test files can run at the same time in separate processes."""

from __future__ import annotations

import hashlib
import os
import time
import uuid
from pathlib import Path

from dotenv import dotenv_values

# Gemini's free tier allows only a few dozen requests a day per model, and one run of this
# suite would use them all up. So the suite runs the offline (extractive) path, and
# tests/test_gemini.py checks real Gemini answers with a handful of calls, using the key
# as a user's own key. Set PROOFED_TEST_GEMINI=all to run every test with the server key.
GEMINI_KEY = os.environ.get("GEMINI_API_KEY") or dotenv_values(".env").get("GEMINI_API_KEY") or ""

ADMIN_DB = os.environ.get("TEST_DATABASE_URL", "postgresql://postgres:postgres@127.0.0.1:5577/postgres")
AUTH_URL = "https://ep-test.neonauth.test/neondb/auth"
BUCKET = "proofed-test"

# Set before the app reads its settings, and pointing at no file, so real keys in .env are never used.
os.environ.update({
    "PROOFED_ENV_FILE": ".env.does-not-exist", "NEON_AUTH_BASE_URL": AUTH_URL, "S3_BUCKET": BUCKET, "SQS_QUEUE_URL": "",
    "AWS_ACCESS_KEY_ID": "test", "AWS_SECRET_ACCESS_KEY": "test", "SECRETS_ENCRYPTION_KEY": "test-only-encryption-key",
    "GEMINI_API_KEY": GEMINI_KEY if os.environ.get("PROOFED_TEST_GEMINI") == "all" else "",
})
os.environ.setdefault("MODEL_THREADS", "2")

import httpx  # noqa: E402
import jwt  # noqa: E402
import psycopg  # noqa: E402
import pytest  # noqa: E402
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from psycopg.conninfo import make_conninfo  # noqa: E402

FIXTURES = Path(__file__).parent / "fixtures"
SIGNING_KEY = Ed25519PrivateKey.generate()
ORIGIN = "https://ep-test.neonauth.test"


@pytest.fixture(scope="session")
def database():
    """A fresh migrated database, owned by a non-superuser like Neon's neondb_owner."""
    name = f"proofed_test_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(ADMIN_DB, autocommit=True) as c:
        c.execute("select pg_advisory_lock(8171)")  # roles are shared between databases
        if not c.execute("select 1 from pg_roles where rolname = 'neondb_owner'").fetchone():
            c.execute("create role neondb_owner login password 'owner' createrole createdb bypassrls")
        c.execute(f"create database {name} owner neondb_owner")
        url = make_conninfo(ADMIN_DB, dbname=name, user="neondb_owner", password="owner")
        with psycopg.connect(make_conninfo(ADMIN_DB, dbname=name)) as su:
            # Neon lets its owner role add these; plain Postgres wants a superuser.
            su.execute("create schema extensions authorization neondb_owner")
            su.execute("create extension vector with schema extensions")
            su.execute("create extension pgcrypto with schema extensions")
        from app.migrate import migrate

        assert migrate(url)
        assert migrate(url) == []  # running it again changes nothing
        with psycopg.connect(url) as own:
            own.execute("create schema neon_auth")
            own.execute('create table neon_auth."user" (id uuid primary key, email text)')
    os.environ["DATABASE_URL"] = url
    yield url
    with psycopg.connect(ADMIN_DB, autocommit=True) as c:
        c.execute(f"drop database {name} with (force)")


@pytest.fixture(scope="session")
def aws():
    import boto3
    from moto.server import ThreadedMotoServer

    server = ThreadedMotoServer(ip_address="127.0.0.1", port=0, verbose=False)
    server.start()
    host, port = server.get_host_and_port()
    os.environ["AWS_ENDPOINT_URL"] = f"http://{host}:{port}"
    boto3.client("s3", region_name="ap-southeast-1").create_bucket(
        Bucket=BUCKET, CreateBucketConfiguration={"LocationConstraint": "ap-southeast-1"})
    yield
    server.stop()


@pytest.fixture(scope="session")
def client(database, aws):
    from app import auth
    from app.main import app

    class Keys:
        def get_signing_key_from_jwt(self, token):
            return type("K", (), {"key": SIGNING_KEY.public_key()})

    auth._jwks_client = Keys()
    with TestClient(app) as c:
        yield c


def make_token(sub: str, email: str, key=SIGNING_KEY, **extra) -> str:
    now = int(time.time())
    claims = {"sub": sub, "email": email, "emailVerified": True, "name": "", "role": "authenticated",
              "iss": ORIGIN, "aud": ORIGIN, "iat": now, "exp": now + 900, **extra}
    return jwt.encode(claims, key, algorithm="EdDSA")


class TestUser:
    __test__ = False

    def __init__(self, client, admin: bool = False):
        self.id = str(uuid.uuid4())
        self.email = f"test+{self.id[:8]}@proofed.test"
        self.token = make_token(self.id, self.email)
        if admin:
            from app.config import get_settings

            s = get_settings()
            s.admin_emails = f"{s.admin_emails},{self.email}"
        from app.db import service_conn

        with service_conn() as c:
            c.execute('insert into neon_auth."user" (id, email) values (%s, %s)', (self.id, self.email))
        assert client.get("/me", headers=self.h).status_code == 200  # creates the account row

    @property
    def h(self) -> dict:
        return {"Authorization": f"Bearer {self.token}"}


@pytest.fixture
def make_user(client):
    return lambda admin=False: TestUser(client, admin)


def upload_bytes(client, user: TestUser, files: dict[str, bytes], tags: list[str] | None = None) -> dict:
    """What the browser does: ask for upload forms, post each file to S3, then report it."""
    r = client.post("/documents/uploads", headers=user.h, json={
        "files": [{"name": n, "size": len(b), "sha256": hashlib.sha256(b).hexdigest()} for n, b in files.items()],
        "tags": tags or []})
    assert r.status_code == 200, r.text
    for res, data in zip(r.json()["results"], files.values(), strict=True):
        if form := res.get("upload"):
            put = httpx.post(form["url"], data=form["fields"], files={"file": data})
            assert put.status_code in (200, 204), put.text
            assert client.post(f"/documents/{res['id']}/uploaded", headers=user.h).status_code == 200
    return r.json()


def upload(client, user: TestUser, *names: str) -> dict:
    return upload_bytes(client, user, {n: (FIXTURES / n).read_bytes() for n in names})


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
    u = TestUser(client)
    client.post("/collections", headers=u.h, json={"name": "Vendor contracts", "preset": "contracts"})
    upload(client, u, "Northwind Cloud MSA.pdf", "Halcyon Analytics order form.docx",
           "Brightline Facilities agreement.html", "Q3 board pack.pptx")
    wait_ready(client, u)
    upload(client, u, "Halcyon amendment 1.docx")  # later upload: detected as the newer version
    wait_ready(client, u)
    return u
