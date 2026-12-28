"""Embedding and rerank models, loaded once per process and shared.

`EMBEDDER=hash` swaps in a deterministic hashing embedder and a lexical-overlap
reranker so unit tests run without downloading models."""

from __future__ import annotations

import hashlib
import math
import re
import threading

import numpy as np

from .config import get_settings

DIM = 384
_lock = threading.Lock()
_embedder = None
_reranker = None
_WORD = re.compile(r"[a-z0-9]+")


def _tokens(text: str) -> list[str]:
    return _WORD.findall(text.lower())


class HashEmbedder:
    def embed(self, texts: list[str]) -> list[list[float]]:
        out = []
        for t in texts:
            v = np.zeros(DIM, dtype=np.float32)
            for tok in _tokens(t):
                h = int(hashlib.md5(tok.encode()).hexdigest(), 16)
                v[h % DIM] += 1.0 if (h >> 9) & 1 else -1.0
            n = float(np.linalg.norm(v)) or 1.0
            out.append((v / n).tolist())
        return out


# Batches pad every text to the longest one. On a small CPU, one at a time is about 2.5x faster.
class FastEmbedder:
    def __init__(self, name: str, cache: str):
        from fastembed import TextEmbedding

        self.model = TextEmbedding(model_name=name, cache_dir=cache, threads=get_settings().model_threads or None)

    def embed(self, texts: list[str]) -> list[list[float]]:
        return [v.tolist() for v in self.model.embed(texts, batch_size=1)]

    def embed_query(self, text: str) -> list[float]:
        return next(iter(self.model.query_embed(text))).tolist()


class OverlapReranker:
    def score(self, query: str, docs: list[str]) -> list[float]:
        q = set(_tokens(query))
        out = []
        for d in docs:
            words = _tokens(d)
            hit = sum(1 for w in set(words) if w in q)
            out.append(hit / math.sqrt(len(q) * max(1, len(set(words))) or 1))
        return out


class CrossEncoderReranker:
    def __init__(self, name: str, cache: str):
        from fastembed.rerank.cross_encoder import TextCrossEncoder

        self.model = TextCrossEncoder(model_name=name, cache_dir=cache, threads=get_settings().model_threads or None)

    def score(self, query: str, docs: list[str]) -> list[float]:
        raw = list(self.model.rerank(query, docs, batch_size=1))
        return [1.0 / (1.0 + math.exp(-x)) for x in raw]  # logits to 0..1


def embedder():
    global _embedder
    with _lock:
        if _embedder is None:
            s = get_settings()
            _embedder = HashEmbedder() if s.embedder == "hash" else FastEmbedder(s.embed_model, s.model_cache_dir)
    return _embedder


def reranker():
    global _reranker
    with _lock:
        if _reranker is None:
            s = get_settings()
            _reranker = (
                OverlapReranker() if s.embedder == "hash" else CrossEncoderReranker(s.rerank_model, s.model_cache_dir)
            )
    return _reranker


def embed_query(text: str) -> list[float]:
    e = embedder()
    if hasattr(e, "embed_query"):
        return e.embed_query(text)
    return e.embed([text])[0]


def to_pgvector(v: list[float]) -> str:
    return "[" + ",".join(f"{x:.6f}" for x in v) + "]"


def cosine(a: list[float], b: list[float]) -> float:
    va, vb = np.asarray(a), np.asarray(b)
    d = float(np.linalg.norm(va) * np.linalg.norm(vb)) or 1.0
    return float(va @ vb) / d
