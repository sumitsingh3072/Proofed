-- New users: refuse while sign-ups are paused, otherwise create the profile row.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select signups_paused from public.app_settings where id = 1) then
    raise exception 'Sign-ups are paused right now. Try again later.';
  end if;
  insert into public.profiles (owner_id, name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'name', ''));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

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

-- Account deletion without the service key: the caller deletes their own auth row;
-- every owned table cascades from auth.users. Storage files are removed by the API first.
create or replace function public.delete_my_account()
returns void
language sql
security definer
set search_path = public
as $$
  delete from auth.users where id = auth.uid();
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- Personal API keys: look up the owner by key hash and stamp last use.
-- Called by the API before it switches to the key owner's identity.
create or replace function public.resolve_api_key(p_hash text)
returns uuid
language sql
security definer
set search_path = public
as $$
  update public.api_keys set last_used_at = now() where key_hash = p_hash returning owner_id;
$$;
revoke all on function public.resolve_api_key(text) from public, anon, authenticated;

-- Count one question against today's limit and return the new total.
create or replace function public.bump_question_count()
returns int
language sql
security invoker
set search_path = public
as $$
  insert into public.usage_daily (owner_id, day, questions)
  values (auth.uid(), (now() at time zone 'utc')::date, 1)
  on conflict (owner_id, day) do update set questions = usage_daily.questions + 1
  returning questions;
$$;
