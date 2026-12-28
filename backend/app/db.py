"""Postgres access.

`user_conn` runs every statement as one user: it switches to the restricted
`proofed_app` role and sets `app.user_id` for the transaction, so row level security
applies. `service_conn` keeps the connecting role and is used only for accounts, app
settings, the admin module, job claiming and API-key lookup.

Both settings are transaction-local, which is what Neon's pooled connection string
(PgBouncer in transaction mode) needs.
"""

from __future__ import annotations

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
        s = get_settings()
        if not s.database_url:
            raise RuntimeError("DATABASE_URL is not set")
        # Neon drops connections when it scales to zero, and Lambda freezes between
        # requests, so each connection is checked before it is handed out.
        _pool = ConnectionPool(
            s.database_url, min_size=0, max_size=3 if s.on_lambda else 10, open=True, max_idle=120,
            check=ConnectionPool.check_connection, kwargs={"autocommit": False, "prepare_threshold": None},
        )
    return _pool


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


@contextmanager
def user_conn(user_id: str) -> Iterator[Connection]:
    with pool().connection() as conn:
        conn.row_factory = dict_row
        with conn.transaction():
            conn.execute("set local role proofed_app")
            conn.execute("select set_config('app.user_id', %s, true)", (user_id,))
            yield conn


@contextmanager
def service_conn() -> Iterator[Connection]:
    with pool().connection() as conn:
        conn.row_factory = dict_row
        with conn.transaction():
            yield conn
