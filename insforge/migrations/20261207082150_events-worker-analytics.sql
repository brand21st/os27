-- Engage OS M6: outbox relay support, idempotent consumers, dead letters, analytics aggregates
-- and the live analytics channel.
--
-- Additive only.
--
-- The worker connects as engage_worker (see packages/database/sql/provision-roles.sql). It has no
-- table grants at all: everything it does goes through the SECURITY DEFINER functions below,
-- each of which takes or derives an explicit organization.
--
-- Analytics aggregates are recomputed from the source tables for one (campaign, day) or
-- (organization, day) at a time, so applying an event twice, out of order or late gives the
-- same numbers. processed_events still records every (consumer, event) so each event is applied
-- once and the work is skipped on redelivery.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'engage_app') then
    raise exception 'Role engage_app is missing. Run pnpm db:provision before this migration.';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'engage_worker') then
    raise exception 'Role engage_worker is missing. Run pnpm db:provision before this migration.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Consumers and dead letters
-- ---------------------------------------------------------------------------

create table public.processed_events (
  consumer         text not null,
  event_id         uuid not null references public.domain_events (id) on delete cascade,
  organization_id  uuid not null,
  processed_at     timestamptz not null default now(),
  primary key (consumer, event_id),
  constraint processed_events_consumer_format check (consumer ~ '^[a-z][a-z0-9_.-]{1,62}$')
);

-- Jobs that exhausted their retries (consumer failures) or outbox rows the relay gave up on
-- (consumer = 'relay'). Replaying puts the outbox row back to pending.
create table public.failed_jobs (
  id               bigint generated always as identity primary key,
  organization_id  uuid,
  consumer         text not null,
  event_id         uuid,
  outbox_id        bigint,
  topic            text,
  error            text not null,
  attempts         integer not null default 0,
  failed_at        timestamptz not null default now(),
  replayed_at      timestamptz,
  replayed_by      uuid references auth.users (id) on delete set null
);

create index failed_jobs_open_idx on public.failed_jobs (failed_at desc) where replayed_at is null;

-- ---------------------------------------------------------------------------
-- Aggregates
-- ---------------------------------------------------------------------------

-- Days are local to the campaign's first location (the same timezone as its window).
create table public.campaign_daily_stats (
  organization_id  uuid not null,
  campaign_id      uuid not null,
  day              date not null,
  joined           integer not null default 0,
  engagements      integer not null default 0,
  verified         integer not null default 0,
  unique_visitors  integer not null default 0,
  points_awarded   integer not null default 0,
  updated_at       timestamptz not null default now(),
  primary key (campaign_id, day),
  constraint campaign_daily_stats_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade
);

create index campaign_daily_stats_org_day_idx on public.campaign_daily_stats (organization_id, day);

-- Days are local to the organization's first location (UTC without one).
create table public.org_daily_stats (
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  day               date not null,
  new_customers     integer not null default 0,
  joined            integer not null default 0,
  engagements       integer not null default 0,
  verified          integer not null default 0,
  points_earned     integer not null default 0,
  points_spent      integer not null default 0,
  rewards_claimed   integer not null default 0,
  rewards_redeemed  integer not null default 0,
  updated_at        timestamptz not null default now(),
  primary key (organization_id, day)
);

-- One unguessable key per organization. The live channel is `analytics:<org>:<key>`; the API only
-- hands it to analytics.read holders. Realtime's own tables belong to InsForge, so this key is
-- what keeps other people off the channel (see docs/EVENTS.md for the stricter RLS option).
create table public.analytics_channels (
  organization_id  uuid primary key references public.organizations (id) on delete cascade,
  channel_key      text not null
    default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  created_at       timestamptz not null default now()
);

create index participations_campaign_joined_idx on public.participations (campaign_id, joined_at);

-- ---------------------------------------------------------------------------
-- Timezones and recomputation (private)
-- ---------------------------------------------------------------------------

create or replace function public.engage_campaign_timezone(p_campaign uuid) returns text
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select coalesce((
    select l.timezone
    from public.campaign_locations cl
    join public.locations l on l.organization_id = cl.organization_id and l.id = cl.location_id
    where cl.campaign_id = p_campaign
    order by cl.created_at, l.id
    limit 1
  ), 'UTC')
$$;

create or replace function public.engage_org_timezone(p_org uuid) returns text
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select coalesce((
    select l.timezone from public.locations l
    where l.organization_id = p_org
    order by l.created_at, l.id
    limit 1
  ), 'UTC')
$$;

create or replace function public.engage_refresh_campaign_day(p_campaign uuid, p_day date)
returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org   uuid;
  v_tz    text := public.engage_campaign_timezone(p_campaign);
  v_from  timestamptz;
  v_to    timestamptz;
begin
  select c.organization_id into v_org from public.campaigns c where c.id = p_campaign;
  if v_org is null then
    return;
  end if;
  v_from := p_day::timestamp at time zone v_tz;
  v_to := (p_day + 1)::timestamp at time zone v_tz;

  insert into public.campaign_daily_stats (
    organization_id, campaign_id, day, joined, engagements, verified, unique_visitors,
    points_awarded, updated_at
  )
  select v_org, p_campaign, p_day,
    (select count(*)::int from public.participations p
      where p.campaign_id = p_campaign and p.joined_at >= v_from and p.joined_at < v_to),
    (select count(*)::int from public.qr_scans s
      join public.qr_codes q on q.organization_id = s.organization_id and q.id = s.qr_code_id
      where q.campaign_id = p_campaign and s.scanned_at >= v_from and s.scanned_at < v_to),
    v.verified, v.visitors, v.points, now()
  from (
    select count(*)::int as verified, count(distinct customer_id)::int as visitors,
      coalesce(sum(points), 0)::int as points
    from public.visits
    where organization_id = v_org and campaign_id = p_campaign
      and verified_at >= v_from and verified_at < v_to
  ) v
  on conflict (campaign_id, day) do update set
    joined = excluded.joined, engagements = excluded.engagements, verified = excluded.verified,
    unique_visitors = excluded.unique_visitors, points_awarded = excluded.points_awarded,
    updated_at = now();
end
$$;

create or replace function public.engage_refresh_org_day(p_org uuid, p_day date) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_tz    text := public.engage_org_timezone(p_org);
  v_from  timestamptz := p_day::timestamp at time zone v_tz;
  v_to    timestamptz := (p_day + 1)::timestamp at time zone v_tz;
begin
  insert into public.org_daily_stats (
    organization_id, day, new_customers, joined, engagements, verified, points_earned,
    points_spent, rewards_claimed, rewards_redeemed, updated_at
  ) values (
    p_org, p_day,
    (select count(*)::int from public.customers c
      where c.organization_id = p_org and c.created_at >= v_from and c.created_at < v_to),
    (select count(*)::int from public.participations p
      where p.organization_id = p_org and p.joined_at >= v_from and p.joined_at < v_to),
    (select count(*)::int from public.qr_scans s
      where s.organization_id = p_org and s.scanned_at >= v_from and s.scanned_at < v_to),
    (select count(*)::int from public.visits v
      where v.organization_id = p_org and v.verified_at >= v_from and v.verified_at < v_to),
    (select coalesce(sum(l.delta), 0)::int from public.point_ledger l
      where l.organization_id = p_org and l.created_at >= v_from and l.created_at < v_to
        and l.delta > 0 and l.reason <> 'claim_refund'),
    -- Net of refunds: claims are negative deltas, refunds positive.
    (select coalesce(sum(-l.delta), 0)::int
      from public.point_ledger l
      where l.organization_id = p_org and l.created_at >= v_from and l.created_at < v_to
        and l.reason in ('reward_claim', 'claim_refund')),
    (select count(*)::int from public.reward_claims rc
      where rc.organization_id = p_org and rc.claimed_at >= v_from and rc.claimed_at < v_to
        and rc.status <> 'cancelled'),
    (select count(*)::int from public.reward_claims rc
      where rc.organization_id = p_org and rc.redeemed_at >= v_from and rc.redeemed_at < v_to),
    now()
  )
  on conflict (organization_id, day) do update set
    new_customers = excluded.new_customers, joined = excluded.joined,
    engagements = excluded.engagements, verified = excluded.verified,
    points_earned = excluded.points_earned, points_spent = excluded.points_spent,
    rewards_claimed = excluded.rewards_claimed, rewards_redeemed = excluded.rewards_redeemed,
    updated_at = now();
end
$$;

-- Tells live dashboards that a day's numbers changed. Aggregates only; no customer data.
create or replace function public.engage_publish_stats(p_org uuid, p_campaign uuid, p_day date)
returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_key      text;
  v_payload  jsonb;
begin
  if to_regprocedure('realtime.publish(text,text,jsonb)') is null then
    return;
  end if;
  insert into public.analytics_channels (organization_id) values (p_org) on conflict do nothing;
  select a.channel_key into v_key from public.analytics_channels a where a.organization_id = p_org;

  select jsonb_build_object(
    'day', p_day,
    'org', (select to_jsonb(o) - 'organization_id' - 'updated_at'
            from public.org_daily_stats o where o.organization_id = p_org and o.day = p_day),
    'campaign', case when p_campaign is null then null else (
      select jsonb_build_object('id', s.campaign_id, 'day', s.day, 'joined', s.joined,
        'engagements', s.engagements, 'verified', s.verified, 'pointsAwarded', s.points_awarded)
      from public.campaign_daily_stats s where s.campaign_id = p_campaign and s.day = p_day
    ) end
  ) into v_payload;

  perform realtime.publish('analytics:' || p_org || ':' || v_key, 'stats_updated', v_payload);
end
$$;

-- ---------------------------------------------------------------------------
-- Worker API (engage_worker only)
-- ---------------------------------------------------------------------------

-- Leases up to p_limit due outbox rows. SKIP LOCKED lets several relays run side by side; the
-- lease (available_at in the future) hands the row to another relay if this one dies.
create or replace function public.engage_outbox_claim(p_limit integer, p_lease_seconds integer)
returns table (
  id bigint, event_id uuid, organization_id uuid, topic text, payload jsonb, attempts integer
)
language sql security definer set search_path = pg_catalog, public, pg_temp
as $$
  with due as (
    select o.id from public.outbox o
    where o.status = 'pending' and o.available_at <= now()
    order by o.available_at, o.id
    limit least(greatest(p_limit, 1), 500)
    for update skip locked
  )
  update public.outbox o
  set attempts = o.attempts + 1,
      available_at = now() + make_interval(secs => least(greatest(p_lease_seconds, 5), 600))
  from due
  where o.id = due.id
  returning o.id, o.event_id, o.organization_id, o.topic, o.payload, o.attempts
$$;

create or replace function public.engage_outbox_mark_published(p_ids bigint[]) returns integer
language sql security definer set search_path = pg_catalog, public, pg_temp
as $$
  with done as (
    update public.outbox o
    set status = 'published', published_at = now(), last_error = null
    where o.id = any (p_ids) and o.status = 'pending'
    returning 1
  )
  select count(*)::int from done
$$;

-- Backs off exponentially (2^attempts seconds, at most an hour). After p_max_attempts the row is
-- dead and a failed_jobs entry is written for an admin to replay.
create or replace function public.engage_outbox_mark_retry(
  p_id bigint, p_error text, p_max_attempts integer
) returns text
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.outbox%rowtype;
begin
  update public.outbox o
  set last_error = left(p_error, 1000),
      status = case when o.attempts >= p_max_attempts then 'dead' else 'pending' end,
      available_at = now() + make_interval(secs => least(3600, power(2, o.attempts)::int))
  where o.id = p_id and o.status = 'pending'
  returning * into v_row;
  if not found then
    return 'unchanged';
  end if;
  if v_row.status = 'dead' then
    insert into public.failed_jobs (organization_id, consumer, event_id, outbox_id, topic, error, attempts)
    values (v_row.organization_id, 'relay', v_row.event_id, v_row.id, v_row.topic,
            left(p_error, 1000), v_row.attempts);
  end if;
  return v_row.status;
end
$$;

create or replace function public.engage_record_failed_job(
  p_consumer text, p_event uuid, p_outbox bigint, p_error text, p_attempts integer
) returns bigint
language sql security definer set search_path = pg_catalog, public, pg_temp
as $$
  insert into public.failed_jobs (organization_id, consumer, event_id, outbox_id, topic, error, attempts)
  select e.organization_id, p_consumer, p_event, p_outbox, e.type, left(p_error, 1000), p_attempts
  from (select 1) one
  left join public.domain_events e on e.id = p_event
  returning id
$$;

-- The analytics consumer. Returns false when the event was already applied (or no longer exists).
create or replace function public.engage_consume_analytics(p_event uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_event    public.domain_events%rowtype;
  v_org_day  date;
  v_day      date;
begin
  select * into v_event from public.domain_events e where e.id = p_event;
  if not found then
    return false;
  end if;
  insert into public.processed_events (consumer, event_id, organization_id)
  values ('analytics', v_event.id, v_event.organization_id)
  on conflict do nothing;
  if not found then
    return false;
  end if;

  v_org_day := (v_event.occurred_at at time zone public.engage_org_timezone(v_event.organization_id))::date;
  perform public.engage_refresh_org_day(v_event.organization_id, v_org_day);
  if v_event.campaign_id is not null then
    v_day := (v_event.occurred_at at time zone public.engage_campaign_timezone(v_event.campaign_id))::date;
    perform public.engage_refresh_campaign_day(v_event.campaign_id, v_day);
  end if;
  perform public.engage_publish_stats(v_event.organization_id, v_event.campaign_id, coalesce(v_day, v_org_day));
  return true;
end
$$;

-- Scheduled roll-up for activity that has no event (QR scans): refreshes today and yesterday
-- for live campaigns and their organizations. Returns the number of campaign-days refreshed.
create or replace function public.engage_refresh_recent_stats() returns integer
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_campaign  record;
  v_org       uuid;
  v_today     date;
  v_count     integer := 0;
begin
  for v_campaign in
    select c.id, c.organization_id from public.campaigns c
    where c.lifecycle in ('published', 'paused')
      and (c.starts_at is null or c.starts_at <= now())
      and (c.ends_at is null or c.ends_at >= now() - interval '1 day')
  loop
    v_today := (now() at time zone public.engage_campaign_timezone(v_campaign.id))::date;
    perform public.engage_refresh_campaign_day(v_campaign.id, v_today - 1);
    perform public.engage_refresh_campaign_day(v_campaign.id, v_today);
    perform public.engage_publish_stats(v_campaign.organization_id, v_campaign.id, v_today);
    v_count := v_count + 2;
  end loop;

  for v_org in
    select distinct c.organization_id from public.campaigns c
    where c.lifecycle in ('published', 'paused')
  loop
    v_today := (now() at time zone public.engage_org_timezone(v_org))::date;
    perform public.engage_refresh_org_day(v_org, v_today - 1);
    perform public.engage_refresh_org_day(v_org, v_today);
  end loop;
  return v_count;
end
$$;

-- Rebuilds one organization's aggregates for a date range (after a fix or a replay).
create or replace function public.engage_rebuild_stats(p_org uuid, p_from date, p_to date)
returns integer
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_day       date;
  v_campaign  uuid;
  v_count     integer := 0;
begin
  if p_to < p_from or p_to - p_from > 400 then
    raise exception 'INVALID_RANGE: Choose at most 400 days.' using errcode = 'P0001';
  end if;
  for v_day in select d::date from generate_series(p_from, p_to, interval '1 day') d loop
    perform public.engage_refresh_org_day(p_org, v_day);
    for v_campaign in select c.id from public.campaigns c where c.organization_id = p_org loop
      perform public.engage_refresh_campaign_day(v_campaign, v_day);
      v_count := v_count + 1;
    end loop;
  end loop;
  return v_count;
end
$$;

-- ---------------------------------------------------------------------------
-- API (engage_app)
-- ---------------------------------------------------------------------------

create or replace function public.engage_can_read_stats(p_org uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select public.engage_has_org_permission(p_org, 'analytics.read')
      or public.engage_has_org_permission(p_org, 'analytics.aggregate.read')
$$;

-- The live analytics channel for the current organization (analytics.read only).
create or replace function public.engage_analytics_channel(p_org uuid) returns text
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_key text;
begin
  if not public.engage_is_current_org(p_org)
     or not public.engage_has_org_permission(p_org, 'analytics.read') then
    return null;
  end if;
  insert into public.analytics_channels (organization_id) values (p_org) on conflict do nothing;
  select a.channel_key into v_key from public.analytics_channels a where a.organization_id = p_org;
  return 'analytics:' || p_org || ':' || v_key;
end
$$;

-- Platform admins: dead letters and replay.
create or replace function public.engage_list_failed_jobs(p_include_replayed boolean, p_limit integer)
returns setof public.failed_jobs
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if not public.engage_is_platform_admin() then
    raise exception 'FORBIDDEN: Platform admins only.' using errcode = 'P0001';
  end if;
  return query
    select * from public.failed_jobs f
    where p_include_replayed or f.replayed_at is null
    order by f.failed_at desc, f.id desc
    limit least(greatest(coalesce(p_limit, 50), 1), 500);
end
$$;

-- Puts the event back in the outbox. Consumers that already applied it skip it.
create or replace function public.engage_replay_failed_job(p_id bigint) returns public.failed_jobs
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job public.failed_jobs%rowtype;
begin
  if not public.engage_is_platform_admin() then
    raise exception 'FORBIDDEN: Platform admins only.' using errcode = 'P0001';
  end if;
  select * into v_job from public.failed_jobs f where f.id = p_id for update;
  if not found then
    raise exception 'FAILED_JOB_NOT_FOUND: Failed job not found.' using errcode = 'P0001';
  end if;
  if v_job.replayed_at is not null then
    raise exception 'ALREADY_REPLAYED: This job was already replayed.' using errcode = 'P0001';
  end if;
  update public.outbox o
  set status = 'pending', attempts = 0, available_at = now(), last_error = null, published_at = null
  where (v_job.outbox_id is not null and o.id = v_job.outbox_id)
     or (v_job.outbox_id is null and o.event_id = v_job.event_id);
  if not found then
    raise exception 'EVENT_GONE: The event behind this job no longer exists.' using errcode = 'P0001';
  end if;
  update public.failed_jobs f
  set replayed_at = now(), replayed_by = public.engage_current_user_id()
  where f.id = p_id
  returning * into v_job;
  return v_job;
end
$$;

-- ---------------------------------------------------------------------------
-- Realtime channel pattern (InsForge only)
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regclass('realtime.channels') is not null then
    insert into realtime.channels (pattern, description, enabled)
    select 'analytics:%', 'Engage OS live analytics (aggregates only)', true
    where not exists (select 1 from realtime.channels where pattern = 'analytics:%');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Privileges and row-level security
-- ---------------------------------------------------------------------------

revoke all on
  public.processed_events, public.failed_jobs, public.campaign_daily_stats,
  public.org_daily_stats, public.analytics_channels
from public, anon, authenticated;
revoke all on sequence public.failed_jobs_id_seq from public, anon, authenticated;

grant select on public.campaign_daily_stats, public.org_daily_stats to engage_app;

alter table public.processed_events     enable row level security;
alter table public.failed_jobs          enable row level security;
alter table public.campaign_daily_stats enable row level security;
alter table public.org_daily_stats      enable row level security;
alter table public.analytics_channels   enable row level security;

-- Aggregates only (no customer rows), so sponsors' analytics.aggregate.read may read them too.
create policy campaign_daily_stats_select on public.campaign_daily_stats for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_can_read_stats(organization_id));
create policy org_daily_stats_select on public.org_daily_stats for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_can_read_stats(organization_id));

revoke execute on function
  public.engage_campaign_timezone(uuid), public.engage_org_timezone(uuid),
  public.engage_refresh_campaign_day(uuid, date), public.engage_refresh_org_day(uuid, date),
  public.engage_publish_stats(uuid, uuid, date),
  public.engage_outbox_claim(integer, integer), public.engage_outbox_mark_published(bigint[]),
  public.engage_outbox_mark_retry(bigint, text, integer),
  public.engage_record_failed_job(text, uuid, bigint, text, integer),
  public.engage_consume_analytics(uuid), public.engage_refresh_recent_stats(),
  public.engage_rebuild_stats(uuid, date, date),
  public.engage_can_read_stats(uuid), public.engage_analytics_channel(uuid),
  public.engage_list_failed_jobs(boolean, integer), public.engage_replay_failed_job(bigint)
from public, anon, authenticated;

grant execute on function
  public.engage_outbox_claim(integer, integer), public.engage_outbox_mark_published(bigint[]),
  public.engage_outbox_mark_retry(bigint, text, integer),
  public.engage_record_failed_job(text, uuid, bigint, text, integer),
  public.engage_consume_analytics(uuid), public.engage_refresh_recent_stats(),
  public.engage_rebuild_stats(uuid, date, date)
to engage_worker;

grant execute on function
  public.engage_can_read_stats(uuid), public.engage_analytics_channel(uuid),
  public.engage_campaign_timezone(uuid), public.engage_org_timezone(uuid),
  public.engage_list_failed_jobs(boolean, integer), public.engage_replay_failed_job(bigint)
to engage_app;
