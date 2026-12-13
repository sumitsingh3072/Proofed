-- Row level security: each account sees only its own rows, for every operation.
do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'collections', 'documents', 'chunks', 'ingest_jobs', 'chat_sessions', 'messages',
    'feedback', 'golden_questions', 'eval_runs', 'usage_daily', 'version_links',
    'retrieval_profiles', 'user_settings', 'api_keys'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "owner only" on public.%I for all to authenticated '
      'using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end;
$$;

-- Quota overrides: the owner may read their own; only the admin service writes.
alter table public.quota_overrides enable row level security;
create policy "owner reads" on public.quota_overrides for select to authenticated
  using (owner_id = (select auth.uid()));
revoke all on public.quota_overrides from anon;
revoke insert, update, delete on public.quota_overrides from authenticated;
grant select on public.quota_overrides to authenticated;

-- Admin audit: no policy, so signed-in users can't read or write it at all.
alter table public.admin_audit enable row level security;
revoke all on public.admin_audit from anon, authenticated;

-- Private storage bucket. The first folder of every path must be the caller's id.
insert into storage.buckets (id, name, public, file_size_limit)
values ('documents', 'documents', false, 10485760)
on conflict (id) do nothing;

create policy "documents: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "documents: owner writes" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "documents: owner updates" on storage.objects for update to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "documents: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
