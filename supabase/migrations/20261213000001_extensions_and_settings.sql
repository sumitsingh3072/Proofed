-- Extensions and app-wide settings.
create extension if not exists vector with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- One row of switches the admin console controls. Everyone signed in can read it
-- (the UI shows the banner and read-only notice); only the service connection writes it.
create table public.app_settings (
  id int primary key default 1 check (id = 1),
  signups_paused boolean not null default false,
  read_only boolean not null default false,
  announcement text,
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (1);

alter table public.app_settings enable row level security;
create policy "app_settings readable" on public.app_settings for select to anon, authenticated using (true);
revoke insert, update, delete on public.app_settings from anon, authenticated;
grant select on public.app_settings to anon, authenticated;
