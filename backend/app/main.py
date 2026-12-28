"""FastAPI app. Run with uvicorn, startup loads the embedding and rerank models once.
On Lambda (lambda_api.py) they load on first use."""

from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager

import psutil
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from . import db, models
from .admin.routes import router as admin_router
from .config import get_settings
from .routes import chat, documents, evals, me, settings

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("proofed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    s = get_settings()
    models.embedder()
    models.reranker()
    rss = psutil.Process(os.getpid()).memory_info().rss / 1048576
    log.info("models loaded (%s); RSS %.0f MB", s.embedder, rss)
    yield
    db.close_pool()


app = FastAPI(title="Proofed API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in get_settings().cors_origins.split(",") if o.strip()],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)


@app.get("/health")
def health():
    ok = True
    try:
        with db.service_conn() as c:
            c.execute("select 1")
    except Exception:
        ok = False
    rss = psutil.Process(os.getpid()).memory_info().rss / 1048576
    return {"ok": ok, "db": ok, "rssMb": round(rss), "commit": get_settings().commit_sha}


for r in (me.router, documents.router, chat.router, evals.router, settings.router, admin_router):
    app.include_router(r)
