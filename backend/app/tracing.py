"""Per-question traces. Always kept in memory for the response; sent to Langfuse
when its keys are set (fire-and-forget, never blocks or fails a request)."""

from __future__ import annotations

import logging
import threading
import time
import uuid
from datetime import UTC, datetime

import httpx

from .config import get_settings

log = logging.getLogger("proofed.trace")


class Trace:
    def __init__(self, name: str, user_id: str, input_text: str):
        self.id = str(uuid.uuid4())
        self.name = name
        self.user_id = user_id
        self.input = input_text
        self.t0 = time.monotonic()
        self.started = datetime.now(UTC).isoformat()
        self.spans: list[dict] = []
        self.tokens_in = 0
        self.tokens_out = 0
        self.cost = 0.0

    def span(self, name: str, **data) -> None:
        self.spans.append({"name": name, "at": round(time.monotonic() - self.t0, 3), **data})

    def add_llm(self, result) -> None:
        self.tokens_in += result.tokens_in
        self.tokens_out += result.tokens_out
        self.cost += result.cost

    @property
    def seconds(self) -> float:
        return time.monotonic() - self.t0

    def finish(self, output: str) -> None:
        s = get_settings()
        if not (s.langfuse_public_key and s.langfuse_secret_key):
            return
        now = datetime.now(UTC).isoformat()
        batch = [
            {
                "id": str(uuid.uuid4()),
                "type": "trace-create",
                "timestamp": self.started,
                "body": {
                    "id": self.id,
                    "name": self.name,
                    "userId": self.user_id,
                    "input": self.input,
                    "output": output,
                    "metadata": {"tokens_in": self.tokens_in, "tokens_out": self.tokens_out, "cost": self.cost},
                },
            }
        ]
        for sp in self.spans:
            batch.append(
                {
                    "id": str(uuid.uuid4()),
                    "type": "event-create",
                    "timestamp": now,
                    "body": {"traceId": self.id, "name": sp["name"], "metadata": sp},
                }
            )

        def send() -> None:
            try:
                httpx.post(
                    f"{s.langfuse_host.rstrip('/')}/api/public/ingestion",
                    json={"batch": batch},
                    auth=(s.langfuse_public_key, s.langfuse_secret_key),
                    timeout=3 if s.on_lambda else 10,
                )
            except Exception as e:  # tracing must never break answering
                log.warning("langfuse send failed: %s", type(e).__name__)

        if s.on_lambda:  # a thread would be frozen as soon as the response is sent
            send()
        else:
            threading.Thread(target=send, daemon=True).start()
