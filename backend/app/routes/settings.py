"""Retrieval profile, model, CI thresholds, the user's Gemini key, personal API keys, playground."""

from __future__ import annotations

import secrets
import uuid

from fastapi import APIRouter, Depends, HTTPException
from psycopg import Connection
from pydantic import BaseModel

from .. import llm, usersettings
from ..auth import Caller, current_user, hash_api_key
from ..retrieval.search import playground
from .common import conn_for, relative_day, writable

router = APIRouter()


def keys_out(conn: Connection) -> list[dict]:
    rows = conn.execute("select id, name, prefix, last_used_at from api_keys order by created_at").fetchall()
    return [{"id": str(r["id"]), "name": r["name"], "prefix": r["prefix"],
             "lastUsed": f"Last used {relative_day(r['last_used_at']).lower()}" if r["last_used_at"] else "Never used"}
            for r in rows]


@router.get("/settings")
def get_settings_(conn: Connection = Depends(conn_for)):
    last4 = usersettings.gemini_key_last4(conn)
    return {
        "profile": usersettings.profile(conn),
        "thresholds": usersettings.thresholds(conn),
        "geminiKeyLast4": last4,
        "serverKey": llm.available(),
        "apiKeys": keys_out(conn),
    }


@router.put("/settings/profile")
def put_profile(body: dict, _: Caller = Depends(writable), conn: Connection = Depends(conn_for)):
    p = body
    if not 100 <= int(p.get("sectionTokens", 400)) <= 1200:
        raise HTTPException(400, "Section size must be 100 to 1,200 tokens")
    if not 1 <= int(p.get("keepAfterRerank", 5)) <= 20 or not 1 <= int(p.get("candidates", 20)) <= 100:
        raise HTTPException(400, "Keep 1 to 20 sections and 1 to 100 candidates")
    if not 0 <= float(p.get("keywordWeight", 0.4)) <= 1 or not 1 <= int(p.get("maxHops", 3)) <= 3:
        raise HTTPException(400, "Keyword weight is 0 to 1; hops are 1 to 3")
    return usersettings.save_profile(conn, p)


@router.put("/settings/thresholds")
def put_thresholds(body: dict, _: Caller = Depends(writable), conn: Connection = Depends(conn_for)):
    return usersettings.save_thresholds(conn, body)


class KeyIn(BaseModel):
    key: str


@router.put("/settings/gemini-key")
def put_gemini_key(body: KeyIn, _: Caller = Depends(writable), conn: Connection = Depends(conn_for)):
    k = body.key.strip()
    if not k:
        usersettings.clear_gemini_key(conn)
        return {"geminiKeyLast4": ""}
    if len(k) < 20:
        raise HTTPException(400, "That doesn't look like a Gemini API key")
    return {"geminiKeyLast4": usersettings.save_gemini_key(conn, k)}


class ApiKeyIn(BaseModel):
    name: str


@router.post("/settings/api-keys")
def create_api_key(body: ApiKeyIn, _: Caller = Depends(writable), conn: Connection = Depends(conn_for)):
    secret = "pf_live_" + secrets.token_urlsafe(24)
    name = body.name.strip()[:60] or "API key"
    conn.execute("insert into api_keys (name, prefix, key_hash) values (%s, %s, %s)",
                 (name, f"pf_live_…{secret[-4:]}", hash_api_key(secret)))
    return {"secret": secret, "apiKeys": keys_out(conn)}


@router.delete("/settings/api-keys/{kid}")
def revoke_api_key(kid: str, conn: Connection = Depends(conn_for)):
    try:
        uuid.UUID(kid)
    except ValueError as e:
        raise HTTPException(404, "Key not found") from e
    conn.execute("delete from api_keys where id = %s", (kid,))
    return {"apiKeys": keys_out(conn)}


class PlaygroundIn(BaseModel):
    query: str
    profile: dict | None = None


@router.post("/playground")
def run_playground(body: PlaygroundIn, _: Caller = Depends(current_user), conn: Connection = Depends(conn_for)):
    if not body.query.strip():
        raise HTTPException(400, "Type a query")
    prof = {**usersettings.profile(conn), **(body.profile or {})}
    return playground(conn, body.query.strip(), prof)
