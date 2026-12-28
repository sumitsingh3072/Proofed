"""Runs background jobs. On Lambda, SQS calls `handler` with one job at a time."""

from __future__ import annotations

import json
import logging
import time

from . import evals, exports
from .ingest import runner

log = logging.getLogger("proofed.worker")
logging.getLogger().setLevel(logging.INFO)

# Stop starting new work this long before Lambda would cut the function off.
MARGIN_SECONDS = 120


def run(job: dict, deadline: float | None = None) -> None:
    """`deadline` is a time.monotonic() value; long eval runs continue in a new job after it."""
    kind, owner, id = job["kind"], job["owner"], job["id"]
    if kind == "ingest":
        runner.run(owner, id)
    elif kind == "eval":
        evals.run(owner, id, deadline)
    elif kind == "export":
        exports.run(owner, id)
    else:
        log.error("unknown job kind %r", kind)


def handler(event: dict, context) -> None:
    deadline = time.monotonic() + context.get_remaining_time_in_millis() / 1000 - MARGIN_SECONDS
    for record in event["Records"]:
        run(json.loads(record["body"]), deadline)
