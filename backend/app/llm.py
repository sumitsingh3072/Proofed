"""Every LLM call goes through here: Gemini via google-genai, a per-minute pacer,
retry with backoff on 429/5xx, and token counts for tracing and cost.

When no Gemini key is configured, `available()` is False and callers use their
offline (extractive) paths instead."""

from __future__ import annotations

import json
import re
import threading
import time
from collections import deque
from dataclasses import dataclass

from .config import get_settings

# Gemini Flash list price per 1M tokens (used only for the cost estimate shown in evals).
PRICE_IN = 0.30
PRICE_OUT = 2.50


@dataclass
class LLMResult:
    text: str
    tokens_in: int = 0
    tokens_out: int = 0
    seconds: float = 0.0

    @property
    def cost(self) -> float:
        return (self.tokens_in * PRICE_IN + self.tokens_out * PRICE_OUT) / 1_000_000


class LLMUnavailable(RuntimeError):
    pass


class _Pacer:
    def __init__(self) -> None:
        self.calls: deque[float] = deque()
        self.lock = threading.Lock()

    def wait(self, per_minute: int) -> None:
        while True:
            with self.lock:
                now = time.monotonic()
                while self.calls and now - self.calls[0] > 60:
                    self.calls.popleft()
                if len(self.calls) < per_minute:
                    self.calls.append(now)
                    return
                sleep_for = 60 - (now - self.calls[0]) + 0.05
            time.sleep(sleep_for)


_pacer = _Pacer()
_clients: dict[str, object] = {}
# Per key: monotonic time until which calls are skipped after a daily-quota 429.
_blocked_until: dict[str, float] = {}
# Models that rejected a thinking setting; they are called without one.
_no_thinking: set[str] = set()


def _retry_seconds(e: Exception) -> float:
    """Server-suggested wait from a 429 (e.g. retryDelay '49520s'), 0 if none."""
    m = re.search(r"retryDelay'?\"?:\s*'?\"?(\d+(?:\.\d+)?)s", str(e))
    return float(m.group(1)) if m else 0.0


def _is_daily_quota(e: Exception) -> bool:
    return "PerDay" in str(e) or _retry_seconds(e) > 120


def _thinking(model: str, short: bool):
    """Keep thinking small on short structured calls (dates, version checks, rewrites, judging),
    so it neither slows them down nor uses up the output budget and leaves empty text."""
    if not short or model in _no_thinking:
        return None
    from google.genai import types

    if "gemini-2" in model:
        return types.ThinkingConfig(thinking_budget=0)
    return types.ThinkingConfig(thinking_level="minimal")


def available(api_key: str | None = None) -> bool:
    return bool(api_key or get_settings().gemini_api_key)


def _client(key: str):
    if key not in _clients:
        from google import genai

        _clients[key] = genai.Client(api_key=key)
    return _clients[key]


def generate(prompt: str, *, system: str = "", api_key: str | None = None, json_mode: bool = False,
             temperature: float = 0.1, max_tokens: int = 1024) -> LLMResult:
    s = get_settings()
    key = api_key or s.gemini_api_key
    if not key:
        raise LLMUnavailable("No Gemini API key configured")
    if time.monotonic() < _blocked_until.get(key, 0):
        raise LLMUnavailable("Gemini daily quota used up for this key")
    from google.genai import errors, types

    model = s.gemini_model
    short = json_mode or max_tokens <= 200

    def config():
        return types.GenerateContentConfig(
            system_instruction=system or None,
            temperature=temperature,
            # Thinking models count thinking against this limit; leave room so short answers aren't empty.
            max_output_tokens=max(max_tokens, 512),
            response_mime_type="application/json" if json_mode else None,
            thinking_config=_thinking(model, short),
        )

    delay = 2.0
    last: Exception | None = None
    for _attempt in range(4):
        _pacer.wait(s.llm_requests_per_minute)
        t0 = time.monotonic()
        try:
            resp = _client(key).models.generate_content(model=model, contents=prompt, config=config())
            usage = getattr(resp, "usage_metadata", None)
            text = resp.text or ""
            if not text.strip():
                raise LLMUnavailable("Gemini returned no text")
            return LLMResult(
                text=text,
                tokens_in=getattr(usage, "prompt_token_count", 0) or 0,
                tokens_out=getattr(usage, "candidates_token_count", 0) or 0,
                seconds=time.monotonic() - t0,
            )
        except errors.APIError as e:
            last = e
            code = getattr(e, "code", 0)
            if code == 400 and "thinking" in str(e).lower() and model not in _no_thinking:
                _no_thinking.add(model)
                continue
            if code == 429 and _is_daily_quota(e):
                # Retrying won't help until the quota resets: skip Gemini for this key until then.
                _blocked_until[key] = time.monotonic() + max(_retry_seconds(e), 600)
                raise LLMUnavailable("Gemini daily quota used up for this key") from e
            if code in (429, 500, 502, 503, 504):
                time.sleep(max(delay, min(_retry_seconds(e), 30)))
                delay = min(delay * 2, 30)
                continue
            raise
    raise LLMUnavailable(f"Gemini kept failing: {last}")


def parse_json(text: str) -> dict:
    """Tolerant JSON parse: strips code fences and trailing prose."""
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t)
    try:
        return json.loads(t)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", t, re.S)
        return json.loads(m.group(0)) if m else {}
