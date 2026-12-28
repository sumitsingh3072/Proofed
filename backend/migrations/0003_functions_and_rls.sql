-- Hybrid candidates for retrieval. SECURITY INVOKER: runs as the caller, so RLS
-- limits it to the caller's own chunks. Returns both legs; fusion happens in the API.
create or replace function public.match_chunks(
  query_embedding extensions.vector(384),
  query_text text,
  match_count int default 20,
  doc_ids uuid[] default null
)
returns table (chunk_id uuid, leg text, rank int, score real)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  with q as (
    -- OR the words together: questions rarely contain every keyword of the answer.
    select nullif(replace(plainto_tsquery('english', query_text)::text, '&', '|'), '')::tsquery as tsq
  ),
  kw as (
    select c.id, ts_rank_cd(c.fts, q.tsq)::real as score
    from public.chunks c, q
    where q.tsq is not null
      and c.fts @@ q.tsq
      and (doc_ids is null or c.document_id = any (doc_ids))
    order by score desc
    limit match_count
  ),
  vec as (
    select c.id, (1 - (c.embedding <=> query_embedding))::real as score
    from public.chunks c
    where c.embedding is not null
      and (doc_ids is null or c.document_id = any (doc_ids))
    order by c.embedding <=> query_embedding
    limit match_count
  )
  select id, 'keyword', (row_number() over (order by score desc))::int, score from kw
  union all
  select id, 'vector', (row_number() over (order by score desc))::int, score from vec;
$$;

-- Personal API keys: look up the owner by key hash and stamp last use. Suspended
-- accounts get nothing back. Called on the service connection only.
create or replace function public.resolve_api_key(p_hash text)
returns uuid
language sql
security invoker
set search_path = public
as $$
  update public.api_keys k set last_used_at = now()
  from public.accounts a
  where k.key_hash = p_hash and a.id = k.owner_id and a.suspended_at is null
  returning k.owner_id;
$$;
revoke all on function public.resolve_api_key(text) from public;

-- Count one question against today's limit and return the new total.
create or replace function public.bump_question_count()
returns int
language sql
security invoker
set search_path = public
as $$
  insert into public.usage_daily (owner_id, day, questions)
  values (public.current_user_id(), (now() at time zone 'utc')::date, 1)
  on conflict (owner_id, day) do update set questions = usage_daily.questions + 1
  returning questions;
$$;

-- Row level security: each account sees only its own rows, for every operation.
do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'collections', 'documents', 'chunks', 'ingest_jobs', 'chat_sessions', 'messages',
    'feedback', 'golden_questions', 'eval_runs', 'usage_daily', 'version_links',
    'retrieval_profiles', 'user_settings', 'api_keys', 'exports'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "owner only" on public.%I for all to proofed_app '
      'using (owner_id = (select public.current_user_id())) '
      'with check (owner_id = (select public.current_user_id()))', t);
    execute format('grant select, insert, update, delete on public.%I to proofed_app', t);
  end loop;
end;
$$;

-- Quota overrides: the owner may read their own; only the admin service writes.
alter table public.quota_overrides enable row level security;
create policy "owner reads" on public.quota_overrides for select to proofed_app
  using (owner_id = (select public.current_user_id()));
grant select on public.quota_overrides to proofed_app;

-- Admin audit: no policy and no grants, so requests running as a user can't touch it.
alter table public.admin_audit enable row level security;
