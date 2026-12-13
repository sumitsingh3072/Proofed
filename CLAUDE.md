# Proofed

Proofed answers questions from a user's own documents and cites the exact page and sentence. If the evidence isn't there, it says so instead of guessing. It is an agentic RAG engine with built-in evals and a CI quality gate. Each account sees only its own files.

Read `docs/PLAN.md` at the start of every session. Work on the first phase that isn't finished. Tick its boxes as you go.

## Stack

| Layer | Choice | Host (free tier) |
|---|---|---|
| Web | Next.js (App Router), TypeScript, Tailwind, supabase-js | Vercel Hobby |
| API + ingest worker | FastAPI, Python 3.12, `uv`, one process | Render Free (512 MB RAM) |
| Auth, Postgres, pgvector, file storage | Supabase | Supabase Free (500 MB DB, 1 GB storage) |
| Chat memory, rate limits | Redis | Upstash Free |
| LLM (answers, rewrites, eval judge) | Gemini Flash via `google-genai` | Google AI Studio free tier |
| Embeddings | `BAAI/bge-small-en-v1.5`, 384 dims, via `fastembed` (ONNX, CPU) | in the API process |
| Reranker | `Xenova/ms-marco-MiniLM-L-6-v2` cross-encoder via `fastembed` | in the API process |
| Tracing | Langfuse | Langfuse Hobby |
| Evals | RAGAS + own metrics, pytest | GitHub Actions |

Render Free has no background workers. Ingestion runs in a thread inside the API process. It claims jobs from the `ingest_jobs` table with `select ... for update skip locked`. Don't add Celery or RQ.

Memory budget on Render is 512 MB. Load each model once at startup and share it. Check RSS after model load (target under 380 MB).

## Repo layout

```
frontend/            Next.js app (routes listed in docs/DESIGN.md)
backend/
  app/
    main.py          FastAPI app, startup loads models
    auth.py          verify_jwt (Supabase JWKS), require_admin
    db.py            per-request Postgres connection using the caller's JWT
    ingest/          parse, chunk, embed, version detection, job runner
    retrieval/       keyword, vector, RRF fusion, rerank
    agent/           query rewrite, multi-hop loop, evidence check, answer, citations
    admin/           aggregate metrics, health, actions, audit
  tests/             pytest: unit + integration (against the one Supabase project, throwaway test users)
supabase/migrations/ SQL, numbered, one change per file
evals/               golden set (jsonl), RAGAS runner, thresholds.yaml
e2e/                 Playwright tests
.github/workflows/   ci.yml (lint, tests, eval gate), health.yml (5-min ping)
docs/                PLAN.md, DESIGN.md, SETUP.md
```

## Rules that must never break

1. **Isolation lives in Postgres.**
   - Every user-owned table has `owner_id uuid not null` and RLS `owner_id = auth.uid()` for all operations.
   - The API queries Postgres with the caller's JWT, never the service key.
   - `match_chunks()` and other SQL functions are `security invoker`.
2. **The service role key is admin-only.** Only `backend/app/admin/` may use it, and only to read aggregate views. It never reaches the browser or any non-admin route.
3. **Storage paths are `{user_id}/{document_id}/{filename}`** in the private bucket `documents`. The bucket policy checks that the first folder equals `auth.uid()`. The browser only ever gets signed URLs that last 60 s.
4. **No citation without a retrieved chunk.** The answer may cite only chunk IDs that retrieval returned in this request. Remove any unsupported claim, or refuse with "not found in your documents".
5. **Admin access:**
   - Admin routes need `app_metadata.role == "admin"`. TOTP (`aal2`) is optional, behind the `ADMIN_REQUIRE_MFA` setting.
   - They return 404 to everyone else.
   - Every admin action writes a row to `admin_audit`.
   - Admin views show counts and sizes, never another user's text, questions or answers.
6. **Limits are enforced server-side:**
   - 10 MB and 200 pages per file
   - 20 files and 30 MB per user
   - 30 questions per day
   - Values live in `backend/app/limits.py`, and the UI reads them from `/me/usage`.
7. **Secrets live only in `.env`** (local) or host secret settings. Never commit them, print them in logs, or echo them in chat. `.env.example` lists names only.

## How to work

- **One phase per session.** End each session with:
  - its tests passing
  - its boxes ticked in `docs/PLAN.md`
  - a short "Session log" entry at the bottom of PLAN.md: what was done, what's left, any decisions
- **Before writing code for a phase,** re-read that phase's "Done when" in PLAN.md and turn each item into a test first where possible.
- **Git:** never commit or push unless the user says so in this session. Don't add AI attribution to commits or PRs.
- **Design source of truth:** `docs/DESIGN.md` (tokens, components, routes). The full mockups are in the Proofed design canvas linked there. Match the copy and layout; don't invent new screens.
- **Use a cheaper model for routine work** (screens, CRUD, test scaffolding). Use the strongest model for retrieval, the agent loop and hard debugging.
- **Prefer text checks over screenshots:**
  - Playwright assertions and `get_page_text`.
  - Take one screenshot per screen for a final visual check.
- **Gemini free tier is rate limited.** Every LLM call goes through `backend/app/llm.py`, which handles retry with backoff on 429, a per-minute pacer and Langfuse tracing. Eval runs must pace themselves.
- **One Supabase project** for local work, tests and the live app (personal portfolio project, no separate dev and prod).
  - Tests create users named `test+<uuid>@proofed.test` and delete them, with their rows and files, in teardown.
  - Never touch other accounts' data from tests.
- **Keep it light:** no extra environments, approval steps or process beyond what's in PLAN.md.
- **Ask the user** when you need an account, an API key, a dashboard setting, or a paid tier. Never sign up, or type credentials anywhere, yourself.

## Commands (fill in as they're created)

```
# api
cd backend && uv sync && uv run uvicorn app.main:app --reload
cd backend && uv run pytest
# web
cd frontend && npm install && npm run dev
# db
supabase db push            # apply migrations to the linked project
# evals
cd evals && uv run python run_evals.py --profile default
# e2e
cd e2e && npx playwright test
```
