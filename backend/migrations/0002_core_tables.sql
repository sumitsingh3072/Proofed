-- User-owned tables. Every one has owner_id and an owner-only policy (see 0003).

create table public.profiles (
  owner_id uuid primary key references public.accounts (id) on delete cascade,
  name text not null default '',
  setup jsonb not null default '{"uploaded": false, "asked": false, "rated": false, "ranEval": false}',
  created_at timestamptz not null default now()
);

create table public.collections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  name text not null,
  preset text not null default 'mix' check (preset in ('contracts', 'research', 'policies', 'slides', 'course', 'mix')),
  created_at timestamptz not null default now()
);
create index on public.collections (owner_id);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  collection_id uuid references public.collections (id) on delete set null,
  name text not null,
  filename text not null,
  type text not null check (type in ('PDF', 'DOCX', 'PPTX', 'HTML')),
  doc_kind text,
  size_bytes bigint not null,
  sha256 text not null,
  storage_path text not null,
  status text not null default 'queued' check (status in ('uploading', 'queued', 'parsing', 'splitting', 'ready', 'failed')),
  progress int not null default 0,
  error text,
  pages int,
  sections int,
  avg_tokens int,
  parse_seconds real,
  tags text[] not null default '{}',
  outline jsonb not null default '[]',
  doc_date date,
  doc_date_source text not null default 'upload' check (doc_date_source in ('text', 'llm', 'filename', 'upload')),
  family_id uuid,
  version_no int,
  supersedes_id uuid references public.documents (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (owner_id, sha256)
);
create index on public.documents (owner_id);
create index on public.documents (family_id);

create table public.chunks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  document_id uuid not null references public.documents (id) on delete cascade,
  ord int not null,
  page int not null,
  section_path text not null default '',
  heading text,
  text text not null,
  tokens int not null,
  embedding extensions.vector(384),
  fts tsvector generated always as (to_tsvector('english', coalesce(heading, '') || ' ' || text)) stored,
  meta jsonb not null default '{}'
);
create index on public.chunks (owner_id);
create index on public.chunks (document_id, ord);
create index chunks_embedding_hnsw on public.chunks using hnsw (embedding extensions.vector_cosine_ops);
create index chunks_fts_gin on public.chunks using gin (fts);

create table public.ingest_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  document_id uuid not null references public.documents (id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts int not null default 0,
  error text,
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.ingest_jobs (status, created_at);

create table public.chat_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  title text not null,
  summary text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.chat_sessions (owner_id, updated_at desc);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  session_id uuid not null references public.chat_sessions (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
create index on public.messages (session_id, created_at);

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  message_id uuid not null references public.messages (id) on delete cascade,
  value text not null check (value in ('up', 'down')),
  comment text not null default '',
  question text not null default '',
  dismissed boolean not null default false,
  created_at timestamptz not null default now(),
  unique (message_id)
);

create table public.golden_questions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  n int not null,
  question text not null,
  reference text not null default '',
  sources text[] not null default '{}',
  last_score jsonb,
  created_at timestamptz not null default now()
);
create index on public.golden_questions (owner_id, n);

create table public.eval_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  n int not null,
  change text not null default '',
  commit_sha text not null default 'local',
  profile_version int,
  faithfulness real not null default 0,
  relevance real not null default 0,
  recall real not null default 0,
  p95 real not null default 0,
  cost real not null default 0,
  gate text not null default 'running' check (gate in ('running', 'passed', 'failed', 'cancelled')),
  failed_on text,
  progress_done int not null default 0,
  progress_total int not null default 0,
  per_question jsonb not null default '[]',
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  lease_until timestamptz  -- one worker at a time; a crashed worker's lease runs out
);
create index on public.eval_runs (owner_id, n desc);

create table public.usage_daily (
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  day date not null default (now() at time zone 'utc')::date,
  questions int not null default 0,
  primary key (owner_id, day)
);

create table public.version_links (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  old_doc_id uuid not null references public.documents (id) on delete cascade,
  new_doc_id uuid not null references public.documents (id) on delete cascade,
  relation text not null check (relation in ('amends', 'replaces', 'updates')),
  confidence real not null,
  status text not null default 'linked' check (status in ('linked', 'suggested')),
  created_at timestamptz not null default now(),
  unique (old_doc_id, new_doc_id)
);

create table public.retrieval_profiles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  version int not null,
  settings jsonb not null,
  created_at timestamptz not null default now(),
  unique (owner_id, version)
);

create table public.user_settings (
  owner_id uuid primary key default public.current_user_id() references public.accounts (id) on delete cascade,
  thresholds jsonb not null default '{"faithfulness": 0.85, "relevance": 0.80, "recall": 0.75, "p95": 6, "cost": 0.005}',
  gemini_key_enc bytea,
  gemini_key_last4 text,
  updated_at timestamptz not null default now()
);

create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  name text not null,
  prefix text not null,
  key_hash text not null unique,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

-- Account exports: built by the worker, downloaded from S3 with a short-lived link.
create table public.exports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_user_id() references public.accounts (id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'ready', 'failed')),
  storage_path text,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index on public.exports (owner_id, created_at desc);

-- Admin-only tables (no access for signed-in users; the service connection reads them).
create table public.quota_overrides (
  owner_id uuid primary key references public.accounts (id) on delete cascade,
  extra_files int not null default 0,
  extra_storage_mb int not null default 0,
  extra_questions int not null default 0,
  until timestamptz not null
);

create table public.admin_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  action text not null,
  target text not null default '',
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
