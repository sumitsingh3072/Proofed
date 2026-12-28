# Proofed

Proofed answers questions from a user's own documents and cites the exact page and sentence. If the evidence isn't there, it says so instead of guessing. It is an agentic RAG engine with built-in evals and a CI quality gate. Each account sees only its own files.

Read `docs/PLAN.md` at the start of every session. Work on the first phase that isn't finished. Tick its boxes as you go.

## Stack

| Layer | Choice | Host (free tier) |
|---|---|---|
| Web | Next.js (App Router), TypeScript, Tailwind, `@neon/auth` | Vercel Hobby |
| API and worker | FastAPI, Python 3.12, `uv`; one Docker image, two functions | AWS Lambda (2 GB RAM each) |
| Files, job queue | S3, SQS | AWS |
| Auth, Postgres, pgvector | Neon Auth, Neon Postgres | Neon Free |
| Chat memory, rate limits | Redis | Upstash Free |
| LLM (answers, rewrites, eval judge) | Gemini Flash via `google-genai` | Google AI Studio free tier |
| Embeddings | `BAAI/bge-small-en-v1.5`, 384 dims, via `fastembed` (ONNX, CPU) | inside the Lambda image |
| Reranker | `Xenova/ms-marco-MiniLM-L-6-v2` cross-encoder via `fastembed` | inside the Lambda image |
| Tracing | Langfuse | Langfuse Hobby |
| Evals | RAGAS + own metrics, pytest | GitHub Actions |

Slow work (ingestion, evals, exports) is a job: `app/queue.py` sends it to SQS after commit and `app/worker.py` runs it. Jobs may arrive twice and must stop before Lambda's 15-minute limit. With `SQS_QUEUE_URL` empty, they run in a local thread.

Lambda's CPU is small: embed and rerank one text at a time (batches pad to the longest), and call `find_tables(use_layout=False)`.

No AWS values in code. The database stores file paths only, never bucket names or URLs.

## Repo layout

```
frontend/            Next.js app (routes listed in docs/DESIGN.md)
backend/
  app/
    main.py          FastAPI app, startup loads models
    auth.py          verifies the Neon Auth token (JWKS), require_admin
    storage.py       S3: upload forms, signed links
    queue.py, worker.py, lambda_api.py   jobs and Lambda entry points
    db.py            per-request Postgres connection using the caller's JWT
    ingest/          parse, chunk, embed, version detection, job runner
    retrieval/       keyword, vector, RRF fusion, rerank
    agent/           query rewrite, multi-hop loop, evidence check, answer, citations
    admin/           aggregate metrics, health, actions, audit
  tests/             pytest: unit + integration (throwaway Postgres in Docker, simulated S3 and SQS)
  migrations/        SQL, numbered, applied by app.migrate
infra/               CloudFormation: bootstrap.yaml, template.yaml
evals/               golden set (jsonl), RAGAS runner, thresholds.yaml
e2e/                 Playwright tests
.github/workflows/   deploy.yml (tests, image, migrations, deploy)
docs/                PLAN.md, DESIGN.md, SETUP.md
```

## Rules that must never break

1. **Isolation lives in Postgres.**
   - Every user-owned table has `owner_id uuid not null` and RLS `owner_id = auth.uid()` for all operations.
   - The API queries Postgres as the caller through `user_conn(user_id)`, never with the owner role.
   - `match_chunks()` and other SQL functions are `security invoker`.
2. **The owner database connection bypasses isolation.** Use it only in `backend/app/admin/`, the worker and account set-up or deletion, and filter by owner.
3. **Storage paths are `{user_id}/{document_id}/{filename}`** in a private bucket. The API builds the path from the signed-in user, never from input. The browser only gets short-lived signed links and upload forms.
4. **No citation without a retrieved chunk.** The answer may cite only chunk IDs that retrieval returned in this request. Remove any unsupported claim, or refuse with "not found in your documents".
5. **Admin access:**
   - Admin routes need a verified email listed in `ADMIN_EMAILS`.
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
- **Tests never touch Neon or AWS.** See README.md for the test database.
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
cd backend && uv run python -m app.migrate   # apply migrations to DATABASE_URL
# evals
cd evals && uv run python run_evals.py --profile default
# e2e
cd e2e && npx playwright test
```
