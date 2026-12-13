# Setup: accounts and keys (you do this, about 40 minutes)

Claude Code can't create accounts or type credentials. Do these steps yourself, then put each value in `.env` (local) or the host's secret settings. The variable names are listed in `.env.example`.

All of these services are free; none needs a card except where noted.

## 1. GitHub
1. Create a private repo named `proofed` and push this folder to it.
2. Later (phase 5): Settings → Secrets and variables → Actions → add the secrets that CI needs: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `GEMINI_API_KEY`.

## 2. Supabase (one project)
1. supabase.com → New project `proofed`. Pick the region closest to your Render region.
2. Project Settings → API: copy the project URL, the `anon` key and the `service_role` key. The service key is for admin and tests only; never put it in the web app.
3. Authentication → Providers: email on with "Confirm email". For Google, add an OAuth client ID and secret from Google Cloud Console (Credentials → OAuth client → Web). Google sign-in can wait until phase 4.
4. Install the CLI (`npm i -g supabase`), run `supabase login`, then run `supabase link` in this folder.

Local work, tests and the live app all use this one project. Tests clean up after themselves.

**Note:** a free Supabase project pauses after 7 days with no traffic. The 5-minute health ping from phase 7 prevents that.

## 3. Google AI Studio (Gemini)
1. aistudio.google.com → Get API key → create a key. One key is enough.
2. The free tier has per-minute and per-day request limits. The app paces itself.

## 4. Upstash Redis
1. upstash.com → Create database (Regional, near Render). Copy the REST URL and token.

## 5. Langfuse
1. cloud.langfuse.com → New project `proofed`. Copy the public key, the secret key and the host.

## 6. Vercel and Render (needed in phase 7)
1. vercel.com → sign in with GitHub. Import the repo with root directory `frontend/`, but don't deploy yet.
2. render.com → sign in with GitHub. New Web Service from the repo, with root `backend/` and instance type Free.
3. Add the environment variables in each dashboard yourself. Claude will give you the list.

## 7. Admin account (phase 6)
1. Sign up in the app with your own email.
2. In the Supabase SQL editor, run:
   ```sql
   update auth.users
   set raw_app_meta_data = raw_app_meta_data || '{"role":"admin"}'
   where email = '<your email>';
   ```
3. Open `/admin`. Optional: set `ADMIN_REQUIRE_MFA=true` and enroll an authenticator app for extra safety.

## Local tools to install
- Python 3.12 and `uv` (`pip install uv`)
- Node 20+
- Supabase CLI
- Playwright browsers (`npx playwright install chromium`, when phase 2 reaches it)
