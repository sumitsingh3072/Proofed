"""Background jobs: ingest a document, run evals, build an export.

With SQS_QUEUE_URL set, jobs go to SQS and app/worker.py runs them. Without it (local
work and tests) they run one at a time in a thread of this process.

Send only after the transaction that wrote the job's row has committed. Otherwise the
worker can start before the row is visible."""

from __future__ import annotations

import json
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache

from .config import get_settings
from .storage import aws_client

log = logging.getLogger("proofed.queue")
_local = ThreadPoolExecutor(max_workers=1, thread_name_prefix="proofed-jobs")


@lru_cache
def _sqs():
    return aws_client("sqs")


def send(kind: str, owner: str, id: str, delay: int = 0) -> None:
    job = {"kind": kind, "owner": owner, "id": id}
    s = get_settings()
    if s.sqs_queue_url:
        _sqs().send_message(QueueUrl=s.sqs_queue_url, MessageBody=json.dumps(job), DelaySeconds=delay)
    elif s.on_lambda:
        raise RuntimeError("SQS_QUEUE_URL is not set")
    else:
        _local.submit(_run_local, job, delay)


def _run_local(job: dict, delay: int) -> None:
    from .worker import run

    time.sleep(min(delay, 1))
    try:
        run(job)
    except Exception:
        log.exception("job failed: %s", job)
