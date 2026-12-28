"""The Lambda entry points and the SQS path."""

import json
import time

import boto3

from app import queue, storage, worker
from app.config import get_settings

from .conftest import upload, wait_ready


class Context:
    def get_remaining_time_in_millis(self):
        return 900_000


def test_jobs_travel_through_sqs_to_the_worker(client, make_user, monkeypatch):
    u = make_user()
    sqs = boto3.client("sqs", region_name="ap-southeast-1")
    url = sqs.create_queue(QueueName="proofed-jobs")["QueueUrl"]
    monkeypatch.setattr(get_settings(), "sqs_queue_url", url)
    queue._sqs.cache_clear()
    upload(client, u, "Halcyon Analytics order form.docx")
    assert client.get("/documents", headers=u.h).json()[0]["status"] == "queued"
    got = sqs.receive_message(QueueUrl=url, WaitTimeSeconds=1)["Messages"]
    event = {"Records": [{"body": m["Body"]} for m in got]}
    worker.handler(event, Context())
    assert wait_ready(client, u)[0]["status"] == "ready"
    sections = client.get("/documents", headers=u.h).json()[0]["sections"]
    worker.handler(event, Context())  # SQS may deliver twice
    assert client.get("/documents", headers=u.h).json()[0]["sections"] == sections


def test_failing_job_is_tried_three_times(client, make_user, monkeypatch):
    from app.ingest import runner

    u = make_user()
    sent = []
    monkeypatch.setattr(queue, "send", lambda *a, **k: sent.append((a, k)))
    upload(client, u, "Halcyon Analytics order form.docx")
    monkeypatch.setattr(runner, "parse", lambda *a: 1 / 0)
    for n in range(1, 4):
        assert len(sent) == n
        runner.run(*sent[-1][0][1:])
    assert len(sent) == 3
    d = client.get("/documents", headers=u.h).json()[0]
    assert d["status"] == "failed" and "after 3 tries" in d["error"]


def test_function_url_event_reaches_the_api(client, make_user):
    from app.lambda_api import handler

    u = make_user()
    event = {
        "version": "2.0", "routeKey": "$default", "rawPath": "/me", "rawQueryString": "",
        "headers": {"authorization": f"Bearer {u.token}", "host": "x.lambda-url.ap-southeast-1.on.aws",
                    "origin": "http://localhost:3000"},
        "requestContext": {"http": {"method": "GET", "path": "/me", "sourceIp": "1.2.3.4", "protocol": "HTTP/1.1"},
                           "stage": "$default", "timeEpoch": int(time.time() * 1000)},
        "isBase64Encoded": False,
    }
    r = handler(event, Context())
    assert r["statusCode"] == 200 and json.loads(r["body"])["email"] == u.email
    assert r["headers"]["access-control-allow-origin"] == "http://localhost:3000"


def test_links_use_the_regional_address(client, monkeypatch):
    """Links to the global S3 address are redirected, which browsers refuse for uploads."""
    monkeypatch.delenv("AWS_ENDPOINT_URL")
    storage._s3.cache_clear()
    try:
        assert "s3.ap-southeast-1.amazonaws.com" in storage.upload_form("u/d/f.pdf", 10)["url"]
        assert "s3.ap-southeast-1.amazonaws.com" in storage.signed_url("u/d/f.pdf")
    finally:
        storage._s3.cache_clear()
