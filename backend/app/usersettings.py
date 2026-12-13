"""Per-user settings: retrieval profile, eval thresholds and the user's own Gemini key
(encrypted with pgcrypto; only the last 4 characters are ever returned)."""

from __future__ import annotations

from psycopg import Connection
from psycopg.types.json import Jsonb

from .config import get_settings

DEFAULT_PROFILE = {
    "version": 1,
    "sectionTokens": 400,
    "overlap": 50,
    "candidates": 20,
    "keepAfterRerank": 5,
    "keywordWeight": 0.4,
    "maxHops": 3,
    "reranker": "MiniLM-L6 cross-encoder",
    "model": "gemini",
}
DEFAULT_THRESHOLDS = {"faithfulness": 0.85, "relevance": 0.80, "recall": 0.75, "p95": 6, "cost": 0.005}


def profile(conn: Connection) -> dict:
    row = conn.execute(
        "select version, settings from retrieval_profiles order by version desc limit 1"
    ).fetchone()
    if not row:
        return dict(DEFAULT_PROFILE)
    return {**DEFAULT_PROFILE, **row["settings"], "version": row["version"]}


def save_profile(conn: Connection, p: dict) -> dict:
    cur = profile(conn)
    version = cur["version"] + 1
    allowed = {k: p[k] for k in DEFAULT_PROFILE if k in p and k != "version"}
    settings = {**{k: v for k, v in cur.items() if k != "version"}, **allowed}
    conn.execute(
        "insert into retrieval_profiles (version, settings) values (%s, %s)", (version, Jsonb(settings))
    )
    return {**settings, "version": version}


def _ensure_row(conn: Connection) -> None:
    conn.execute("insert into user_settings default values on conflict (owner_id) do nothing")


def thresholds(conn: Connection) -> dict:
    row = conn.execute("select thresholds from user_settings").fetchone()
    return {**DEFAULT_THRESHOLDS, **(row["thresholds"] if row else {})}


def save_thresholds(conn: Connection, t: dict) -> dict:
    _ensure_row(conn)
    clean = {k: float(t[k]) for k in DEFAULT_THRESHOLDS if k in t}
    merged = {**thresholds(conn), **clean}
    conn.execute("update user_settings set thresholds = %s, updated_at = now()", (Jsonb(merged),))
    return merged


def _key() -> str:
    k = get_settings().secrets_encryption_key
    if not k:
        raise RuntimeError("SECRETS_ENCRYPTION_KEY is not set")
    return k


def save_gemini_key(conn: Connection, secret: str) -> str:
    _ensure_row(conn)
    last4 = secret[-4:]
    conn.execute(
        "update user_settings set gemini_key_enc = extensions.pgp_sym_encrypt(%s, %s), gemini_key_last4 = %s, "
        "updated_at = now()",
        (secret, _key(), last4),
    )
    return last4


def clear_gemini_key(conn: Connection) -> None:
    conn.execute("update user_settings set gemini_key_enc = null, gemini_key_last4 = null")


def gemini_key_last4(conn: Connection) -> str:
    row = conn.execute("select gemini_key_last4 from user_settings").fetchone()
    return (row and row["gemini_key_last4"]) or ""


def gemini_key(conn: Connection) -> str | None:
    """The user's own key if they saved one; callers fall back to the server key."""
    if not get_settings().secrets_encryption_key:
        return None
    row = conn.execute(
        "select extensions.pgp_sym_decrypt(gemini_key_enc, %s) as k from user_settings where gemini_key_enc is not null",
        (_key(),),
    ).fetchone()
    return row["k"] if row else None
