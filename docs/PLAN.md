# Proofed build plan

Seven phases, done in order. Each phase is sized to fit 2 to 7 full Claude Code usage windows. Tick boxes as work lands. A phase is finished only when every "Done when" item is checked and its tests pass.

Design canvas: https://claude.ai/artifact/L68sFLGuz4UH17ze1mXou8
Architecture and decisions: https://claude.ai/artifact/R4qgZkQUvsb9PVuwJkmvmR

**Start-of-session prompt** (paste into a new session):
> Read CLAUDE.md and docs/PLAN.md. Continue the first unfinished phase. Write tests first for its "Done when" items, then build until they pass. Update the boxes and add a session log entry before you stop.

---

## Phase 0: Accounts and keys (user, about 40 minutes)

You do this phase by hand. See `docs/SETUP.md`.

- [ ] GitHub repo created
- [ ] One Supabase project `proofed`, with its keys in `.env`
- [ ] Gemini API key
- [ ] Upstash Redis database
- [ ] Langfuse project
- [ ] Vercel and Render accounts linked to the GitHub repo (deploy comes in phase 7)

## Phase 1: Foundation (2–3 windows)

- [ ] Monorepo layout as in CLAUDE.md; `.gitignore`, `.env.example`, README stub
- [ ] Migrations:
  - `profiles`, `collections`, `documents` (including `doc_date`, `doc_date_source`, `family_id`, `version_no`, `supersedes_id`)
  - `chunks` (vector(384), tsvector, meta jsonb), `ingest_jobs`, `chat_sessions`, `messages`, `feedback`
  - `golden_questions`, `eval_runs`, `usage_daily`, `version_links`, `admin_audit`
- [ ] RLS on every table, plus the storage bucket `documents` with a folder-owner policy
- [ ] HNSW index on `chunks.embedding`, GIN index on `chunks.fts`
- [ ] `match_chunks()` (security invoker) returning keyword and vector candidates
- [ ] FastAPI app:
  - `/health`
  - `verify_jwt` using the Supabase JWKS
  - a per-request DB connection carrying the user's JWT
  - `/me` and `/me/usage`
- [ ] Next.js app:
  - Supabase auth (email + password with verification, Google)
  - protected layout and app shell with the shared sidebar
- [ ] CI: ruff, mypy (api), eslint and tsc (web), and pytest, all on push

**Done when**
- [ ] A test signs up user A and user B. B can't read, update or delete any of A's rows in any table, or A's storage objects. Both test users are deleted afterwards.
- [ ] An API call without a token gets 401; a call with an expired token gets 401.
- [ ] `/me/usage` returns the limits from `limits.py`.
- [ ] CI is green.

## Phase 2: Ingestion (3–4 windows)

- [ ] Upload endpoint:
  - checks size, page and quota limits
  - dedupes by sha256 per user
  - stores the file under `{user}/{doc}/{name}`
  - creates an `ingest_jobs` row
- [ ] In-process job runner thread (skip-locked claim, retry ×3, error reason saved)
- [ ] Parsers: PDF (PyMuPDF), DOCX (python-docx), PPTX (python-pptx), HTML (selectolax or BeautifulSoup)
- [ ] Structure-aware chunking:
  - split on headings and clause numbers
  - keep each table whole and each slide as one chunk
  - collection presets (contracts, research, policies, slides, course, mix)
  - store page, section path and token count
- [ ] Embed with fastembed bge-small, in batches. Fill the tsvector.
- [ ] Document date extraction:
  - regex first ("dated", "effective", "signed" near the top), then an LLM fallback, then the file name, then the upload date
  - save `doc_date_source`
- [ ] Status stream to the UI (uploaded → parsed → split → indexed, or failed with a reason), via polling or SSE
- [ ] Web screens: onboarding steps 3–4 (collection, first upload), Library, the Upload modal, and Document detail (structure, sections, test query)

**Done when**
- [ ] Fixtures in `backend/tests/fixtures/` (a contract PDF, a DOCX, a 6-slide PPTX, an HTML page) each ingest to Ready with the expected section counts.
- [ ] An oversize file fails with the "over the 10 MB limit" reason; a duplicate upload is detected.
- [ ] A scanned PDF with no text layer fails with the "no text layer" reason.
- [ ] RSS after model load is under 380 MB; ingesting the 38-page fixture takes under 20 s locally.
- [ ] The Playwright test uploads 3 files and sees all three reach Ready in Library.

## Phase 3: Retrieval and agent (3–5 windows)

- [ ] Keyword leg (`ts_rank_cd`) and vector leg (cosine), both via `match_chunks()`
- [ ] RRF fusion, with the keyword weight and candidates per leg read from the retrieval profile
- [ ] MiniLM cross-encoder rerank, keeping the top N
- [ ] Agent loop:
  - rewrite the question
  - retrieve and check the evidence
  - search again for what's missing (max 3 hops)
  - answer
- [ ] Answer generation with citation markers tied to chunk IDs. A post-check removes unsupported claims or refuses.
- [ ] Chat memory in Redis `chat:{user_id}:{session_id}` (last 8 turns plus a summary); follow-up rewriting
- [ ] Collection filters and an "N of M documents in scope" count
- [ ] Daily question limit in Redis
- [ ] Langfuse trace for each question (every hop, retrieval scores, tokens, latency)
- [ ] Web screens:
  - Chat (answer, citation chips with dates on hover, sources list with dates, agent steps, feedback buttons, follow-ups)
  - Source viewer (page text, highlighted sentence, outline, Versions panel)
  - onboarding step 5 (suggested questions written from the user's documents)

**Done when**
- [ ] On the fixtures, "How much notice to cancel Northwind?" cites §12.2 on p. 14.
- [ ] A question whose answer isn't in the documents gets a refusal, not a made-up answer.
- [ ] A cross-document question ("compare notice periods") cites at least 2 documents.
- [ ] A test proves user B's question never retrieves user A's chunks.
- [ ] p95 answer time is under 6 s locally on 20 questions.
- [ ] Playwright: ask, click citation 1, and the source viewer shows the highlighted sentence.

## Phase 4: Builder screens and remaining UI (4–6 windows)

- [ ] Onboarding steps 1–2 (sign up, verify), the 5-step progress bar, and "Skip setup"
- [ ] Retrieval playground:
  - keyword, vector, fused and reranked results side by side
  - sliders for the profile
  - "Save as profile vN"
- [ ] Settings:
  - retrieval profile, model choice
  - Gemini key stored encrypted with pgcrypto and shown masked
  - CI gate thresholds
  - personal API keys (hashed, revocable)
- [ ] Account: usage bars, profile, password, connected Google sign-in, export my data (zip), delete account (removes rows and files)
- [ ] Getting-started checklist in the sidebar
- [ ] Empty, loading and error states for every screen
- [ ] Accessibility pass: labels, visible focus, keyboard reachable, contrast AA

**Done when**
- [ ] Every route in DESIGN.md renders, matching the canvas layout and copy (one screenshot per screen in `e2e/screens/`).
- [ ] Delete account leaves zero rows and zero storage objects for that user (pytest).
- [ ] Export contains the original files, chats with citations, and eval results.
- [ ] Playwright runs the full onboarding: sign up → verify (dev bypass) → collection → upload → first question → chat.

## Phase 5: Evals and CI gate (2–3 windows)

- [ ] Golden set format (`evals/golden/*.jsonl`): question, reference answer, expected chunk or document IDs
- [ ] Runner:
  - RAGAS faithfulness, answer relevance and context recall
  - plus p95 latency, cost per question, refusal correctness and "newest version used"
- [ ] `eval_runs` rows stored with the profile and commit SHA
- [ ] Web screens: Golden set (with feedback inbox), Eval runs (trend chart, live run), Run compare (per-question changes, regressed panel)
- [ ] Thumbs-down feeds the inbox; "Add to golden set" creates a question
- [ ] `ci.yml` job:
  - runs evals on the fixture corpus
  - fails the PR if any metric crosses `evals/thresholds.yaml`
  - posts a summary comment

**Done when**
- [ ] 30 golden questions on the fixture corpus, at least 5 needing several documents and at least 3 with no answer.
- [ ] Adding the reranker shows measurable recall gain in Run compare (sample target: 0.71 → 0.80 or better).
- [ ] A deliberately bad profile (top-k 1) fails the CI gate.
- [ ] Eval runs stay under the Gemini free-tier rate limit (they pace themselves, with no failed calls).

## Phase 6: Dates, versions and admin console (3–4 windows)

- [ ] Version detection at upload:
  - fingerprint (title, parties, type, first-page embedding)
  - find candidates (cosine > 0.85, or same parties and type)
  - LLM classifies the relation (amends, replaces, updates, unrelated)
  - auto-link when confidence is high; ask in Library when it's medium
- [ ] At answer time: for each kept chunk whose document has a newer version, fetch the matching clause from the newest version, prefer it, and note the difference
- [ ] UI:
  - Newer version note under the answer
  - NEWEST and REPLACED tags in the sources list
  - Versions panel in the source viewer
  - Compare versions view
  - Unlink and "Link a newer version" actions
- [ ] Admin:
  - role set via SQL
  - `require_admin` (role check, 404 otherwise); TOTP optional via `ADMIN_REQUIRE_MFA`
  - aggregate SQL views
- [ ] Admin console overview:
  - headline numbers, services and deploys, free-tier limit bars, questions per day, alerts
  - users table (masked emails), ingest queue, nightly production eval, audit log
- [ ] Admin actions: suspend user, raise a quota for N days, retry failed ingests, pause sign-ups, read-only mode, announcement banner, all audited

**Done when**
- [ ] Fixtures "Halcyon order form" (90 days) and "Halcyon amendment 1" (60 days) are auto-linked; the answer says 60 days, shows the note, and cites both.
- [ ] Unrelated documents with similar titles are not linked (a negative test).
- [ ] A non-admin gets 404 on every `/admin` route.
- [ ] No admin endpoint returns chunk text, questions or answers (response-schema test).
- [ ] Every admin action creates an `admin_audit` row.

## Phase 7: Deploy and end-to-end (3–5 windows)

- [ ] Render web service (API + worker), with environment variables set by the user, a health check, and the starter command
- [ ] Vercel project with environment variables set by the user; production domain added to the Supabase auth redirect allow-list
- [ ] `health.yml` cron pings every 5 minutes (keeps Render awake, feeds admin health)
- [ ] Weekly eval run on the live app (GitHub Actions cron), with results shown on the admin console
- [ ] Langfuse connected in production
- [ ] Playwright suite against the live URL with a test account:
  - onboarding, upload, ask, citation, versions, account export
  - admin 404 check for normal users
- [ ] README: architecture diagram, eval results table, how to run locally, free-tier limits

**Done when**
- [ ] The live URL passes the full Playwright suite.
- [ ] A cold start after 15 idle minutes answers within 45 s; warm p95 is under 6 s.
- [ ] Admin console shows real numbers from production.
- [ ] Spend is $0 on every service dashboard.

## Optional: Google Drive import (2–3 windows)

- [ ] Google Picker using the `drive.file` permission only; refresh tokens stored encrypted
- [ ] Store the Drive file ID instead of the original file (saves file storage; the database cost is unchanged)
- [ ] Change tracking: a modified Drive file is re-indexed and the old copy linked as REPLACED
- [ ] When the user revokes access or deletes the file, its indexed copy is deleted within 24 h

---

## Session log

<!-- Newest first. One entry per session: date, phase, what landed, what's left, decisions. -->

### 2026-12-28: hosting moved to AWS and Neon
- **Decision:** Vercel, AWS Lambda (API and worker), S3, SQS and Neon replace Supabase and Render. Where phases above mention Supabase or Render, `CLAUDE.md` and `docs/SETUP.md` are the current truth.
- **Done:** Neon Auth sign-in, direct uploads to S3, background jobs and exports, code-based password reset, CloudFormation and the deploy workflow. PDF processing on a small CPU is about 5x faster.
- **Left:** the user's dashboard steps in `docs/SETUP.md`, first deploy, then a check of the live site.
