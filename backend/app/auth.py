"""Caller identity: verify the Supabase access token (or a personal API key)."""

from __future__ import annotations

import hashlib
import time
from dataclasses import dataclass, field

import jwt
from fastapi import Depends, HTTPException, Request
from jwt import PyJWKClient

from .config import get_settings

_jwks_client: PyJWKClient | None = None


@dataclass
class Caller:
    user_id: str
    email: str
    claims: dict = field(default_factory=dict)
    token: str = ""  # the raw JWT, forwarded to Supabase Storage; empty for API-key callers

    @property
    def is_admin(self) -> bool:
        return (self.claims.get("app_metadata") or {}).get("role") == "admin"


def _jwks() -> PyJWKClient:
    global _jwks_client
    if _jwks_client is None:
        _jwks_client = PyJWKClient(get_settings().jwks_url, cache_keys=True, lifespan=600)
    return _jwks_client


def verify_jwt(token: str) -> dict:
    """Return the token's claims, or raise 401. Accepts the project's asymmetric
    signing keys (JWKS) and, if configured, the legacy HS256 secret."""
    s = get_settings()
    try:
        header = jwt.get_unverified_header(token)
    except jwt.PyJWTError as e:
        raise HTTPException(401, "Invalid token") from e
    alg = header.get("alg", "")
    opts = {"require": ["exp", "sub"]}
    try:
        if alg == "HS256":
            if not s.supabase_jwt_secret:
                raise HTTPException(401, "Invalid token")
            claims = jwt.decode(token, s.supabase_jwt_secret, algorithms=["HS256"], audience="authenticated", options=opts)
        else:
            key = _jwks().get_signing_key_from_jwt(token)
            claims = jwt.decode(token, key.key, algorithms=[alg], audience="authenticated", options=opts)
    except jwt.ExpiredSignatureError as e:
        raise HTTPException(401, "Token expired") from e
    except HTTPException:
        raise
    except Exception as e:  # bad signature, wrong audience, unreachable JWKS
        raise HTTPException(401, "Invalid token") from e
    if claims.get("role") != "authenticated":
        raise HTTPException(401, "Invalid token")
    return claims


def hash_api_key(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def _from_api_key(secret: str) -> Caller:
    from .db import service_conn

    with service_conn() as conn:
        row = conn.execute("select public.resolve_api_key(%s) as owner", (hash_api_key(secret),)).fetchone()
        owner = row["owner"] if row else None
        if not owner:
            raise HTTPException(401, "Invalid API key")
        found = conn.execute("select email from auth.users where id = %s", (owner,)).fetchone()
    now = int(time.time())
    claims = {"sub": str(owner), "role": "authenticated", "aud": "authenticated", "exp": now + 300, "app_metadata": {}}
    return Caller(user_id=str(owner), email=found["email"] if found else "", claims=claims)


def current_user(request: Request) -> Caller:
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        raise HTTPException(401, "Sign in first")
    token = header[7:].strip()
    if token.startswith("pf_live_"):
        return _from_api_key(token)
    claims = verify_jwt(token)
    return Caller(user_id=claims["sub"], email=claims.get("email", ""), claims=claims, token=token)


def require_admin(caller: Caller = Depends(current_user)) -> Caller:
    """Admin routes answer 404 to everyone else, so their existence isn't revealed."""
    if not caller.is_admin or not caller.token:
        raise HTTPException(404, "Not found")
    if get_settings().admin_require_mfa and caller.claims.get("aal") != "aal2":
        raise HTTPException(404, "Not found")
    return caller
