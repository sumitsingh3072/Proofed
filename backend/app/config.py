"""Settings, read from environment variables or backend/.env. See .env.example for the list."""

import os
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=os.environ.get("PROOFED_ENV_FILE", ".env"), extra="ignore")

    # Supabase
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""  # admin routes and tests only
    supabase_jwks_url: str = ""  # defaults to <SUPABASE_URL>/auth/v1/.well-known/jwks.json
    supabase_jwt_secret: str = ""  # only for projects still on the legacy HS256 secret
    database_url: str = ""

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
    admin_require_mfa: bool = False
    secrets_encryption_key: str = ""
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    run_ingest_worker: bool = True
    commit_sha: str = "local"
    mailpit_url: str = ""  # local stack only, read by tests

    @property
    def jwks_url(self) -> str:
        if self.supabase_jwks_url:
            return self.supabase_jwks_url
        return f"{self.supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json" if self.supabase_url else ""

    @property
    def issuer(self) -> str:
        return f"{self.supabase_url.rstrip('/')}/auth/v1" if self.supabase_url else ""


@lru_cache
def get_settings() -> Settings:
    return Settings()
