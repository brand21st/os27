-- Signed-in sessions (one row per device sign-in)
--
-- InsForge issues the tokens; this table is Engage OS's own record of each sign-in so the API
-- can end a session on logout, let people see and revoke their other devices, and refuse a
-- revoked session straight away instead of when its 15-minute access token expires.
--
--   * The web app creates a row after sign-in (POST /sessions) and sends its id as
--     `X-Session-Id` on every API call. The API refuses ended or unknown sessions.
--   * A request without `X-Session-Id` is refused if its token was issued before the user's
--     latest sign-out or revocation (user_sessions_user_ended_idx serves that lookup).
--   * Only the signed-in user can see or end their own sessions (row-level security).

create table public.user_sessions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  user_agent    text,
  ip            text,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  ended_at      timestamptz,
  end_reason    text,
  constraint user_sessions_user_agent_length check (char_length(user_agent) <= 512),
  constraint user_sessions_ip_length check (char_length(ip) <= 64),
  constraint user_sessions_end_reason_check
    check (end_reason in ('signed_out', 'revoked', 'revoked_others')),
  constraint user_sessions_end_consistent check ((ended_at is null) = (end_reason is null))
);

create index user_sessions_user_active_idx
  on public.user_sessions (user_id, last_seen_at desc) where ended_at is null;
create index user_sessions_user_ended_idx
  on public.user_sessions (user_id, ended_at desc) where ended_at is not null;

revoke all on public.user_sessions from public, anon, authenticated;

grant select, insert on public.user_sessions to engage_app;
grant update (last_seen_at, ended_at, end_reason) on public.user_sessions to engage_app;

alter table public.user_sessions enable row level security;

create policy user_sessions_select on public.user_sessions for select to engage_app
  using (user_id = public.engage_current_user_id());

create policy user_sessions_insert on public.user_sessions for insert to engage_app
  with check (
    user_id = public.engage_current_user_id()
    and ended_at is null
    and end_reason is null
  );

-- Sessions can be kept alive or ended, never reopened.
create policy user_sessions_update on public.user_sessions for update to engage_app
  using (user_id = public.engage_current_user_id() and ended_at is null)
  with check (user_id = public.engage_current_user_id());
