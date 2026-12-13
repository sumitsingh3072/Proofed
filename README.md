# Proofed

Ask questions about your own documents and get answers where every claim cites the page it came from, or an honest "not found".

- `frontend/`: Next.js 15 app (Supabase auth in the browser, talks to the API with the user's access token).
- `backend/`: FastAPI API, ingest worker, hybrid retrieval (Postgres full-text + pgvector, RRF fusion, MiniLM cross-encoder rerank), multi-hop agent, eval runner, admin console API.
- `supabase/`: database migrations (tables, row-level security, storage bucket, SQL functions), local stack config and the verification-code email template.

## Environment variables

| File | Copy from | What to fill in |
|---|---|---|
| `backend/.env` | `backend/.env.example` | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `SECRETS_ENCRYPTION_KEY`, and `GEMINI_API_KEY` when you have it. Upstash and Langfuse are optional. |
| `frontend/.env.local` | `frontend/.env.example` | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_API_URL` |

`backend/.env` already exists as a blank template. Without `GEMINI_API_KEY` the app still works: answers are extracted verbatim from the best passages, with citations, instead of written by the model.

The service role key and the database password belong only in `backend/.env`. Never put them in the frontend.

## Hosted Supabase setup (once)

1. Create a project. In Authentication > Providers > Email, keep "Confirm email" on.
2. Authentication > Email Templates > "Confirm signup": set the body to show the code, for example `Your Proofed code is {{ .Token }}` (the app asks for the 6-digit code, not a link). The local version is `supabase/templates/confirmation.html`.
3. Authentication > URL Configuration: site URL `http://localhost:3000` (and your deployed URL later).
4. Apply the migrations: `npx supabase link --project-ref <ref>` then `npx supabase db push`.
5. Optional, Google sign-in: enable the Google provider with your OAuth client.
6. To make yourself admin: in the SQL editor run
   `update auth.users set raw_app_meta_data = raw_app_meta_data || '{"role":"admin"}' where email = 'you@example.com';`
   then sign out and in again. Non-admins get a 404 at `/admin`.

## Run locally

```powershell
cd backend; uv sync; uv run uvicorn app.main:app --port 8000
```

```powershell
cd frontend; npm install; npm run dev
```

The first backend start downloads the embedding and rerank models (about 130 MB) into `backend/.cache/models`.

### Fully local stack (no cloud accounts)

Docker Desktop must be running.

```powershell
npx supabase start
```

That runs Postgres, Auth, Storage and Mailpit (verification emails at http://127.0.0.1:54324). `backend/.env.local` and `frontend/.env.local` are already pointed at it. Start the API against it with:

```powershell
cd backend; $env:PROOFED_ENV_FILE='.env.local'; uv run uvicorn app.main:app --port 8000
```

## Tests

Against the local stack (creates and deletes its own `test+…@proofed.test` users):

```powershell
cd backend; uv run pytest -q
```

29 end-to-end tests: auth and token rejection, row-level isolation across all user tables and storage, parsing and limits, cited answers, refusals, version detection, cross-document answers, follow-up memory, latency, evals and the CI gate, API keys, export, account deletion, every admin action and its audit row, read-only mode and paused sign-ups.
