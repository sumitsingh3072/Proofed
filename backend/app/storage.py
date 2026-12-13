"""Supabase Storage, called with the caller's own token so the bucket policy applies.
Paths are always {user_id}/{document_id}/{filename} in the private bucket `documents`."""

from __future__ import annotations

from urllib.parse import quote

import httpx

from .config import get_settings

BUCKET = "documents"

# Files waiting for the in-process ingest worker, keyed by document id. The worker
# runs without the user's token, so the upload hands it the bytes directly.
_pending: dict[str, bytes] = {}


def object_path(user_id: str, document_id: str, filename: str) -> str:
    return f"{user_id}/{document_id}/{filename}"


def _headers(token: str) -> dict[str, str]:
    s = get_settings()
    return {"Authorization": f"Bearer {token}", "apikey": s.supabase_anon_key}


def _url(path: str) -> str:
    return f"{get_settings().supabase_url.rstrip('/')}/storage/v1/{path}"


def upload(token: str, path: str, data: bytes, content_type: str) -> None:
    r = httpx.post(
        _url(f"object/{BUCKET}/{quote(path)}"),
        content=data,
        headers={**_headers(token), "Content-Type": content_type or "application/octet-stream", "x-upsert": "true"},
        timeout=60,
    )
    if r.status_code >= 300:
        raise RuntimeError(f"storage upload failed ({r.status_code})")


def download(token: str, path: str) -> bytes:
    r = httpx.get(_url(f"object/authenticated/{BUCKET}/{quote(path)}"), headers=_headers(token), timeout=60)
    if r.status_code >= 300:
        raise RuntimeError(f"storage download failed ({r.status_code})")
    return r.content


def remove(token: str, paths: list[str]) -> None:
    if not paths:
        return
    r = httpx.request(
        "DELETE", _url(f"object/{BUCKET}"), json={"prefixes": paths}, headers=_headers(token), timeout=60
    )
    if r.status_code >= 300:
        raise RuntimeError(f"storage delete failed ({r.status_code})")


def list_prefix(token: str, prefix: str) -> list[str]:
    r = httpx.post(
        _url(f"object/list/{BUCKET}"),
        json={"prefix": prefix, "limit": 1000},
        headers=_headers(token),
        timeout=30,
    )
    if r.status_code >= 300:
        raise RuntimeError(f"storage list failed ({r.status_code})")
    return [item["name"] for item in r.json()]


def signed_url(token: str, path: str, seconds: int = 60) -> str:
    r = httpx.post(
        _url(f"object/sign/{BUCKET}/{quote(path)}"), json={"expiresIn": seconds}, headers=_headers(token), timeout=30
    )
    if r.status_code >= 300:
        raise RuntimeError(f"storage sign failed ({r.status_code})")
    return f"{get_settings().supabase_url.rstrip('/')}/storage/v1{r.json()['signedURL']}"


def hand_to_worker(document_id: str, data: bytes) -> None:
    _pending[document_id] = data


def take_for_worker(document_id: str) -> bytes | None:
    return _pending.pop(document_id, None)


def peek_for_worker(document_id: str) -> bytes | None:
    return _pending.get(document_id)
