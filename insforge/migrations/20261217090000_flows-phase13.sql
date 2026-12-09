-- Campaign flows, phase 13: WhatsApp OTP, contests and referrals. With these, every step in
-- the spec is live.
-- WhatsApp OTP: the API makes a 6-digit code with server-side randomness and passes it here;
-- only a salted SHA-256 hash is kept for checking, with an expiry and an attempt limit. The
-- code itself waits in `pending_code` until the worker claims it for delivery (once), and is
-- cleared then or when the code expires or is replaced. Codes are transactional messages the
-- participant asks for, so they don't need marketing consent. The API refuses to publish flows
-- with the step until a real WhatsApp provider is configured.
-- Contests: one written entry per participant and step; organisers shortlist and place entries,
-- then announce, which emits each entrant's result once.
-- Referrals: one invite code per participant and step; a friend who joins the campaign for the
-- first time through it is credited once, and the inviter's journey gets the running count.
-- Additive: new tables and functions, and create-or-replace of engage_flow_insights with the
-- same signature.

-- ---------------------------------------------------------------------------
-- WhatsApp codes. One row per code asked for; at most one is pending per participation and
-- step (asking again replaces it).
-- ---------------------------------------------------------------------------

create table public.flow_otp_codes (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null,
  campaign_id          uuid not null,
  participation_id     uuid not null,
  customer_id          uuid not null,
  run_id               uuid,
  node_id              text not null,
  flow_version         integer not null,
  phone                text not null,
  template             text not null,
  language             text not null,
  salt                 text not null,
  code_hash            text not null,
  pending_code         text,
  status               text not null default 'pending',
  attempts             integer not null default 0,
  max_attempts         integer not null,
  expires_at           timestamptz not null,
  delivery_status      text not null default 'queued',
  provider             text,
  provider_message_id  text,
  last_error           text,
  created_at           timestamptz not null default now(),
  sent_at              timestamptz,
  verified_at          timestamptz,
  constraint flow_otp_codes_participation_fk foreign key (organization_id, participation_id)
    references public.participations (organization_id, id) on delete cascade,
  constraint flow_otp_codes_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint flow_otp_codes_run_fk foreign key (organization_id, run_id)
    references public.flow_runs (organization_id, id) on delete cascade,
  constraint flow_otp_codes_node_id_format check (node_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint flow_otp_codes_phone_format check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  constraint flow_otp_codes_template_format check (template ~ '^[a-z0-9_]{1,64}$'),
  constraint flow_otp_codes_hash_format check (code_hash ~ '^[0-9a-f]{64}$'),
  constraint flow_otp_codes_pending_code_format check (pending_code ~ '^[0-9]{6}$'),
  constraint flow_otp_codes_status_check
    check (status in ('pending', 'verified', 'failed', 'expired', 'replaced')),
  constraint flow_otp_codes_delivery_check
    check (delivery_status in ('queued', 'sending', 'sent', 'failed')),
  constraint flow_otp_codes_attempts_check
    check (attempts >= 0 and max_attempts between 3 and 10 and attempts <= max_attempts)
);
create unique index flow_otp_codes_pending_key
  on public.flow_otp_codes (participation_id, node_id) where status = 'pending';
create index flow_otp_codes_participation_idx
  on public.flow_otp_codes (participation_id, node_id, created_at desc);
create index flow_otp_codes_delivery_idx
  on public.flow_otp_codes (created_at) where delivery_status = 'queued';
create index flow_otp_codes_campaign_idx
  on public.flow_otp_codes (organization_id, campaign_id, node_id);

-- ---------------------------------------------------------------------------
-- Contest entries (one per participation and step) and announced results (one per step).
-- ---------------------------------------------------------------------------

create table public.flow_contest_entries (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  campaign_id       uuid not null,
  participation_id  uuid not null,
  customer_id       uuid not null,
  run_id            uuid,
  node_id           text not null,
  flow_version      integer not null,
  body              text not null,
  shortlisted       boolean not null default false,
  place             text,
  judged_by         uuid,
  judged_at         timestamptz,
  created_at        timestamptz not null default now(),
  constraint flow_contest_entries_participation_fk foreign key (organization_id, participation_id)
    references public.participations (organization_id, id) on delete cascade,
  constraint flow_contest_entries_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint flow_contest_entries_run_fk foreign key (organization_id, run_id)
    references public.flow_runs (organization_id, id) on delete cascade,
  constraint flow_contest_entries_participation_node_key unique (participation_id, node_id),
  constraint flow_contest_entries_node_id_format check (node_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint flow_contest_entries_body_check check (char_length(body) between 1 and 2000),
  constraint flow_contest_entries_place_check check (place ~ '^place[1-5]$')
);
create index flow_contest_entries_campaign_idx
  on public.flow_contest_entries (organization_id, campaign_id, node_id, created_at);

create table public.flow_contest_results (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  campaign_id      uuid not null,
  node_id          text not null,
  entries          integer not null,
  placed           integer not null,
  announced_by     uuid,
  announced_at     timestamptz not null default now(),
  constraint flow_contest_results_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint flow_contest_results_campaign_node_key unique (campaign_id, node_id),
  constraint flow_contest_results_node_id_format check (node_id ~ '^[A-Za-z0-9_-]{1,64}$')
);

-- ---------------------------------------------------------------------------
-- Referrals: invite codes (one per participation and step) and the friends credited to them.
-- ---------------------------------------------------------------------------

create table public.flow_referral_codes (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  campaign_id       uuid not null,
  participation_id  uuid not null,
  customer_id       uuid not null,
  node_id           text not null,
  code              text not null,
  created_at        timestamptz not null default now(),
  constraint flow_referral_codes_participation_fk foreign key (organization_id, participation_id)
    references public.participations (organization_id, id) on delete cascade,
  constraint flow_referral_codes_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint flow_referral_codes_participation_node_key unique (participation_id, node_id),
  constraint flow_referral_codes_code_key unique (code),
  constraint flow_referral_codes_org_id_key unique (organization_id, id),
  constraint flow_referral_codes_node_id_format check (node_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint flow_referral_codes_code_format check (code ~ '^[0-9a-f]{12}$')
);
create index flow_referral_codes_campaign_idx
  on public.flow_referral_codes (organization_id, campaign_id, node_id);

create table public.flow_referrals (
  id                       uuid primary key default gen_random_uuid(),
  organization_id          uuid not null,
  campaign_id              uuid not null,
  code_id                  uuid not null,
  node_id                  text not null,
  referrer_customer_id     uuid not null,
  friend_participation_id  uuid not null,
  friend_customer_id       uuid not null,
  created_at               timestamptz not null default now(),
  constraint flow_referrals_code_fk foreign key (organization_id, code_id)
    references public.flow_referral_codes (organization_id, id) on delete cascade,
  constraint flow_referrals_friend_participation_fk
    foreign key (organization_id, friend_participation_id)
    references public.participations (organization_id, id) on delete cascade,
  constraint flow_referrals_friend_key unique (friend_participation_id),
  constraint flow_referrals_not_self check (referrer_customer_id <> friend_customer_id)
);
create index flow_referrals_code_idx on public.flow_referrals (code_id);
create index flow_referrals_campaign_idx
  on public.flow_referrals (organization_id, campaign_id, node_id);

-- ---------------------------------------------------------------------------
-- WhatsApp OTP, participant side.
-- ---------------------------------------------------------------------------

-- Asks for a code for the OTP step the journey waits at. p_code: the API's random 6 digits.
-- Returns {status: queued | too_many | wait | not_joined | not_open}.
create or replace function public.engage_flow_otp_request(
  p_campaign uuid, p_node text, p_version integer, p_phone text, p_code text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_me      record;
  v_open    record;
  v_cfg     jsonb;
  v_sends   integer;
  v_last    timestamptz;
  v_salt    text := replace(gen_random_uuid()::text, '-', '');
  v_expires timestamptz;
begin
  if coalesce(p_phone, '') !~ '^\+[1-9][0-9]{7,14}$' or coalesce(p_code, '') !~ '^[0-9]{6}$' then
    raise exception 'OTP_INVALID: Phone number or code is not valid.' using errcode = 'P0001';
  end if;
  select * into v_me from public.engage_flow_my_participation(p_campaign);
  if not found then
    return jsonb_build_object('status', 'not_joined');
  end if;
  select * into v_open from public.engage_flow_open_step(
    p_campaign, v_me.participation_id, p_node, p_version, 'flow.otp_checked',
    array['customer.whatsapp_otp']);
  if not found then
    return jsonb_build_object('status', 'not_open');
  end if;
  v_cfg := v_open.node -> 'config';

  select count(*), max(o.created_at) into v_sends, v_last
  from public.flow_otp_codes o
  where o.participation_id = v_me.participation_id and o.node_id = p_node;
  if v_sends >= 3 then
    return jsonb_build_object('status', 'too_many');
  end if;
  if v_last > now() - interval '60 seconds' then
    return jsonb_build_object('status', 'wait',
      'retryAfter', ceil(extract(epoch from v_last + interval '60 seconds' - now()))::integer);
  end if;

  update public.flow_otp_codes o
  set status = 'replaced', pending_code = null
  where o.participation_id = v_me.participation_id and o.node_id = p_node and o.status = 'pending';

  v_expires := now() + make_interval(mins => least(greatest(
    coalesce((v_cfg ->> 'expiryMinutes')::integer, 10), 5), 30));
  insert into public.flow_otp_codes (
    organization_id, campaign_id, participation_id, customer_id, run_id, node_id, flow_version,
    phone, template, language, salt, code_hash, pending_code, max_attempts, expires_at
  ) values (
    v_me.organization_id, p_campaign, v_me.participation_id, v_me.customer_id, v_open.run_id,
    p_node, p_version, p_phone, coalesce(v_cfg ->> 'template', ''),
    coalesce(v_cfg ->> 'language', 'en'), v_salt,
    encode(sha256(convert_to(v_salt || p_code, 'UTF8')), 'hex'), p_code,
    least(greatest(coalesce((v_cfg ->> 'maxAttempts')::integer, 5), 3), 10), v_expires
  );
  return jsonb_build_object('status', 'queued', 'expiresAt', v_expires,
    'sendsLeft', 3 - v_sends - 1);
end
$$;

-- Checks a code for the OTP step the journey waits at. The right code verifies the number
-- (saved as the customer's phone); using up the attempts takes "Wrong code". Wrong attempts are
-- kept even though the call returns normally.
-- Returns {status: verified | wrong (attemptsLeft) | failed | expired | no_code | not_joined |
-- not_open}.
create or replace function public.engage_flow_otp_verify(
  p_campaign uuid, p_node text, p_version integer, p_code text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_me    record;
  v_open  record;
  v_otp   public.flow_otp_codes%rowtype;
  v_port  text;
begin
  if coalesce(p_code, '') !~ '^[0-9]{6}$' then
    raise exception 'OTP_INVALID: Enter the 6-digit code.' using errcode = 'P0001';
  end if;
  select * into v_me from public.engage_flow_my_participation(p_campaign);
  if not found then
    return jsonb_build_object('status', 'not_joined');
  end if;
  select * into v_open from public.engage_flow_open_step(
    p_campaign, v_me.participation_id, p_node, p_version, 'flow.otp_checked',
    array['customer.whatsapp_otp']);
  if not found then
    return jsonb_build_object('status', 'not_open');
  end if;
  select * into v_otp from public.flow_otp_codes o
  where o.participation_id = v_me.participation_id and o.node_id = p_node and o.status = 'pending'
  for update;
  if not found then
    return jsonb_build_object('status', 'no_code');
  end if;
  if v_otp.expires_at <= now() then
    update public.flow_otp_codes o set status = 'expired', pending_code = null where o.id = v_otp.id;
    return jsonb_build_object('status', 'expired');
  end if;

  if encode(sha256(convert_to(v_otp.salt || p_code, 'UTF8')), 'hex') = v_otp.code_hash then
    update public.flow_otp_codes o
    set status = 'verified', verified_at = now(), pending_code = null
    where o.id = v_otp.id;
    update public.customers cu set phone = v_otp.phone
    where cu.organization_id = v_me.organization_id and cu.id = v_me.customer_id;
    v_port := 'verified';
  else
    update public.flow_otp_codes o
    set attempts = o.attempts + 1,
        status = case when o.attempts + 1 >= o.max_attempts then 'failed' else 'pending' end,
        pending_code = case when o.attempts + 1 >= o.max_attempts then null else o.pending_code end
    where o.id = v_otp.id;
    if v_otp.attempts + 1 < v_otp.max_attempts then
      return jsonb_build_object('status', 'wrong',
        'attemptsLeft', v_otp.max_attempts - v_otp.attempts - 1);
    end if;
    v_port := 'failed';
  end if;

  perform public.engage_flow_emit(
    v_me.organization_id, 'flow.otp_checked', v_me.customer_id, p_campaign,
    jsonb_build_object('targetType', 'flow_run', 'targetId', v_open.run_id, 'nodeId', p_node,
      'port', v_port),
    'flow.otp:' || v_me.participation_id || ':' || p_node);
  return jsonb_build_object('status', v_port);
end
$$;

-- ---------------------------------------------------------------------------
-- WhatsApp OTP, worker side. Each code is handed out once: claiming clears it, so a failed
-- delivery isn't retried (the participant asks for a new code instead).
-- ---------------------------------------------------------------------------

create or replace function public.engage_flow_claim_otps(p_limit integer)
returns table (id uuid, phone text, template text, language text, code text)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
begin
  -- Codes nobody can use any more are forgotten.
  update public.flow_otp_codes o set pending_code = null
  where o.pending_code is not null and (o.status <> 'pending' or o.expires_at <= now());

  return query
  with due as (
    select o.id from public.flow_otp_codes o
    where o.delivery_status = 'queued' and o.status = 'pending' and o.expires_at > now()
      and o.pending_code is not null
    order by o.created_at
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
    for update skip locked
  ),
  claimed as (
    select o.id, o.pending_code from public.flow_otp_codes o join due on due.id = o.id
  )
  update public.flow_otp_codes o
  set delivery_status = 'sending', pending_code = null
  from claimed
  where o.id = claimed.id
  returning o.id, o.phone, o.template, o.language, claimed.pending_code;
end
$$;

create or replace function public.engage_flow_otp_delivered(
  p_id uuid, p_ok boolean, p_provider text, p_provider_message_id text, p_error text
) returns void
language sql security definer set search_path = pg_catalog, public, pg_temp
as $$
  update public.flow_otp_codes o
  set delivery_status = case when coalesce(p_ok, false) then 'sent' else 'failed' end,
      provider = left(p_provider, 40),
      provider_message_id = left(p_provider_message_id, 200),
      last_error = case when coalesce(p_ok, false) then null else left(p_error, 300) end,
      sent_at = case when coalesce(p_ok, false) then now() end
  where o.id = p_id and o.delivery_status = 'sending'
$$;

-- ---------------------------------------------------------------------------
-- Contests.
-- ---------------------------------------------------------------------------

-- Sends the participant's entry to the contest their journey waits at (before it closes).
-- Returns {status: recorded | duplicate | not_joined | not_open}.
create or replace function public.engage_flow_contest_enter(
  p_campaign uuid, p_node text, p_version integer, p_body text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_me    record;
  v_open  record;
  v_body  text := btrim(coalesce(p_body, ''));
  v_max   integer;
begin
  select * into v_me from public.engage_flow_my_participation(p_campaign);
  if not found then
    return jsonb_build_object('status', 'not_joined');
  end if;
  -- The step's wait times out when entries close, so a closed contest isn't open.
  select * into v_open from public.engage_flow_open_step(
    p_campaign, v_me.participation_id, p_node, p_version, 'flow.contest_entered',
    array['engagement.contest']);
  if not found then
    return jsonb_build_object('status', 'not_open');
  end if;
  v_max := least(coalesce((v_open.node -> 'config' ->> 'maxLength')::integer, 500), 2000);
  if char_length(v_body) not between 1 and v_max then
    raise exception 'CONTEST_INVALID: Entry is empty or too long.' using errcode = 'P0001';
  end if;
  insert into public.flow_contest_entries (
    organization_id, campaign_id, participation_id, customer_id, run_id, node_id, flow_version,
    body
  ) values (
    v_me.organization_id, p_campaign, v_me.participation_id, v_me.customer_id, v_open.run_id,
    p_node, p_version, v_body
  )
  on conflict (participation_id, node_id) do nothing;
  if not found then
    return jsonb_build_object('status', 'duplicate');
  end if;
  perform public.engage_flow_emit(
    v_me.organization_id, 'flow.contest_entered', v_me.customer_id, p_campaign,
    jsonb_build_object('targetType', 'flow_run', 'targetId', v_open.run_id, 'nodeId', p_node),
    'flow.contest_entry:' || v_me.participation_id || ':' || p_node);
  return jsonb_build_object('status', 'recorded');
end
$$;

-- The newest version of a contest step (its closing time and placings). Private.
create or replace function public.engage_flow_contest_node(p_campaign uuid, p_node text)
returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select n from public.campaign_flow_versions fv
  cross join lateral jsonb_array_elements(fv.graph -> 'nodes') n
  where fv.campaign_id = p_campaign and n ->> 'id' = p_node and n ->> 'type' = 'engagement.contest'
  order by fv.version desc limit 1
$$;

-- An organiser shortlists or places an entry (needs campaigns.manage and customers.read).
-- p_placing: 'place1'… within the step's placings, or null. Not after results are announced.
create or replace function public.engage_flow_contest_judge(
  p_entry uuid, p_shortlisted boolean, p_placing text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_entry  public.flow_contest_entries%rowtype;
  v_node   jsonb;
begin
  select * into v_entry from public.flow_contest_entries ce where ce.id = p_entry for update;
  if not found or not public.engage_is_current_org(v_entry.organization_id)
     or not public.engage_has_org_permission(v_entry.organization_id, 'campaigns.manage')
     or not public.engage_has_org_permission(v_entry.organization_id, 'customers.read') then
    return null;
  end if;
  if exists (select 1 from public.flow_contest_results cr
             where cr.campaign_id = v_entry.campaign_id and cr.node_id = v_entry.node_id) then
    raise exception 'CONTEST_ANNOUNCED: Results were already announced.' using errcode = 'P0001';
  end if;
  v_node := public.engage_flow_contest_node(v_entry.campaign_id, v_entry.node_id);
  if p_placing is not null then
    if p_placing !~ '^place[1-5]$' then
      raise exception 'CONTEST_INVALID: Unknown placing.' using errcode = 'P0001';
    end if;
    if substr(p_placing, 6)::integer
       > jsonb_array_length(coalesce(v_node -> 'config' -> 'placings', '[]'::jsonb)) then
      raise exception 'CONTEST_INVALID: Unknown placing.' using errcode = 'P0001';
    end if;
  end if;
  update public.flow_contest_entries ce
  set shortlisted = coalesce(p_shortlisted, false) or p_placing is not null,
      place = p_placing, judged_by = public.engage_current_user_id(), judged_at = now()
  where ce.id = p_entry
  returning * into v_entry;
  return jsonb_build_object('id', v_entry.id, 'shortlisted', v_entry.shortlisted,
    'placing', v_entry.place);
end
$$;

-- Announces a contest's results once entries have closed: every entrant's journey takes their
-- placing's path, or "Not placed". Returns {entries, placed}; null without permission.
create or replace function public.engage_flow_contest_announce(p_campaign uuid, p_node text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org     uuid;
  v_node    jsonb;
  v_closes  timestamptz;
  v_entry   record;
  v_entries integer := 0;
  v_placed  integer := 0;
begin
  select c.organization_id into v_org from public.campaigns c
  where c.id = p_campaign and public.engage_is_current_org(c.organization_id)
    and public.engage_has_org_permission(c.organization_id, 'campaigns.manage');
  if v_org is null then
    return null;
  end if;
  v_node := public.engage_flow_contest_node(p_campaign, p_node);
  if v_node is null then
    raise exception 'CONTEST_NOT_FOUND: No contest step with that id.' using errcode = 'P0001';
  end if;
  v_closes := nullif(v_node -> 'config' ->> 'closesAt', '')::timestamptz;
  if v_closes is null or v_closes > now() then
    raise exception 'CONTEST_OPEN: Entries haven''t closed yet.' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_campaign::text || ':' || p_node, 13));
  if exists (select 1 from public.flow_contest_results cr
             where cr.campaign_id = p_campaign and cr.node_id = p_node) then
    raise exception 'CONTEST_ANNOUNCED: Results were already announced.' using errcode = 'P0001';
  end if;

  for v_entry in
    select ce.* from public.flow_contest_entries ce
    where ce.organization_id = v_org and ce.campaign_id = p_campaign and ce.node_id = p_node
    order by ce.created_at
  loop
    v_entries := v_entries + 1;
    if v_entry.place is not null then
      v_placed := v_placed + 1;
    end if;
    perform public.engage_flow_emit(
      v_org, 'flow.contest_result', v_entry.customer_id, p_campaign,
      jsonb_build_object('targetType', 'flow_run', 'targetId', v_entry.run_id, 'nodeId', p_node,
        'port', coalesce(v_entry.place, 'not_placed')),
      'flow.contest_result:' || v_entry.participation_id || ':' || p_node);
  end loop;
  insert into public.flow_contest_results (
    organization_id, campaign_id, node_id, entries, placed, announced_by
  ) values (v_org, p_campaign, p_node, v_entries, v_placed, public.engage_current_user_id());
  return jsonb_build_object('entries', v_entries, 'placed', v_placed);
end
$$;

-- ---------------------------------------------------------------------------
-- Referrals.
-- ---------------------------------------------------------------------------

-- The participant's invite code for the referral step their journey waits at (made once).
-- Returns {status: ok, code, joined} | {status: not_joined | not_open}.
create or replace function public.engage_flow_referral_link(
  p_campaign uuid, p_node text, p_version integer
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_me    record;
  v_open  record;
  v_code  public.flow_referral_codes%rowtype;
begin
  select * into v_me from public.engage_flow_my_participation(p_campaign);
  if not found then
    return jsonb_build_object('status', 'not_joined');
  end if;
  select * into v_code from public.flow_referral_codes rc
  where rc.participation_id = v_me.participation_id and rc.node_id = p_node;
  if not found then
    select * into v_open from public.engage_flow_open_step(
      p_campaign, v_me.participation_id, p_node, p_version, 'flow.referral_joined',
      array['engagement.referral']);
    if not found then
      return jsonb_build_object('status', 'not_open');
    end if;
    insert into public.flow_referral_codes (
      organization_id, campaign_id, participation_id, customer_id, node_id, code
    ) values (
      v_me.organization_id, p_campaign, v_me.participation_id, v_me.customer_id, p_node,
      left(replace(gen_random_uuid()::text, '-', ''), 12)
    )
    on conflict (participation_id, node_id) do nothing;
    select * into v_code from public.flow_referral_codes rc
    where rc.participation_id = v_me.participation_id and rc.node_id = p_node;
  end if;
  return jsonb_build_object('status', 'ok', 'code', v_code.code,
    'joined', (select count(*) from public.flow_referrals fr where fr.code_id = v_code.id));
end
$$;

-- Credits a friend who just joined the campaign (their first time) through an invite code.
-- Called by the API right after a join, as the friend. Returns {status: credited | ignored}.
create or replace function public.engage_flow_referral_credit(p_campaign uuid, p_code text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_me     record;
  v_code   public.flow_referral_codes%rowtype;
  v_joined timestamptz;
  v_count  integer;
begin
  if coalesce(p_code, '') !~ '^[0-9a-f]{12}$' then
    return jsonb_build_object('status', 'ignored');
  end if;
  select * into v_me from public.engage_flow_my_participation(p_campaign);
  if not found then
    return jsonb_build_object('status', 'ignored');
  end if;
  select p.joined_at into v_joined from public.participations p where p.id = v_me.participation_id;
  select * into v_code from public.flow_referral_codes rc
  where rc.code = p_code and rc.campaign_id = p_campaign
    and rc.organization_id = v_me.organization_id;
  -- Only a participation that started just now, and never the inviter themself.
  if not found or v_code.customer_id = v_me.customer_id
     or v_joined < now() - interval '10 minutes' then
    return jsonb_build_object('status', 'ignored');
  end if;
  insert into public.flow_referrals (
    organization_id, campaign_id, code_id, node_id, referrer_customer_id,
    friend_participation_id, friend_customer_id
  ) values (
    v_me.organization_id, p_campaign, v_code.id, v_code.node_id, v_code.customer_id,
    v_me.participation_id, v_me.customer_id
  )
  on conflict (friend_participation_id) do nothing;
  if not found then
    return jsonb_build_object('status', 'ignored');
  end if;
  select count(*) into v_count from public.flow_referrals fr where fr.code_id = v_code.id;
  perform public.engage_flow_emit(
    v_me.organization_id, 'flow.referral_joined', v_code.customer_id, p_campaign,
    jsonb_build_object('nodeId', v_code.node_id, 'count', v_count),
    'flow.referral:' || v_me.participation_id);
  return jsonb_build_object('status', 'credited');
end
$$;

-- ---------------------------------------------------------------------------
-- Insights: as phase 12, plus WhatsApp codes, contests and referrals.
-- ---------------------------------------------------------------------------

create or replace function public.engage_flow_insights(p_campaign uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  with c as (
    select c.id, c.organization_id from public.campaigns c
    where c.id = p_campaign
      and public.engage_is_current_org(c.organization_id)
      and (public.engage_has_org_permission(c.organization_id, 'campaigns.manage')
        or public.engage_has_org_permission(c.organization_id, 'analytics.read')
        or public.engage_has_org_permission(c.organization_id, 'analytics.aggregate.read'))
  ),
  runs as (
    select r.id, r.status, r.state ->> 'nodeId' as at_node
    from public.flow_runs r join c on r.organization_id = c.organization_id and r.campaign_id = c.id
  )
  select case when not exists (select 1 from c) then null else jsonb_build_object(
    'journeys', (
      select jsonb_build_object(
        'total', count(*),
        'active', count(*) filter (where status in ('active', 'waiting')),
        'completed', count(*) filter (where status = 'completed'),
        'failed', count(*) filter (where status = 'failed'))
      from runs),
    'nodes', coalesce((
      select jsonb_object_agg(x.node_id, x.counts) from (
        select s.node_id, jsonb_build_object(
          'waiting', (select count(*) from runs w where w.status = 'waiting' and w.at_node = s.node_id),
          'passed', count(distinct s.run_id) filter (where s.outcome = 'passed'),
          'completed', count(distinct s.run_id) filter (where s.outcome = 'completed'),
          'failed', count(distinct s.run_id) filter (where s.outcome = 'failed')) as counts
        from public.flow_run_steps s join runs r on r.id = s.run_id
        group by s.node_id) x), '{}'::jsonb),
    'messages', coalesce((
      select jsonb_object_agg(x.node_id, x.counts) from (
        select m.node_id, jsonb_build_object(
          'queued', count(*) filter (where m.status in ('queued', 'sending')),
          'sent', count(*) filter (where m.status = 'sent'),
          'failed', count(*) filter (where m.status = 'failed'),
          'skipped', count(*) filter (where m.status = 'skipped'),
          'optedOut', count(*) filter (where m.skip_reason = 'opted_out'),
          'testOnly', count(*) filter (where m.status = 'sent' and m.provider = 'log')) as counts
        from public.flow_messages m join runs r on r.id = m.run_id
        group by m.node_id) x), '{}'::jsonb),
    'rewards', coalesce((
      select jsonb_object_agg(x.node_id, x.counts) from (
        select g.node_id, jsonb_build_object(
          'unlocked', count(*) filter (where g.status = 'unlocked'),
          'unavailable', count(*) filter (where g.status = 'unavailable'),
          'redeemed', count(*) filter (where rc.status = 'redeemed')) as counts
        from public.flow_reward_grants g join runs r on r.id = g.run_id
        left join public.reward_claims rc on rc.id = g.claim_id
        group by g.node_id) x), '{}'::jsonb),
    'variants', coalesce((
      select jsonb_object_agg(y.node_id, y.ports) from (
        select z.node_id, jsonb_object_agg(z.port, jsonb_build_object(
          'entered', z.entered, 'completed', z.completed)) as ports
        from (
          select s.node_id, s.port,
            count(distinct s.run_id) as entered,
            count(distinct s.run_id) filter (where r.status = 'completed') as completed
          from public.flow_run_steps s join runs r on r.id = s.run_id
          where s.node_type = 'analytics.ab_test' and s.outcome = 'passed' and s.port is not null
          group by s.node_id, s.port) z
        group by z.node_id) y), '{}'::jsonb),
    'ai', coalesce((
      select jsonb_object_agg(y.node_id, y.options) from (
        select z.node_id, jsonb_object_agg(z.opt, jsonb_build_object(
          'entered', z.entered, 'completed', z.completed, 'byAi', z.by_ai)) as options
        from (
          select s.node_id, s.detail ->> 'option' as opt,
            count(distinct s.run_id) as entered,
            count(distinct s.run_id) filter (where r.status = 'completed') as completed,
            count(distinct s.run_id) filter (where s.detail ->> 'by' = 'ai') as by_ai
          from public.flow_run_steps s join runs r on r.id = s.run_id
          where s.node_type in ('ai.decision', 'ai.personalization', 'ai.segmentation',
                                'ai.recommendation') and s.outcome = 'passed'
            and s.detail ->> 'option' in ('a', 'b', 'c', 'd')
          group by s.node_id, s.detail ->> 'option') z
        group by z.node_id) y), '{}'::jsonb),
    'codes', coalesce((
      select jsonb_object_agg(x.node_id, x.n) from (
        select fc.node_id, count(*) as n
        from public.flow_codes fc join runs r on r.id = fc.run_id
        group by fc.node_id) x), '{}'::jsonb),
    -- Measured revenue recorded by "Track revenue" steps, per currency (never converted).
    'revenue', coalesce((
      select jsonb_agg(jsonb_build_object('currency', x.currency, 'amount', x.amount,
        'journeys', x.journeys) order by x.amount desc)
      from (
        select e.metadata ->> 'currency' as currency,
          sum((e.metadata ->> 'amount')::numeric) as amount,
          count(distinct e.metadata ->> 'targetId') as journeys
        from public.domain_events e join c on e.organization_id = c.organization_id
        where e.campaign_id = c.id and e.type = 'flow.revenue'
        group by e.metadata ->> 'currency') x), '[]'::jsonb),
    -- Phase 10: named engagements (journeys that recorded each name) and webhook calls per step.
    'engagement', coalesce((
      select jsonb_agg(jsonb_build_object('name', x.name, 'journeys', x.journeys)
        order by x.journeys desc, x.name)
      from (
        select e.metadata ->> 'name' as name, count(distinct e.metadata ->> 'targetId') as journeys
        from public.domain_events e join c on e.organization_id = c.organization_id
        where e.campaign_id = c.id and e.type = 'flow.engagement'
        group by e.metadata ->> 'name') x), '[]'::jsonb),
    'webhooks', coalesce((
      select jsonb_object_agg(x.node_id, x.counts) from (
        select w.node_id, jsonb_build_object(
          'delivered', count(*) filter (where w.status = 'delivered'),
          'failed', count(*) filter (where w.status = 'failed'),
          'pending', count(*) filter (where w.status in ('queued', 'sending'))) as counts
        from public.flow_webhook_requests w join runs r on r.id = w.run_id
        group by w.node_id) x), '{}'::jsonb),
    -- Phase 11: answers per form step. `tally` holds closed answers only (never free text).
    'forms', coalesce((
      select jsonb_object_agg(x.node_id, jsonb_build_object(
        'responses', x.responses, 'passed', x.passed, 'avgScore', x.avg_score,
        'tally', coalesce((
          select jsonb_object_agg(t.v, t.n) from (
            select u.v, count(*) as n
            from public.flow_form_responses f2
            cross join lateral unnest(f2.tally) as u(v)
            join c on f2.organization_id = c.organization_id and f2.campaign_id = c.id
            where f2.node_id = x.node_id
            group by u.v) t), '{}'::jsonb)))
      from (
        select fr.node_id, count(*) as responses,
          count(*) filter (where fr.port = 'passed') as passed,
          round(avg(fr.score)::numeric, 2) as avg_score
        from public.flow_form_responses fr
        join c on fr.organization_id = c.organization_id and fr.campaign_id = c.id
        group by fr.node_id) x), '{}'::jsonb),
    'linkClicks', (
      select count(*) from public.domain_events e join c on e.organization_id = c.organization_id
      where e.campaign_id = c.id and e.type = 'flow.link_clicked'),
    -- Phase 12: plays per game step (prizes won per prize id, and no-prize plays) and location
    -- checks per step (nearby or not). Counts only: no positions are stored anywhere.
    'games', coalesce((
      select jsonb_object_agg(x.node_id, jsonb_build_object(
        'plays', x.plays, 'lost', x.lost,
        'prizes', coalesce((
          select jsonb_object_agg(t.prize_id, t.n) from (
            select gp.prize_id, count(*) as n
            from public.flow_game_plays gp
            join c on gp.organization_id = c.organization_id and gp.campaign_id = c.id
            where gp.node_id = x.node_id and gp.prize_id is not null
            group by gp.prize_id) t), '{}'::jsonb)))
      from (
        select gp.node_id, count(*) as plays, count(*) filter (where gp.prize_id is null) as lost
        from public.flow_game_plays gp
        join c on gp.organization_id = c.organization_id and gp.campaign_id = c.id
        group by gp.node_id) x), '{}'::jsonb),
    'locations', coalesce((
      select jsonb_object_agg(x.node_id, jsonb_build_object('near', x.near, 'far', x.far))
      from (
        select lc.node_id,
          count(*) filter (where lc.port = 'near') as near,
          count(*) filter (where lc.port = 'far') as far
        from public.flow_location_checks lc
        join c on lc.organization_id = c.organization_id and lc.campaign_id = c.id
        group by lc.node_id) x), '{}'::jsonb),
    -- Phase 13: WhatsApp codes per step (never the codes or numbers), contest entries and
    -- whether results were announced, and referral links and the friends who joined.
    'otp', coalesce((
      select jsonb_object_agg(x.node_id, jsonb_build_object(
        'codes', x.codes, 'sent', x.sent, 'verified', x.verified, 'failed', x.failed,
        'testOnly', x.test_only))
      from (
        select o.node_id, count(*) as codes,
          count(*) filter (where o.delivery_status = 'sent') as sent,
          count(*) filter (where o.status = 'verified') as verified,
          count(*) filter (where o.status = 'failed') as failed,
          count(*) filter (where o.delivery_status = 'sent' and o.provider = 'log') as test_only
        from public.flow_otp_codes o
        join c on o.organization_id = c.organization_id and o.campaign_id = c.id
        group by o.node_id) x), '{}'::jsonb),
    'contests', coalesce((
      select jsonb_object_agg(x.node_id, jsonb_build_object(
        'entries', x.entries, 'shortlisted', x.shortlisted, 'placed', x.placed,
        'announced', exists (
          select 1 from public.flow_contest_results cr
          join c on cr.organization_id = c.organization_id and cr.campaign_id = c.id
          where cr.node_id = x.node_id)))
      from (
        select ce.node_id, count(*) as entries,
          count(*) filter (where ce.shortlisted) as shortlisted,
          count(*) filter (where ce.place is not null) as placed
        from public.flow_contest_entries ce
        join c on ce.organization_id = c.organization_id and ce.campaign_id = c.id
        group by ce.node_id) x), '{}'::jsonb),
    'referrals', coalesce((
      select jsonb_object_agg(x.node_id, jsonb_build_object('links', x.links, 'friends', x.friends))
      from (
        select rc.node_id, count(*) as links,
          (select count(*) from public.flow_referrals fr
           where fr.organization_id = c.organization_id and fr.campaign_id = c.id
             and fr.node_id = rc.node_id) as friends
        from public.flow_referral_codes rc
        join c on rc.organization_id = c.organization_id and rc.campaign_id = c.id
        group by rc.node_id, c.organization_id, c.id) x), '{}'::jsonb)
  ) end
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- Codes and their hashes are never readable by the app: only counts, through insights.
revoke all on public.flow_otp_codes from public, anon, authenticated;
alter table public.flow_otp_codes enable row level security;

revoke all on public.flow_contest_entries from public, anon, authenticated;
grant select on public.flow_contest_entries to engage_app;
alter table public.flow_contest_entries enable row level security;
create policy flow_contest_entries_select on public.flow_contest_entries for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'customers.read'));

revoke all on public.flow_contest_results from public, anon, authenticated;
grant select on public.flow_contest_results to engage_app;
alter table public.flow_contest_results enable row level security;
create policy flow_contest_results_select on public.flow_contest_results for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));

revoke all on public.flow_referral_codes from public, anon, authenticated;
alter table public.flow_referral_codes enable row level security;

revoke all on public.flow_referrals from public, anon, authenticated;
grant select on public.flow_referrals to engage_app;
alter table public.flow_referrals enable row level security;
create policy flow_referrals_select on public.flow_referrals for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'customers.read'));

revoke execute on function
  public.engage_flow_otp_request(uuid, text, integer, text, text),
  public.engage_flow_otp_verify(uuid, text, integer, text),
  public.engage_flow_claim_otps(integer),
  public.engage_flow_otp_delivered(uuid, boolean, text, text, text),
  public.engage_flow_contest_enter(uuid, text, integer, text),
  public.engage_flow_contest_node(uuid, text),
  public.engage_flow_contest_judge(uuid, boolean, text),
  public.engage_flow_contest_announce(uuid, text),
  public.engage_flow_referral_link(uuid, text, integer),
  public.engage_flow_referral_credit(uuid, text)
from public, anon, authenticated;

-- Checked against the signed-in participant, or member and permissions, inside.
grant execute on function
  public.engage_flow_otp_request(uuid, text, integer, text, text),
  public.engage_flow_otp_verify(uuid, text, integer, text),
  public.engage_flow_contest_enter(uuid, text, integer, text),
  public.engage_flow_contest_judge(uuid, boolean, text),
  public.engage_flow_contest_announce(uuid, text),
  public.engage_flow_referral_link(uuid, text, integer),
  public.engage_flow_referral_credit(uuid, text)
to engage_app;

grant execute on function
  public.engage_flow_claim_otps(integer),
  public.engage_flow_otp_delivered(uuid, boolean, text, text, text)
to engage_worker;
