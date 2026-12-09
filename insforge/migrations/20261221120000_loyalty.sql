-- Loyalty programme: one per organisation, with three tiers, earning rules and point expiry.
--
-- Tiers are never stored per customer: they are worked out from the immutable points ledger
-- (points earned ever, or in the last 12 months), so changing a threshold moves customers at
-- once and nothing in the ledger is rewritten. Earning rules and tier bonuses post their own
-- ledger entries from database triggers, in the same transaction as the visit or join that
-- earned them. Expiry is a ledger entry written by the worker's nightly job.
--
-- Adds a table, functions, triggers and two ledger reasons; nothing is dropped or rewritten.

-- ---------------------------------------------------------------------------
-- Two new ledger reasons: points from a loyalty earning rule, and a tier's bonus
-- ---------------------------------------------------------------------------

alter table public.point_ledger drop constraint point_ledger_reason_check;
alter table public.point_ledger add constraint point_ledger_reason_check check (reason in (
  'checkpoint_verified', 'campaign_rule', 'reward_claim', 'claim_refund', 'points_reward',
  'adjustment', 'expiry', 'loyalty_rule', 'tier_bonus'
));

-- ---------------------------------------------------------------------------
-- The programme
-- ---------------------------------------------------------------------------

create table public.loyalty_programs (
  organization_id  uuid primary key references public.organizations (id) on delete cascade,
  name             text not null,
  qualify_by       text not null default 'lifetime',
  expiry_enabled   boolean not null default false,
  expiry_months    integer not null default 12,
  -- [{ id: bronze|silver|gold, name, threshold, multiplier, benefits: text[] }], in that order.
  tiers            jsonb not null,
  -- [{ event, enabled, points, dailyCap }]
  rules            jsonb not null default '[]'::jsonb,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  updated_by       uuid references auth.users (id) on delete set null,
  constraint loyalty_programs_name_length check (char_length(name) between 2 and 60),
  constraint loyalty_programs_qualify_by_check check (qualify_by in ('lifetime', 'rolling_12m')),
  constraint loyalty_programs_expiry_months_range check (expiry_months between 3 and 60),
  constraint loyalty_programs_tiers_shape check (
    jsonb_typeof(tiers) = 'array' and jsonb_array_length(tiers) = 3
    and tiers -> 0 ->> 'id' = 'bronze' and tiers -> 1 ->> 'id' = 'silver'
    and tiers -> 2 ->> 'id' = 'gold'
    and (tiers -> 0 ->> 'threshold')::integer = 0
    and (tiers -> 1 ->> 'threshold')::integer > (tiers -> 0 ->> 'threshold')::integer
    and (tiers -> 2 ->> 'threshold')::integer > (tiers -> 1 ->> 'threshold')::integer
    and (tiers -> 0 ->> 'multiplier')::numeric between 1 and 5
    and (tiers -> 1 ->> 'multiplier')::numeric between (tiers -> 0 ->> 'multiplier')::numeric and 5
    and (tiers -> 2 ->> 'multiplier')::numeric between (tiers -> 1 ->> 'multiplier')::numeric and 5
  ),
  constraint loyalty_programs_rules_shape check (
    jsonb_typeof(rules) = 'array' and jsonb_array_length(rules) <= 10
  )
);

create trigger loyalty_programs_touch before update on public.loyalty_programs
  for each row execute function public.engage_touch_updated_at();

revoke all on public.loyalty_programs from public, anon, authenticated;
grant select, insert, update on public.loyalty_programs to engage_app;
alter table public.loyalty_programs enable row level security;

create policy loyalty_programs_select on public.loyalty_programs for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_can_read_rewards(organization_id));
create policy loyalty_programs_insert on public.loyalty_programs for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'));
create policy loyalty_programs_update on public.loyalty_programs for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'));

-- ---------------------------------------------------------------------------
-- Tiers, from the ledger
-- ---------------------------------------------------------------------------

-- Points that count towards a tier: everything earned, plus staff adjustments either way.
-- Spending, refunds of spending and expiry don't move a customer's tier.
create or replace function public.engage_loyalty_qualifying_points(
  p_org uuid, p_customer uuid, p_qualify_by text
) returns integer
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select greatest(coalesce(sum(l.delta), 0), 0)::integer
  from public.point_ledger l
  where l.organization_id = p_org and l.customer_id = p_customer
    and l.reason in ('checkpoint_verified', 'campaign_rule', 'points_reward', 'loyalty_rule',
                     'tier_bonus', 'adjustment')
    and (p_qualify_by = 'lifetime' or l.created_at > now() - interval '12 months')
$$;

-- The customer's tier, or null without a programme. Private: triggers and the guarded
-- engage_loyalty_tier below call it.
create or replace function public.engage_loyalty_tier_internal(p_org uuid, p_customer uuid)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_program public.loyalty_programs;
  v_points  integer;
  v_tier    jsonb;
  v_next    jsonb;
begin
  select * into v_program from public.loyalty_programs p where p.organization_id = p_org;
  if not found then
    return null;
  end if;
  v_points := public.engage_loyalty_qualifying_points(p_org, p_customer, v_program.qualify_by);
  select t into v_tier from jsonb_array_elements(v_program.tiers) with ordinality as x(t, n)
  where (t ->> 'threshold')::integer <= v_points
  order by n desc limit 1;
  select t into v_next from jsonb_array_elements(v_program.tiers) with ordinality as x(t, n)
  where (t ->> 'threshold')::integer > v_points
  order by n limit 1;
  return jsonb_build_object(
    'id', v_tier ->> 'id',
    'name', v_tier ->> 'name',
    'multiplier', (v_tier ->> 'multiplier')::numeric,
    'points', v_points,
    'next', case when v_next is null then null else jsonb_build_object(
      'name', v_next ->> 'name',
      'pointsNeeded', (v_next ->> 'threshold')::integer - v_points) end
  );
end
$$;

-- For staff screens (customers, counter): any member of the current organisation.
create or replace function public.engage_loyalty_tier(p_org uuid, p_customer uuid)
returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select case
    when public.engage_is_current_org(p_org)
      and (public.engage_is_org_member(p_org)
        or public.engage_is_business_member_of_org(p_org))
    then public.engage_loyalty_tier_internal(p_org, p_customer)
  end
$$;

-- Members per tier for the programme page.
create or replace function public.engage_loyalty_tier_counts(p_org uuid)
returns table (tier_id text, members integer)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select t.tier ->> 'id', count(*)::integer
  from public.point_wallets w
  cross join lateral (
    select public.engage_loyalty_tier_internal(w.organization_id, w.customer_id) as tier
  ) t
  where w.organization_id = p_org
    and public.engage_is_current_org(p_org)
    and public.engage_can_read_rewards(p_org)
    and t.tier is not null
  group by 1
$$;

-- ---------------------------------------------------------------------------
-- Earning
-- ---------------------------------------------------------------------------

-- Posts a rule's points (within its daily cap) and the tier bonus on top of `p_base` + those
-- points. `p_kind` keys the postings, so each source pays out once.
create or replace function public.engage_loyalty_earn(
  p_org uuid, p_customer uuid, p_event text, p_kind text, p_source_id uuid, p_campaign uuid,
  p_base integer
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_program public.loyalty_programs;
  v_rule    jsonb;
  v_tier    jsonb;
  v_points  integer := 0;
  v_cap     integer;
  v_today   integer;
  v_tz      text;
  v_bonus   integer;
  v_label   constant text := case p_event
    when 'verified_visit' then 'verified visit'
    when 'campaign_joined' then 'joined a campaign'
    else replace(p_event, '_', ' ') end;
begin
  select * into v_program from public.loyalty_programs p where p.organization_id = p_org;
  if not found then
    return;
  end if;
  -- The tier before this activity's points are added.
  v_tier := public.engage_loyalty_tier_internal(p_org, p_customer);

  select r into v_rule from jsonb_array_elements(v_program.rules) r
  where r ->> 'event' = p_event and (r ->> 'enabled')::boolean
  limit 1;
  if v_rule is not null then
    v_points := greatest((v_rule ->> 'points')::integer, 0);
    v_cap := (v_rule ->> 'dailyCap')::integer;
    if v_cap is not null and v_points > 0 then
      select o.timezone into v_tz from public.organizations o where o.id = p_org;
      select coalesce(sum(l.delta), 0) into v_today from public.point_ledger l
      where l.organization_id = p_org and l.customer_id = p_customer
        and l.reason = 'loyalty_rule'
        and l.idempotency_key like 'loyalty:' || p_kind || ':%'
        and l.created_at >= (date_trunc('day', now() at time zone coalesce(v_tz, 'UTC'))
                             at time zone coalesce(v_tz, 'UTC'));
      v_points := least(v_points, greatest(v_cap - v_today, 0));
    end if;
    if v_points > 0 then
      perform public.engage_post_points(
        p_org, p_customer, v_points, 'loyalty_rule', 'Loyalty: ' || v_label, p_source_id,
        p_campaign, 'loyalty:' || p_kind || ':' || p_source_id
      );
    end if;
  end if;

  v_bonus := floor((greatest(p_base, 0) + v_points)
                   * (coalesce((v_tier ->> 'multiplier')::numeric, 1) - 1))::integer;
  if v_bonus > 0 then
    perform public.engage_post_points(
      p_org, p_customer, v_bonus, 'tier_bonus', (v_tier ->> 'name') || ' tier bonus',
      p_source_id, p_campaign, 'tier:' || p_kind || ':' || p_source_id
    );
  end if;
end
$$;

-- Triggers run in name order, so this fires after visits_award_points: the visit's checkpoint
-- points count towards the tier used for the bonus, this rule's points don't.
create or replace function public.engage_loyalty_on_visit() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  perform public.engage_loyalty_earn(
    new.organization_id, new.customer_id, 'verified_visit', 'visit', new.id, new.campaign_id,
    new.points
  );
  return new;
end
$$;

create trigger visits_loyalty_points after insert on public.visits
  for each row execute function public.engage_loyalty_on_visit();

create or replace function public.engage_loyalty_on_join() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  perform public.engage_loyalty_earn(
    new.organization_id, new.customer_id, 'campaign_joined', 'join', new.id, new.campaign_id, 0
  );
  return new;
end
$$;

create trigger participations_loyalty_points after insert on public.participations
  for each row execute function public.engage_loyalty_on_join();

-- ---------------------------------------------------------------------------
-- Expiry (the worker runs this nightly)
-- ---------------------------------------------------------------------------

-- Expires the whole balance of customers with no ledger activity (other than expiry) for the
-- programme's period. Returns how many wallets it emptied. Safe to run repeatedly.
create or replace function public.engage_expire_points() returns integer
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row   record;
  v_count integer := 0;
begin
  for v_row in
    select w.organization_id, w.customer_id, w.balance, a.last_at, p.expiry_months
    from public.loyalty_programs p
    join public.point_wallets w on w.organization_id = p.organization_id and w.balance > 0
    cross join lateral (
      select max(l.created_at) as last_at from public.point_ledger l
      where l.organization_id = w.organization_id and l.customer_id = w.customer_id
        and l.reason <> 'expiry'
    ) a
    where p.expiry_enabled
      and a.last_at < now() - make_interval(months => p.expiry_months)
  loop
    perform public.engage_post_points(
      v_row.organization_id, v_row.customer_id, -v_row.balance, 'expiry',
      'Points expired after ' || v_row.expiry_months || ' months without activity', null, null,
      'expiry:' || v_row.customer_id || ':' || extract(epoch from v_row.last_at)::bigint
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on function
  public.engage_loyalty_qualifying_points(uuid, uuid, text),
  public.engage_loyalty_tier_internal(uuid, uuid),
  public.engage_loyalty_tier(uuid, uuid),
  public.engage_loyalty_tier_counts(uuid),
  public.engage_loyalty_earn(uuid, uuid, text, text, uuid, uuid, integer),
  public.engage_loyalty_on_visit(),
  public.engage_loyalty_on_join(),
  public.engage_expire_points()
from public, anon, authenticated;

grant execute on function
  public.engage_loyalty_tier(uuid, uuid),
  public.engage_loyalty_tier_counts(uuid)
to engage_app;

grant execute on function public.engage_expire_points() to engage_worker;
