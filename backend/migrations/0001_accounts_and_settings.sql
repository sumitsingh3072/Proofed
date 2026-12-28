-- Schemas, extensions, the restricted role, accounts and app-wide settings.
--
-- Identity: the API verifies the Neon Auth token, then runs each request as the
-- `proofed_app` role with `app.user_id` set for that one transaction. Row level
-- security reads it through current_user_id(). Nothing here touches the neon_auth
-- schema, which Neon manages.
create schema if not exists extensions;
create extension if not exists vector with schema extensions;
create extension if not exists pgcrypto with schema extensions;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'proofed_app') then
    create role proofed_app nologin;
  end if;
end;
$$;
-- Lets the connecting role switch to proofed_app (SET ROLE needs membership).
grant proofed_app to current_user;
grant usage on schema public, extensions to proofed_app;

create or replace function public.current_user_id()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('app.user_id', true), '')::uuid;
$$;

-- One row per person, created on their first API call. The id is the Neon Auth user id.
-- Every user-owned table references this one, so deleting the row deletes everything.
create table public.accounts (
  id uuid primary key,
  email text not null,
  suspended_at timestamptz,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
-- No policy and no grants: only the service connection reads or writes accounts.
alter table public.accounts enable row level security;

-- One row of switches the admin console controls. Only the service connection uses it.
create table public.app_settings (
  id int primary key default 1 check (id = 1),
  signups_paused boolean not null default false,
  read_only boolean not null default false,
  announcement text,
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (1);
alter table public.app_settings enable row level security;
