"""Settings, read from environment variables or backend/.env. See .env.example for the list."""

import os
from functools import lru_cache
from urllib.parse import urlsplit

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=os.environ.get("PROOFED_ENV_FILE", ".env"), extra="ignore")

    # Neon
    database_url: str = ""
    neon_auth_base_url: str = ""  # https://<endpoint>.neonauth.<region>.aws.neon.tech/<db>/auth
    admin_emails: str = ""  # comma-separated; these verified accounts see /admin

    # AWS. The access key is for running on your own machine; on Lambda the function's role is used.
    aws_region: str = "ap-southeast-1"
    aws_access_key_id: str = ""
    aws_secret_access_key: str = ""
    s3_bucket: str = ""
    sqs_queue_url: str = ""

    # LLM
    gemini_api_key: str = ""
    gemini_model: str = "gemini-flash-latest"
    llm_requests_per_minute: int = 12

    # Models
    embed_model: str = "BAAI/bge-small-en-v1.5"
    rerank_model: str = "Xenova/ms-marco-MiniLM-L-6-v2"
    embedder: str = "fastembed"  # "fastembed" or "hash" (tests without model downloads)
    model_cache_dir: str = ".cache/models"
    model_threads: int = 0  # ONNX threads for embed/rerank; 0 = all cores. Set 2 on a 2-vCPU host.

    # Redis (optional; in-process fallback when unset)
    upstash_redis_rest_url: str = ""
    upstash_redis_rest_token: str = ""

    # Tracing (optional)
    langfuse_public_key: str = ""
    langfuse_secret_key: str = ""
    langfuse_host: str = "https://cloud.langfuse.com"

    # App
    secrets_encryption_key: str = ""
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    commit_sha: str = "local"

    @property
    def jwks_url(self) -> str:
        return f"{self.neon_auth_base_url.rstrip('/')}/.well-known/jwks.json" if self.neon_auth_base_url else ""

    @property
    def issuer(self) -> str:
        """Neon Auth signs tokens with iss and aud set to the origin of the Auth URL."""
        u = urlsplit(self.neon_auth_base_url)
        return f"{u.scheme}://{u.netloc}" if u.netloc else ""

    @property
    def admins(self) -> set[str]:
        return {e.strip().lower() for e in self.admin_emails.split(",") if e.strip()}

    @property
    def on_lambda(self) -> bool:
        """Lambda freezes the process once a response is sent, so nothing may run after it."""
        return bool(os.environ.get("AWS_LAMBDA_FUNCTION_NAME"))


@lru_cache
def get_settings() -> Settings:
    return Settings()
