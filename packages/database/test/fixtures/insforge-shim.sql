-- Reproduces the parts of an InsForge database that Engage OS migrations depend on,
-- including the risky defaults (anon/authenticated get full DML on new public tables).
create role anon nologin;
create role authenticated nologin;
create role project_admin nologin bypassrls;

create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  email_verified boolean not null default false,
  profile jsonb,
  created_at timestamptz not null default now()
);
grant usage on schema auth to project_admin, anon, authenticated;
grant select, references on auth.users to project_admin;

grant usage, create on schema public to project_admin;
grant usage on schema public to anon, authenticated;

alter default privileges for role project_admin in schema public
  grant select, insert, update, delete on tables to anon, authenticated;
alter default privileges for role project_admin in schema public
  grant usage, select on sequences to anon, authenticated;

create function auth.jwt() returns jsonb language sql stable
  as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
create function auth.uid() returns uuid language sql stable
  as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
create function auth.role() returns text language sql stable
  as $$ select nullif(auth.jwt() ->> 'role', '')::text $$;

-- Realtime (owned by postgres in InsForge, as here). publish() records messages so tests can
-- check what live dashboards would receive.
create schema realtime;
create table realtime.channels (
  id uuid primary key default gen_random_uuid(),
  pattern text not null unique,
  description text,
  webhook_urls text[],
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table realtime.messages (
  id uuid primary key default gen_random_uuid(),
  event_name text not null,
  channel_name text not null,
  payload jsonb not null,
  created_at timestamptz not null default now()
);
create function realtime.publish(p_channel text, p_event text, p_payload jsonb) returns uuid
language sql security definer
as $$ insert into realtime.messages (event_name, channel_name, payload)
      values (p_event, p_channel, p_payload) returning id $$;
grant usage on schema realtime to project_admin, anon, authenticated;
grant select, insert on realtime.channels to project_admin;
grant execute on function realtime.publish(text, text, jsonb) to project_admin;
