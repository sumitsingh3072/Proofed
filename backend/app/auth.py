"""Caller identity: verify the Neon Auth token (or a personal API key), then load the account.

The account row is created on the first call. That is where paused sign-ups are
enforced, and every call checks that the account isn't suspended."""

from __future__ import annotations

import hashlib
import uuid
from dataclasses import dataclass

import jwt
from fastapi import Depends, HTTPException, Request
from jwt import PyJWKClient

from .config import get_settings
from .db import service_conn

_jwks_client: PyJWKClient | None = None
SUSPENDED = "This account is suspended."


@dataclass
class Caller:
    user_id: str
    email: str
    name: str = ""
    is_admin: bool = False
    via_api_key: bool = False


def _jwks() -> PyJWKClient:
    global _jwks_client
    if _jwks_client is None:
        _jwks_client = PyJWKClient(get_settings().jwks_url, cache_keys=True, lifespan=600)
    return _jwks_client


def verify_jwt(token: str) -> dict:
    """Return the token's claims, or raise 401. Only Neon Auth's EdDSA keys are accepted."""
    s = get_settings()
    try:
        key = _jwks().get_signing_key_from_jwt(token)
        claims = jwt.decode(token, key.key, algorithms=["EdDSA"], audience=s.issuer, issuer=s.issuer,
                            options={"require": ["exp", "sub", "iss", "aud"]})
        claims["sub"] = str(uuid.UUID(claims["sub"]))
    except jwt.ExpiredSignatureError as e:
        raise HTTPException(401, "Token expired") from e
    except Exception as e:  # bad signature, wrong audience, unreachable JWKS
        raise HTTPException(401, "Invalid token") from e
    if claims.get("role") == "anonymous" or not claims.get("email"):
        raise HTTPException(401, "Invalid token")
    return claims


def hash_api_key(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def _from_api_key(secret: str) -> Caller:
    with service_conn() as conn:
        row = conn.execute("select public.resolve_api_key(%s) as owner", (hash_api_key(secret),)).fetchone()
        owner = row["owner"] if row else None
        if not owner:
            raise HTTPException(401, "Invalid API key")
        email = conn.execute("select email from accounts where id = %s", (owner,)).fetchone()["email"]
    return Caller(user_id=str(owner), email=email, via_api_key=True)


def _load_account(user_id: str, email: str, name: str) -> None:
    with service_conn() as conn:
        a = conn.execute("select email, suspended_at, last_seen_at < now() - interval '1 hour' as stale "
                         "from accounts where id = %s", (user_id,)).fetchone()
        if a is None:
            if conn.execute("select signups_paused from app_settings where id = 1").fetchone()["signups_paused"]:
                raise HTTPException(403, "Sign-ups are paused right now. Try again later.")
            # Two first requests can race; the second one waits, then does nothing.
            conn.execute("insert into accounts (id, email) values (%s, %s) on conflict do nothing", (user_id, email))
            conn.execute("insert into profiles (owner_id, name) values (%s, %s) on conflict do nothing", (user_id, name))
            return
        if a["suspended_at"]:
            raise HTTPException(403, SUSPENDED)
        if a["stale"] or a["email"] != email:
            conn.execute("update accounts set last_seen_at = now(), email = %s where id = %s", (email, user_id))


def current_user(request: Request) -> Caller:
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        raise HTTPException(401, "Sign in first")
    token = header[7:].strip()
    if token.startswith("pf_live_"):
        return _from_api_key(token)
    claims = verify_jwt(token)
    # Neon Auth can be set to let unverified people in. Proofed never does: ADMIN_EMAILS
    # is only safe when the person has proved they own the address.
    if claims.get("emailVerified") is not True:
        raise HTTPException(403, "Verify your email first.")
    email, name = claims["email"].lower(), (claims.get("name") or "").strip()[:80]
    _load_account(claims["sub"], email, name)
    return Caller(user_id=claims["sub"], email=email, name=name, is_admin=email in get_settings().admins)


def require_admin(caller: Caller = Depends(current_user)) -> Caller:
    """Admin routes answer 404 to everyone else, so their existence isn't revealed.
    API keys never carry admin rights."""
    if not caller.is_admin:
        raise HTTPException(404, "Not found")
    return caller
