-- A/B experiments: two variants of a campaign, an offer or a campaign-page message, one
-- conversion metric and a fixed plan.
--
-- Organisers (campaigns.read to see, campaigns.manage to change) edit drafts, start them and may
-- stop them early with a reason. A started experiment keeps its plan. It's completed once its
-- end date passes (shown by the API; the stored status stays 'running').
--
-- People are assigned when the player app asks which variant to show
-- (engage_experiment_exposures): once, sticky, by a hash of the experiment and customer, split
-- by the experiment's percentage, and only if they're in its audience. The first assignment is
-- the exposure. Results count, for exposed people, real conversions after their exposure and
-- before the experiment ended: joins, verified visits, reward claims or redemptions.
--
-- Audience segments match the customers list: new = first seen in the last 7 days; active /
-- lapsed = activity (points, visits, claims) within / not within the last 21 days.
--
-- Adds tables and functions only.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- { name, refId, headline, body }
create or replace function public.engage_experiment_variant_valid(p_v jsonb) returns boolean
language sql immutable set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_typeof(p_v) = 'object'
    and coalesce(char_length(p_v ->> 'name'), 0) between 1 and 60
    and (p_v -> 'refId' is null or jsonb_typeof(p_v -> 'refId') in ('null', 'string'))
    and coalesce(char_length(p_v ->> 'headline'), 0) <= 80
    and coalesce(char_length(p_v ->> 'body'), 0) <= 280
$$;

create table public.experiments (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organizations (id) on delete cascade,
  name                 text not null,
  kind                 text not null,
  objective            text not null,
  campaign_id          uuid,
  segment              text not null default 'all',
  location_id          uuid,
  variant_a            jsonb not null,
  variant_b            jsonb not null,
  split_a              integer not null default 50,
  metric               text not null,
  baseline_rate        numeric(5, 2) not null,
  min_detectable       numeric(5, 2) not null,
  duration_days        integer not null,
  planned_per_variant  integer not null,
  status               text not null default 'draft',
  started_at           timestamptz,
  ends_at              timestamptz,
  stopped_at           timestamptz,
  stop_reason          text,
  created_by           uuid references auth.users (id) on delete set null,
  updated_by           uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint experiments_org_id_key unique (organization_id, id),
  constraint experiments_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id),
  constraint experiments_location_fk foreign key (organization_id, location_id)
    references public.locations (organization_id, id),
  constraint experiments_name_length check (char_length(name) between 1 and 80),
  constraint experiments_kind_check check (kind in ('campaign', 'offer', 'message')),
  constraint experiments_objective_length check (char_length(objective) between 10 and 400),
  constraint experiments_segment_check check (segment in ('all', 'new', 'active', 'lapsed')),
  constraint experiments_variants_valid check (
    public.engage_experiment_variant_valid(variant_a)
    and public.engage_experiment_variant_valid(variant_b)
  ),
  constraint experiments_campaign_needed check (kind = 'campaign' or campaign_id is not null),
  constraint experiments_split check (split_a between 10 and 90),
  constraint experiments_metric_check check (metric in (
    'join_rate', 'verified_visit_rate', 'claim_rate', 'redemption_rate'
  )),
  constraint experiments_baseline check (baseline_rate between 0.5 and 95),
  constraint experiments_mde check (min_detectable between 0.5 and 50),
  constraint experiments_duration check (duration_days between 7 and 90),
  constraint experiments_planned check (planned_per_variant >= 1),
  constraint experiments_status_check check (status in ('draft', 'running', 'stopped')),
  constraint experiments_started_shape check (
    (status = 'draft') = (started_at is null)
    and (started_at is null) = (ends_at is null)
    and (status = 'stopped') = (stopped_at is not null)
    and (stop_reason is null or char_length(stop_reason) between 3 and 200)
  )
);
create unique index experiments_name_key on public.experiments (organization_id, lower(name));
create index experiments_org_idx on public.experiments (organization_id, created_at desc);
create trigger experiments_touch before update on public.experiments
for each row execute function public.engage_touch_updated_at();

create table public.experiment_assignments (
  experiment_id    uuid not null,
  organization_id  uuid not null,
  customer_id      uuid not null,
  variant          text not null,
  exposed_at       timestamptz not null default now(),
  primary key (experiment_id, customer_id),
  constraint experiment_assignments_experiment_fk foreign key (organization_id, experiment_id)
    references public.experiments (organization_id, id) on delete cascade,
  constraint experiment_assignments_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint experiment_assignments_variant check (variant in ('a', 'b'))
);
create index experiment_assignments_exposed
  on public.experiment_assignments (experiment_id, exposed_at);

-- ---------------------------------------------------------------------------
-- Lifecycle guard: draft → running → stopped. The plan is fixed once started.
-- ---------------------------------------------------------------------------

create or replace function public.engage_experiment_guard() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.organization_id <> old.organization_id then
    raise exception 'Experiments can''t move between organisations' using errcode = '42501';
  end if;
  if new.status <> old.status and not (
       (old.status = 'draft' and new.status = 'running')
    or (old.status = 'running' and new.status = 'stopped')
  ) then
    raise exception 'EXPERIMENT_STATUS: An experiment can''t go from % to %.', old.status, new.status
      using errcode = 'P0001';
  end if;
  if old.status = 'running' and new.status = 'stopped' and old.ends_at <= now() then
    raise exception 'EXPERIMENT_STATUS: It has already completed.' using errcode = 'P0001';
  end if;
  if old.status <> 'draft' and (
       new.name, new.kind, new.objective, new.campaign_id, new.segment, new.location_id,
       new.variant_a, new.variant_b, new.split_a, new.metric, new.baseline_rate,
       new.min_detectable, new.duration_days, new.planned_per_variant, new.started_at, new.ends_at
     ) is distinct from (
       old.name, old.kind, old.objective, old.campaign_id, old.segment, old.location_id,
       old.variant_a, old.variant_b, old.split_a, old.metric, old.baseline_rate,
       old.min_detectable, old.duration_days, old.planned_per_variant, old.started_at, old.ends_at
     ) then
    raise exception 'EXPERIMENT_LOCKED: A started experiment keeps its plan so results stay valid.'
      using errcode = 'P0001';
  end if;
  return new;
end
$$;
create trigger experiments_guard before update on public.experiments
for each row execute function public.engage_experiment_guard();

-- ---------------------------------------------------------------------------
-- Assignment (player; the caller is the signed-in customer)
-- ---------------------------------------------------------------------------

-- Whether a customer is in an experiment's audience right now.
create or replace function public.engage_experiment_in_audience(
  p_e public.experiments, p_customer uuid
) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  with c as (
    select cu.created_at,
      greatest(
        cu.created_at,
        (select max(pl.created_at) from public.point_ledger pl
         where pl.organization_id = cu.organization_id and pl.customer_id = cu.id),
        (select max(v.verified_at) from public.visits v
         where v.organization_id = cu.organization_id and v.customer_id = cu.id),
        (select max(rc.claimed_at) from public.reward_claims rc
         where rc.organization_id = cu.organization_id and rc.customer_id = cu.id)
      ) as last_active
    from public.customers cu
    where cu.organization_id = p_e.organization_id and cu.id = p_customer and cu.status = 'active'
  )
  select coalesce((
    select case p_e.segment
        when 'all' then true
        when 'new' then c.created_at > now() - interval '7 days'
        when 'active' then c.created_at <= now() - interval '7 days'
                           and c.last_active >= now() - interval '21 days'
        else c.created_at <= now() - interval '7 days'
             and c.last_active < now() - interval '21 days'
      end
      and (p_e.location_id is null or exists (
        select 1 from public.visits v
        where v.organization_id = p_e.organization_id and v.customer_id = p_customer
          and v.location_id = p_e.location_id))
    from c), false)
$$;

-- The caller's variants for running experiments shown in a campaign (message and offer
-- experiments), or, with no campaign, for campaign experiments. Assigns on first call.
create or replace function public.engage_experiment_exposures(p_org uuid, p_campaign uuid)
returns table (experiment_id uuid, variant text, name text, ref_id text, headline text, body text)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer uuid := public.engage_challenge_customer(p_org);
  v_e        public.experiments%rowtype;
  v_variant  text;
  v_v        jsonb;
begin
  for v_e in
    select * from public.experiments e
    where e.organization_id = p_org and e.status = 'running' and e.ends_at > now()
      and ((p_campaign is null and e.kind = 'campaign')
           or (p_campaign is not null and e.kind <> 'campaign' and e.campaign_id = p_campaign))
    order by e.started_at
  loop
    select a.variant into v_variant from public.experiment_assignments a
    where a.experiment_id = v_e.id and a.customer_id = v_customer;
    if v_variant is null then
      continue when not public.engage_experiment_in_audience(v_e, v_customer);
      v_variant := case when abs(hashtext(v_e.id::text || ':' || v_customer::text)) % 100 < v_e.split_a
                        then 'a' else 'b' end;
      insert into public.experiment_assignments (experiment_id, organization_id, customer_id, variant)
      values (v_e.id, p_org, v_customer, v_variant)
      on conflict on constraint experiment_assignments_pkey do nothing;
      select a.variant into v_variant from public.experiment_assignments a
      where a.experiment_id = v_e.id and a.customer_id = v_customer;
    end if;
    v_v := case when v_variant = 'a' then v_e.variant_a else v_e.variant_b end;
    experiment_id := v_e.id;
    variant := v_variant;
    name := v_v ->> 'name';
    ref_id := v_v ->> 'refId';
    headline := case when v_e.kind = 'message' then v_v ->> 'headline' end;
    body := case when v_e.kind = 'message' then v_v ->> 'body' end;
    return next;
    v_variant := null;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Results (staff with campaigns.read; current organisation)
-- ---------------------------------------------------------------------------

-- Per variant: exposed people and those who converted after exposure, before the end.
create or replace function public.engage_experiment_conversions(p_experiment uuid)
returns table (customer_id uuid, variant text, exposed_at timestamptz, converted_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  with e as (
    select x.*, coalesce(least(x.stopped_at, x.ends_at), x.ends_at) as until
    from public.experiments x where x.id = p_experiment
  ),
  a as (
    select s.customer_id, s.variant, s.exposed_at,
      case when e.kind = 'campaign'
           then (case when s.variant = 'a' then e.variant_a else e.variant_b end ->> 'refId')::uuid
           else e.campaign_id end as campaign_id,
      case when e.kind = 'offer'
           then (case when s.variant = 'a' then e.variant_a else e.variant_b end ->> 'refId')::uuid
      end as reward_id,
      e.metric, e.until, e.organization_id
    from public.experiment_assignments s cross join e
    where s.experiment_id = p_experiment
  )
  select a.customer_id, a.variant, a.exposed_at,
    case a.metric
      when 'join_rate' then (
        select min(p.joined_at) from public.participations p
        where p.organization_id = a.organization_id and p.campaign_id = a.campaign_id
          and p.customer_id = a.customer_id
          and p.joined_at >= a.exposed_at and p.joined_at < a.until)
      when 'verified_visit_rate' then (
        select min(v.verified_at) from public.visits v
        where v.organization_id = a.organization_id and v.campaign_id = a.campaign_id
          and v.customer_id = a.customer_id
          and v.verified_at >= a.exposed_at and v.verified_at < a.until)
      when 'claim_rate' then (
        select min(rc.claimed_at) from public.reward_claims rc
        where rc.organization_id = a.organization_id and rc.customer_id = a.customer_id
          and (a.reward_id is null or rc.reward_id = a.reward_id)
          and rc.status <> 'cancelled'
          and rc.claimed_at >= a.exposed_at and rc.claimed_at < a.until)
      else (
        select min(rc.redeemed_at) from public.reward_claims rc
        where rc.organization_id = a.organization_id and rc.customer_id = a.customer_id
          and (a.reward_id is null or rc.reward_id = a.reward_id)
          and rc.redeemed_at >= a.exposed_at and rc.redeemed_at < a.until)
    end
  from a
$$;

-- { a: {exposed, converted}, b: {...}, daily: [{date, a, b}] } with cumulative daily rates (%),
-- or null for drafts and experiments the caller can't see.
create or replace function public.engage_experiment_results(p_experiment uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_e    public.experiments%rowtype;
  v_tz   text;
  v_last date;
begin
  select * into v_e from public.experiments x where x.id = p_experiment;
  if not found or not public.engage_is_current_org(v_e.organization_id)
     or not public.engage_has_org_permission(v_e.organization_id, 'campaigns.read')
     or v_e.status = 'draft' then
    return null;
  end if;
  v_tz := public.engage_org_timezone(v_e.organization_id);
  v_last := (least(now(), coalesce(v_e.stopped_at, v_e.ends_at), v_e.ends_at) at time zone v_tz)::date;
  return (
    with conv as (select * from public.engage_experiment_conversions(p_experiment)),
    days as (
      select d::date as day
      from generate_series((v_e.started_at at time zone v_tz)::date, v_last, interval '1 day') d
    ),
    daily as (
      select days.day,
        (select count(*) from conv where conv.variant = 'a'
           and (conv.exposed_at at time zone v_tz)::date <= days.day) as ea,
        (select count(*) from conv where conv.variant = 'a'
           and (conv.converted_at at time zone v_tz)::date <= days.day) as ca,
        (select count(*) from conv where conv.variant = 'b'
           and (conv.exposed_at at time zone v_tz)::date <= days.day) as eb,
        (select count(*) from conv where conv.variant = 'b'
           and (conv.converted_at at time zone v_tz)::date <= days.day) as cb
      from days
    )
    select jsonb_build_object(
      'a', jsonb_build_object(
        'exposed', (select count(*) from conv where conv.variant = 'a'),
        'converted', (select count(*) from conv where conv.variant = 'a' and converted_at is not null)),
      'b', jsonb_build_object(
        'exposed', (select count(*) from conv where conv.variant = 'b'),
        'converted', (select count(*) from conv where conv.variant = 'b' and converted_at is not null)),
      'daily', coalesce((select jsonb_agg(jsonb_build_object(
          'date', to_char(daily.day, 'YYYY-MM-DD'),
          'a', case when ea > 0 then round(100.0 * ca / ea, 2) end,
          'b', case when eb > 0 then round(100.0 * cb / eb, 2) end) order by daily.day)
        from daily), '[]'::jsonb)
    )
  );
end
$$;

-- ---------------------------------------------------------------------------
-- Grants and row-level security
-- ---------------------------------------------------------------------------

revoke all on public.experiments, public.experiment_assignments from public, anon, authenticated;

grant select, insert on public.experiments to engage_app;
grant update (name, kind, objective, campaign_id, segment, location_id, variant_a, variant_b,
              split_a, metric, baseline_rate, min_detectable, duration_days, planned_per_variant,
              status, started_at, ends_at, stopped_at, stop_reason, updated_by)
  on public.experiments to engage_app;
grant select on public.experiment_assignments to engage_app;

alter table public.experiments enable row level security;
alter table public.experiment_assignments enable row level security;

create policy experiments_select on public.experiments for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy experiments_insert on public.experiments for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and status = 'draft');
create policy experiments_update on public.experiments for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));
create policy experiment_assignments_select on public.experiment_assignments for select
  to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));

revoke execute on function
  public.engage_experiment_variant_valid(jsonb),
  public.engage_experiment_guard(),
  public.engage_experiment_in_audience(public.experiments, uuid),
  public.engage_experiment_exposures(uuid, uuid),
  public.engage_experiment_conversions(uuid),
  public.engage_experiment_results(uuid)
from public, anon, authenticated;

grant execute on function
  public.engage_experiment_variant_valid(jsonb),
  public.engage_experiment_exposures(uuid, uuid),
  public.engage_experiment_results(uuid)
to engage_app;
