"""Small key-value store for chat memory: Upstash Redis over REST when configured,
otherwise an in-process dict (fine for one API process)."""

from __future__ import annotations

import json
import threading

import httpx

from .config import get_settings

_mem: dict[str, str] = {}
_lock = threading.Lock()


def _upstash(*cmd: str):
    s = get_settings()
    r = httpx.post(
        s.upstash_redis_rest_url,
        json=list(cmd),
        headers={"Authorization": f"Bearer {s.upstash_redis_rest_token}"},
        timeout=5,
    )
    r.raise_for_status()
    return r.json().get("result")


def _remote() -> bool:
    s = get_settings()
    return bool(s.upstash_redis_rest_url and s.upstash_redis_rest_token)


def get_json(key: str):
    try:
        raw = _upstash("GET", key) if _remote() else _mem.get(key)
    except httpx.HTTPError:
        raw = _mem.get(key)
    return json.loads(raw) if raw else None


def set_json(key: str, value, ttl_seconds: int = 7 * 86400) -> None:
    raw = json.dumps(value)
    with _lock:
        _mem[key] = raw
    if _remote():
        try:
            _upstash("SET", key, raw, "EX", str(ttl_seconds))
        except httpx.HTTPError:
            pass


def delete(key: str) -> None:
    with _lock:
        _mem.pop(key, None)
    if _remote():
        try:
            _upstash("DEL", key)
        except httpx.HTTPError:
            pass
