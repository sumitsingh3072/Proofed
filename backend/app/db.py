"""Postgres access.

`user_conn` runs every statement as the caller: it switches to the `authenticated`
role and sets `request.jwt.claims`, so `auth.uid()` and RLS apply exactly as they
do for Supabase's own APIs. `service_conn` keeps the connecting role and is used
only by the admin module (aggregates), the ingest job claimer and API-key lookup.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager

from psycopg import Connection
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .config import get_settings

_pool: ConnectionPool | None = None


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        url = get_settings().database_url
        if not url:
            raise RuntimeError("DATABASE_URL is not set")
        # prepare_threshold=None keeps it working behind Supabase's transaction pooler.
        _pool = ConnectionPool(
            url, min_size=1, max_size=10, open=True, kwargs={"autocommit": False, "prepare_threshold": None}
        )
    return _pool


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


@contextmanager
def user_conn(claims: dict) -> Iterator[Connection]:
    with pool().connection() as conn:
        conn.row_factory = dict_row
        with conn.transaction():
            conn.execute("set local role authenticated")
            conn.execute("select set_config('request.jwt.claims', %s, true)", (json.dumps(claims),))
            conn.execute("select set_config('request.jwt.claim.sub', %s, true)", (claims["sub"],))
            yield conn


@contextmanager
def service_conn() -> Iterator[Connection]:
    with pool().connection() as conn:
        conn.row_factory = dict_row
        with conn.transaction():
            yield conn


def owner_claims(user_id: str) -> dict:
    """Claims for background work done on a user's behalf (ingest jobs, eval runs)."""
    return {"sub": user_id, "role": "authenticated", "aud": "authenticated"}
