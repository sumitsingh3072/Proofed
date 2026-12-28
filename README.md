# Proofed

Ask questions about your own documents and get answers where every claim cites the page it came from, or an honest "not found".

- `frontend/`: Next.js 16 app on Vercel. Neon Auth signs people in through `/api/auth`; the browser calls the API with a 15-minute token and uploads files straight to S3.
- `backend/`: FastAPI on AWS Lambda. One Docker image runs two functions: the API, and a worker that takes ingestion, eval and export jobs from SQS. Hybrid retrieval (Postgres full-text + pgvector, RRF fusion, MiniLM cross-encoder rerank), multi-hop agent, eval runner, admin console API.
- `backend/migrations/`: Neon Postgres tables, row-level security and SQL functions.
- `infra/`: `bootstrap.yaml` (once per AWS account) and `template.yaml` (bucket, queues, functions), deployed by `.github/workflows/deploy.yml`.

To put it online, follow [docs/SETUP.md](docs/SETUP.md).

## Run locally

Copy `backend/.env.example` to `backend/.env` and `frontend/.env.example` to `frontend/.env.local`, and fill them in. With `SQS_QUEUE_URL` empty, jobs run inside the API process.

```powershell
cd backend; uv sync; uv run python -m app.migrate; uv run uvicorn app.main:app --port 8000
```

```powershell
cd frontend; npm install; npm run dev
```

The first backend start downloads the embedding and rerank models (about 130 MB) into `backend/.cache/models`.

## Tests

The tests need Docker, and use a throwaway Postgres and a simulated S3 and SQS. They never touch Neon or AWS.

```powershell
docker run -d --name proofed-test-db -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:5577:5432 pgvector/pgvector:pg17
```

```powershell
cd backend; uv run pytest -q --ignore tests/test_gemini.py
```

`tests/test_gemini.py` checks real Gemini answers and uses the key in `backend/.env`.
