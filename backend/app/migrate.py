"""Applies backend/migrations/*.sql in order, each in its own transaction.

    uv run python -m app.migrate
"""

from __future__ import annotations

from pathlib import Path

import psycopg

from .config import get_settings

FOLDER = Path(__file__).resolve().parent.parent / "migrations"


def migrate(url: str) -> list[str]:
    done: list[str] = []
    with psycopg.connect(url, autocommit=True, prepare_threshold=None) as conn:
        conn.execute("create table if not exists public.schema_migrations "
                     "(name text primary key, applied_at timestamptz not null default now())")
        applied = {r[0] for r in conn.execute("select name from public.schema_migrations").fetchall()}
        for f in sorted(FOLDER.glob("*.sql")):
            if f.name in applied:
                continue
            with conn.transaction():
                conn.execute(f.read_text(encoding="utf-8"))  # no parameters, so many statements are allowed
                conn.execute("insert into public.schema_migrations (name) values (%s)", (f.name,))
            done.append(f.name)
    return done


if __name__ == "__main__":
    url = get_settings().database_url
    if not url:
        raise SystemExit("DATABASE_URL is not set")
    names = migrate(url)
    print("Applied: " + ", ".join(names) if names else "Database is up to date.")
