"""Files in the private S3 bucket.

The database keeps only paths ({user_id}/{document_id}/{filename}), never the bucket
name or a full URL. Browsers upload and download with links made on demand from the
current bucket, and those links expire quickly."""

from __future__ import annotations

import os
from functools import lru_cache
from urllib.parse import quote

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from .config import get_settings

UPLOAD_SECONDS = 600
DOWNLOAD_SECONDS = 60


def aws_client(service: str, **kwargs):
    """On Lambda the function's role signs the calls; locally the access key from .env does."""
    s = get_settings()
    if s.aws_access_key_id and not s.on_lambda:
        kwargs |= {"aws_access_key_id": s.aws_access_key_id, "aws_secret_access_key": s.aws_secret_access_key}
    return boto3.client(service, region_name=s.aws_region, **kwargs)


@lru_cache
def _s3():
    # The regional address matters: links to the global one are redirected, which breaks browser uploads.
    endpoint = os.environ.get("AWS_ENDPOINT_URL") or f"https://s3.{get_settings().aws_region}.amazonaws.com"
    return aws_client("s3", endpoint_url=endpoint, config=Config(signature_version="s3v4"))


def _bucket() -> str:
    name = get_settings().s3_bucket
    if not name:
        raise RuntimeError("S3_BUCKET is not set")
    return name


def object_path(user_id: str, document_id: str, filename: str) -> str:
    return f"{user_id}/{document_id}/{filename}"


def export_path(user_id: str, export_id: str) -> str:
    """Under exports/, which a bucket lifecycle rule empties after a day."""
    return f"exports/{user_id}/{export_id}.zip"


def upload_form(path: str, max_bytes: int) -> dict:
    """A form the browser can post one file to, straight to S3. S3 enforces the size."""
    return _s3().generate_presigned_post(
        _bucket(), path, Conditions=[["content-length-range", 1, max_bytes]], ExpiresIn=UPLOAD_SECONDS
    )


def size(path: str) -> int | None:
    """Size in bytes, or None when there is no such file."""
    try:
        return _s3().head_object(Bucket=_bucket(), Key=path)["ContentLength"]
    except ClientError as e:
        if e.response["ResponseMetadata"]["HTTPStatusCode"] == 404:
            return None
        raise


def upload(path: str, data: bytes, content_type: str = "application/octet-stream") -> None:
    _s3().put_object(Bucket=_bucket(), Key=path, Body=data, ContentType=content_type)


def download(path: str) -> bytes:
    return _s3().get_object(Bucket=_bucket(), Key=path)["Body"].read()


def remove(paths: list[str]) -> None:
    for i in range(0, len(paths), 1000):
        r = _s3().delete_objects(
            Bucket=_bucket(), Delete={"Objects": [{"Key": p} for p in paths[i : i + 1000]], "Quiet": True}
        )
        if r.get("Errors"):
            raise RuntimeError(f"could not delete {len(r['Errors'])} files")


def list_prefix(prefix: str) -> list[str]:
    pages = _s3().get_paginator("list_objects_v2").paginate(Bucket=_bucket(), Prefix=prefix)
    return [o["Key"] for page in pages for o in page.get("Contents", [])]


def remove_user(user_id: str) -> None:
    """Everything the account ever stored, including half-finished uploads and exports."""
    remove(list_prefix(f"{user_id}/") + list_prefix(f"exports/{user_id}/"))


def signed_url(path: str, seconds: int = DOWNLOAD_SECONDS, download_as: str | None = None) -> str:
    params = {"Bucket": _bucket(), "Key": path}
    if download_as:
        params["ResponseContentDisposition"] = f"attachment; filename*=UTF-8''{quote(download_as)}"
    return _s3().generate_presigned_url("get_object", Params=params, ExpiresIn=seconds)
