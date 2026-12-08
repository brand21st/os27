-- Engage OS M5: points wallet and ledger, rewards with inventory, claims and redemption.
--
-- Additive only.
--
-- Points: one wallet per customer and organization. The balance changes only through
-- engage_post_points, which locks the wallet, refuses to go below zero and appends an
-- immutable ledger row in the same statement sequence. Every posting has an idempotency key,
-- so the same visit or claim can never pay out twice.
--
-- Rewards: claiming locks the reward row, so inventory can't be oversold and per-customer
-- limits hold under concurrency. Points are spent in the same transaction. A claim is redeemed
-- once, by staff scanning the customer's rotating token or typing their 6-character code.
--
-- Rule engine (MVP): reward eligibility is a closed set of conditions evaluated by
-- engage_evaluate_eligibility: points_balance, verified_visits, unique_businesses and
-- campaign_joined. The action is "may claim"; verified visits also award their checkpoint's
-- points. No configuration ever runs code.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'engage_app') then
    raise exception 'Role engage_app is missing. Run pnpm db:provision before this migration.';
  end if;
end
$$;

insert into public.role_permissions (role, permission) values
  ('org_owner', 'rewards.read'), ('org_admin', 'rewards.read'), ('festival_admin', 'rewards.read')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Points
-- ---------------------------------------------------------------------------

create table public.point_wallets (
  organization_id  uuid not null,
  customer_id      uuid not null,
  balance          integer not null default 0,
  lifetime_earned  integer not null default 0,
  updated_at       timestamptz not null default now(),
  primary key (organization_id, customer_id),
  constraint point_wallets_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint point_wallets_balance_non_negative check (balance >= 0),
  constraint point_wallets_lifetime_non_negative check (lifetime_earned >= 0)
);

create table public.point_ledger (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null,
  customer_id      uuid not null,
  delta            integer not null,
  balance_after    integer not null,
  reason           text not null,
  source           text not null,
  source_id        uuid,
  campaign_id      uuid,
  idempotency_key  text not null,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  constraint point_ledger_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint point_ledger_delta_non_zero check (delta <> 0),
  constraint point_ledger_balance_non_negative check (balance_after >= 0),
  constraint point_ledger_reason_check check (reason in (
    'checkpoint_verified', 'campaign_rule', 'reward_claim', 'claim_refund', 'points_reward',
    'adjustment', 'expiry'
  )),
  constraint point_ledger_source_length check (char_length(source) between 1 and 200),
  constraint point_ledger_idempotency_key unique (organization_id, idempotency_key)
);

create index point_ledger_org_time_idx on public.point_ledger (organization_id, created_at desc);
create index point_ledger_customer_idx on public.point_ledger (organization_id, customer_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Rewards
-- ---------------------------------------------------------------------------

create table public.rewards (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations (id) on delete cascade,
  name                text not null,
  description         text not null default '',
  type                text not null,
  status              text not null default 'draft',
  points_cost         integer not null default 0,
  discount_kind       text,
  discount_value      numeric(12, 2),
  min_spend           numeric(12, 2),
  points_amount       integer,
  sponsor_name        text,
  fulfilment          text not null default 'pickup',
  per_customer_limit  integer not null default 1,
  claim_valid_days    integer not null default 30,
  valid_from          date,
  valid_until         date,
  eligibility         jsonb not null default '{"match": "all", "rules": []}'::jsonb,
  -- null = unlimited. inventory_used counts claims that hold stock (claimed or redeemed) and is
  -- maintained only by the claim functions; the API role can't update it.
  inventory_total     integer,
  inventory_used      integer not null default 0,
  created_by          uuid references auth.users (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint rewards_name_length check (char_length(name) between 2 and 80),
  constraint rewards_description_length check (char_length(description) <= 300),
  constraint rewards_type_check check (type in (
    'physical_gift', 'discount_coupon', 'digital', 'points', 'sponsor', 'loyalty_benefit'
  )),
  constraint rewards_status_check check (status in ('draft', 'active', 'paused', 'archived')),
  constraint rewards_points_cost_range check (points_cost between 0 and 1000000),
  constraint rewards_discount check (
    (type = 'discount_coupon' and discount_kind in ('percent', 'amount') and discount_value > 0
      and (discount_kind = 'amount' or discount_value <= 100) and (min_spend is null or min_spend >= 0))
    or (type <> 'discount_coupon' and discount_kind is null and discount_value is null and min_spend is null)
  ),
  constraint rewards_points_amount check (
    (type = 'points' and points_amount between 1 and 1000000 and fulfilment = 'automatic')
    or (type <> 'points' and points_amount is null)
  ),
  constraint rewards_sponsor check (
    (type = 'sponsor' and char_length(sponsor_name) between 1 and 80)
    or (type <> 'sponsor' and sponsor_name is null)
  ),
  constraint rewards_fulfilment_check check (fulfilment in ('pickup', 'digital', 'automatic')),
  constraint rewards_per_customer_limit check (per_customer_limit between 1 and 1000),
  constraint rewards_claim_valid_days check (claim_valid_days between 1 and 3650),
  constraint rewards_valid_window check (valid_until >= valid_from),
  constraint rewards_eligibility_shape check (
    jsonb_typeof(eligibility) = 'object'
    and eligibility ->> 'match' in ('all', 'any')
    and jsonb_typeof(eligibility -> 'rules') = 'array'
    and jsonb_array_length(eligibility -> 'rules') <= 8
  ),
  constraint rewards_inventory check (
    inventory_used >= 0 and (inventory_total is null or inventory_used <= inventory_total)
  ),
  constraint rewards_org_id_key unique (organization_id, id)
);

create index rewards_org_updated_idx on public.rewards (organization_id, updated_at desc);

-- Pickup locations. No rows = redeemable at any location in the organization.
create table public.reward_locations (
  organization_id  uuid not null,
  reward_id        uuid not null,
  location_id      uuid not null,
  primary key (reward_id, location_id),
  constraint reward_locations_reward_fk foreign key (organization_id, reward_id)
    references public.rewards (organization_id, id) on delete cascade,
  constraint reward_locations_location_fk foreign key (organization_id, location_id)
    references public.locations (organization_id, id) on delete cascade
);

create table public.reward_claims (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null,
  reward_id             uuid not null,
  customer_id           uuid not null,
  status                text not null default 'claimed',
  points_spent          integer not null default 0,
  -- SHA-256 of the customer's current redemption token; the customer can rotate it while open.
  -- Kept after use so a rescanned code reports "already redeemed".
  token_hash            text,
  staff_code            text not null,
  claimed_at            timestamptz not null default now(),
  expires_at            timestamptz not null,
  redeemed_at           timestamptz,
  redeemed_location_id  uuid,
  redeemed_by           uuid references auth.users (id) on delete set null,
  method                text,
  cancelled_reason      text,
  cancelled_by          uuid references auth.users (id) on delete set null,
  constraint reward_claims_reward_fk foreign key (organization_id, reward_id)
    references public.rewards (organization_id, id) on delete cascade,
  constraint reward_claims_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint reward_claims_location_fk foreign key (organization_id, redeemed_location_id)
    references public.locations (organization_id, id) on delete set null (redeemed_location_id),
  constraint reward_claims_status_check
    check (status in ('reserved', 'claimed', 'redeemed', 'expired', 'cancelled')),
  constraint reward_claims_points_spent check (points_spent >= 0),
  constraint reward_claims_token_hash_format check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint reward_claims_staff_code_format check (staff_code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  constraint reward_claims_method_check
    check (method in ('token_scan', 'staff_code', 'automatic')),
  constraint reward_claims_redeemed_shape check (
    (status = 'redeemed') = (redeemed_at is not null and method is not null)
  ),
  constraint reward_claims_cancelled_reason
    check (cancelled_reason is null or char_length(cancelled_reason) between 3 and 200),
  constraint reward_claims_org_id_key unique (organization_id, id)
);

create unique index reward_claims_token_key on public.reward_claims (token_hash)
  where token_hash is not null;
create unique index reward_claims_open_code_key on public.reward_claims (organization_id, staff_code)
  where status = 'claimed';
create index reward_claims_reward_idx on public.reward_claims (organization_id, reward_id, claimed_at desc);
create index reward_claims_customer_idx on public.reward_claims (organization_id, customer_id, claimed_at desc);

create trigger rewards_touch before update on public.rewards
  for each row execute function public.engage_touch_updated_at();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- "Priya S." from a display name; "Guest" without one. Never an email or phone number.
create or replace function public.engage_mask_name(p_name text) returns text
language sql immutable set search_path = pg_catalog
as $$
  select coalesce(
    nullif(trim(split_part(trim(p_name), ' ', 1) || ' ' ||
      coalesce(left(nullif(split_part(trim(p_name), ' ', 2), ''), 1) || '.', '')), ''),
    'Guest')
$$;

-- Masked label for a customer, for dashboard lists. Readers don't need customers.read.
create or replace function public.engage_customer_label(p_org uuid, p_customer uuid) returns text
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select public.engage_mask_name(c.display_name)
  from public.customers c
  where c.organization_id = p_org and c.id = p_customer
    and public.engage_is_current_org(p_org)
$$;

-- Masked name of the staff member who redeemed a claim, for reward readers. Members only.
create or replace function public.engage_staff_label(p_org uuid, p_user uuid) returns text
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select coalesce(public.engage_mask_name(nullif(u.profile ->> 'name', '')), 'Staff')
  from auth.users u
  where u.id = p_user
    and public.engage_is_current_org(p_org)
    and (public.engage_has_org_permission(p_org, 'rewards.read')
      or public.engage_has_org_permission(p_org, 'rewards.manage'))
    and (exists (select 1 from public.org_members m where m.organization_id = p_org and m.user_id = p_user)
      or exists (select 1 from public.business_members bm where bm.organization_id = p_org and bm.user_id = p_user))
$$;

-- Appends to the ledger and moves the wallet balance. Private: only the functions below call it.
-- Returns the balance after the posting (or after the earlier posting with the same key).
create or replace function public.engage_post_points(
  p_org uuid, p_customer uuid, p_delta integer, p_reason text, p_source text,
  p_source_id uuid, p_campaign uuid, p_key text
) returns integer
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_balance  integer;
  v_existing integer;
begin
  insert into public.point_wallets (organization_id, customer_id)
  values (p_org, p_customer)
  on conflict do nothing;
  -- The wallet lock serializes every posting for this customer.
  select w.balance into v_balance from public.point_wallets w
  where w.organization_id = p_org and w.customer_id = p_customer
  for update;

  select l.balance_after into v_existing from public.point_ledger l
  where l.organization_id = p_org and l.idempotency_key = p_key;
  if found then
    return v_existing;
  end if;

  if v_balance + p_delta < 0 then
    raise exception 'INSUFFICIENT_POINTS: You need % more points.', -(v_balance + p_delta)
      using errcode = 'P0001';
  end if;

  update public.point_wallets w
  set balance = w.balance + p_delta,
      lifetime_earned = w.lifetime_earned + greatest(p_delta, 0),
      updated_at = now()
  where w.organization_id = p_org and w.customer_id = p_customer;

  insert into public.point_ledger (
    organization_id, customer_id, delta, balance_after, reason, source, source_id, campaign_id,
    idempotency_key, created_by
  ) values (
    p_org, p_customer, p_delta, v_balance + p_delta, p_reason, left(p_source, 200), p_source_id,
    p_campaign, p_key, public.engage_current_user_id()
  );
  return v_balance + p_delta;
end
$$;

-- Verified visits pay out their checkpoint's points (the visit's own points snapshot).
create or replace function public.engage_award_visit_points() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_name text;
begin
  if new.points > 0 then
    select c.name into v_name from public.checkpoints c where c.id = new.checkpoint_id;
    perform public.engage_post_points(
      new.organization_id, new.customer_id, new.points, 'checkpoint_verified',
      'Checkpoint: ' || coalesce(v_name, 'visit'), new.id, new.campaign_id, 'visit:' || new.id
    );
  end if;
  return new;
end
$$;

create trigger visits_award_points after insert on public.visits
  for each row execute function public.engage_award_visit_points();

-- The rule engine. Evaluates a reward's eligibility for one customer and explains each rule.
-- Returns { eligible, rules: [{ type, required, current, met }] }. Unknown conditions never pass.
create or replace function public.engage_evaluate_eligibility(
  p_org uuid, p_customer uuid, p_eligibility jsonb
) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_rule     jsonb;
  v_type     text;
  v_min      integer;
  v_days     integer;
  v_ref      text;
  v_current  integer;
  v_met      boolean;
  v_results  jsonb := '[]'::jsonb;
  v_all      boolean := true;
  v_any      boolean := false;
  v_count    integer := 0;
begin
  for v_rule in select value from jsonb_array_elements(coalesce(p_eligibility -> 'rules', '[]'::jsonb)) loop
    v_count := v_count + 1;
    v_type := v_rule ->> 'type';
    v_min := greatest(coalesce((v_rule ->> 'min')::integer, 1), 1);
    v_days := (v_rule ->> 'days')::integer;
    v_ref := v_rule ->> 'refId';
    v_current := 0;

    if p_customer is not null then
      case v_type
        when 'points_balance' then
          select coalesce(max(w.balance), 0) into v_current from public.point_wallets w
          where w.organization_id = p_org and w.customer_id = p_customer;
        when 'verified_visits' then
          select count(*) into v_current from public.visits v
          where v.organization_id = p_org and v.customer_id = p_customer
            and (v_days is null or v.verified_at >= now() - make_interval(days => v_days));
        when 'unique_businesses' then
          select count(distinct l.business_id) into v_current
          from public.visits v
          join public.locations l on l.organization_id = v.organization_id and l.id = v.location_id
          where v.organization_id = p_org and v.customer_id = p_customer
            and (v_days is null or v.verified_at >= now() - make_interval(days => v_days));
        when 'campaign_joined' then
          v_min := 1;
          select count(*) into v_current from public.participations p
          where p.organization_id = p_org and p.customer_id = p_customer
            and v_ref ~ '^[0-9a-f-]{36}$' and p.campaign_id = v_ref::uuid;
        else
          v_current := 0;
          v_min := null;  -- not supported yet: never met
      end case;
    end if;

    v_met := v_min is not null and v_current >= v_min;
    v_all := v_all and v_met;
    v_any := v_any or v_met;
    v_results := v_results || jsonb_build_object(
      'type', v_type, 'required', v_min, 'current', v_current, 'met', v_met
    );
  end loop;

  return jsonb_build_object(
    'eligible', p_customer is not null and (
      v_count = 0 or case when p_eligibility ->> 'match' = 'any' then v_any else v_all end
    ),
    'rules', v_results
  );
end
$$;

-- Staff who may redeem at a location: redemptions.verify org-wide, or an active role at the
-- business that owns the location (both business roles carry redemptions.verify).
create or replace function public.engage_can_redeem_at_location(p_org uuid, p_location uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select public.engage_has_org_permission(p_org, 'redemptions.verify')
      or exists (
        select 1
        from public.locations l
        join public.business_members bm
          on bm.organization_id = l.organization_id and bm.business_id = l.business_id
        where l.organization_id = p_org and l.id = p_location
          and bm.user_id = public.engage_current_user_id() and bm.status = 'active'
      )
$$;

create or replace function public.engage_can_read_rewards(p_org uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select public.engage_has_org_permission(p_org, 'rewards.read')
      or public.engage_has_org_permission(p_org, 'rewards.manage')
$$;

-- ---------------------------------------------------------------------------
-- Customers
-- ---------------------------------------------------------------------------

-- Claim a reward. Locks the reward row: concurrent claims queue, so stock and per-customer
-- limits can't be exceeded. Spends points in the same transaction (never below zero).
create or replace function public.engage_claim_reward(p_reward uuid, p_token_hash text)
returns table (
  claim_id uuid, organization_id uuid, status text, staff_code text, expires_at timestamptz,
  points_spent integer, balance integer
)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_user      uuid := public.engage_current_user_id();
  v_reward    public.rewards%rowtype;
  v_customer  uuid;
  v_eligible  jsonb;
  v_used      integer;
  v_claim     public.reward_claims%rowtype;
  v_code      text;
  v_balance   integer;
  v_attempt   integer := 0;
  v_alphabet  constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_today     date := (now() at time zone 'UTC')::date;
begin
  if v_user is null then
    raise exception 'No authenticated user in the request context' using errcode = '42501';
  end if;

  select * into v_reward from public.rewards r where r.id = p_reward for update;
  if not found or v_reward.status in ('draft', 'archived') then
    raise exception 'REWARD_NOT_FOUND: This reward is not available.' using errcode = 'P0001';
  end if;
  if v_reward.status = 'paused'
     or v_today < coalesce(v_reward.valid_from, v_today)
     or v_today > coalesce(v_reward.valid_until, v_today) then
    raise exception 'REWARD_NOT_AVAILABLE: This reward can''t be claimed right now.'
      using errcode = 'P0001';
  end if;

  select c.id into v_customer from public.customers c
  where c.organization_id = v_reward.organization_id and c.user_id = v_user and c.status = 'active';
  v_eligible := public.engage_evaluate_eligibility(
    v_reward.organization_id, v_customer, v_reward.eligibility
  );
  if not (v_eligible ->> 'eligible')::boolean then
    raise exception 'NOT_ELIGIBLE: You don''t meet the conditions for this reward yet.'
      using errcode = 'P0001';
  end if;

  select count(*) into v_used from public.reward_claims rc
  where rc.reward_id = v_reward.id and rc.customer_id = v_customer
    and rc.status in ('reserved', 'claimed', 'redeemed', 'expired');
  if v_used >= v_reward.per_customer_limit then
    raise exception 'CLAIM_LIMIT: You have already claimed this reward.' using errcode = 'P0001';
  end if;

  if v_reward.inventory_total is not null and v_reward.inventory_used >= v_reward.inventory_total then
    raise exception 'OUT_OF_STOCK: This reward has run out.' using errcode = 'P0001';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * 32)::int, 1);
    end loop;
    begin
      insert into public.reward_claims (
        organization_id, reward_id, customer_id, points_spent, token_hash, staff_code, expires_at
      ) values (
        v_reward.organization_id, v_reward.id, v_customer, v_reward.points_cost, p_token_hash,
        v_code, now() + make_interval(days => v_reward.claim_valid_days)
      ) returning * into v_claim;
      exit;
    exception when unique_violation then
      if v_attempt >= 10 then raise; end if;
    end;
  end loop;

  if v_reward.points_cost > 0 then
    v_balance := public.engage_post_points(
      v_reward.organization_id, v_customer, -v_reward.points_cost, 'reward_claim',
      'Reward: ' || v_reward.name, v_claim.id, null, 'claim:' || v_claim.id
    );
  end if;

  update public.rewards r set inventory_used = r.inventory_used + 1 where r.id = v_reward.id;

  if v_reward.type = 'points' then
    -- Points rewards are fulfilled at once.
    update public.reward_claims rc
    set status = 'redeemed', redeemed_at = now(), method = 'automatic', token_hash = null
    where rc.id = v_claim.id
    returning * into v_claim;
    v_balance := public.engage_post_points(
      v_reward.organization_id, v_customer, v_reward.points_amount, 'points_reward',
      'Reward: ' || v_reward.name, v_claim.id, null, 'points_reward:' || v_claim.id
    );
  end if;

  if v_balance is null then
    select coalesce(max(w.balance), 0) into v_balance from public.point_wallets w
    where w.organization_id = v_reward.organization_id and w.customer_id = v_customer;
  end if;

  perform public.engage_emit_event(
    v_reward.organization_id, 'reward.claimed', 'reward_claim', v_claim.id,
    v_customer, null, null,
    jsonb_build_object('rewardId', v_reward.id, 'pointsSpent', v_reward.points_cost,
      'type', v_reward.type)
  );
  if v_claim.status = 'redeemed' then
    perform public.engage_emit_event(
      v_reward.organization_id, 'reward.redeemed', 'reward_claim', v_claim.id,
      v_customer, null, null,
      jsonb_build_object('rewardId', v_reward.id, 'method', 'automatic')
    );
  end if;

  return query select v_claim.id, v_claim.organization_id, v_claim.status,
    case when v_claim.status = 'claimed' then v_claim.staff_code end,
    v_claim.expires_at, v_claim.points_spent, v_balance;
end
$$;

-- Replace the redemption token shown as a QR code (the old one stops working).
create or replace function public.engage_rotate_claim_token(p_claim uuid, p_token_hash text)
returns boolean
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.reward_claims rc
  set token_hash = p_token_hash
  from public.customers cu
  where rc.id = p_claim
    and cu.organization_id = rc.organization_id and cu.id = rc.customer_id
    and cu.user_id = public.engage_current_user_id()
    and rc.status = 'claimed' and rc.expires_at > now();
  if not found then
    raise exception 'CLAIM_NOT_FOUND: Reward claim not found or no longer open.'
      using errcode = 'P0001';
  end if;
  return true;
end
$$;

-- The caller's wallets across organizations.
create or replace function public.engage_my_wallets()
returns table (organization_id uuid, organization_name text, balance integer, lifetime_earned integer)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select o.id, o.name, coalesce(w.balance, 0), coalesce(w.lifetime_earned, 0)
  from public.customers c
  join public.organizations o on o.id = c.organization_id
  left join public.point_wallets w on w.organization_id = c.organization_id and w.customer_id = c.id
  where c.user_id = public.engage_current_user_id()
  order by o.name
$$;

create or replace function public.engage_my_ledger(p_org uuid, p_limit integer)
returns table (id bigint, delta integer, balance_after integer, reason text, source text, created_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select l.id, l.delta, l.balance_after, l.reason, l.source, l.created_at
  from public.point_ledger l
  join public.customers c on c.organization_id = l.organization_id and c.id = l.customer_id
  where l.organization_id = p_org and c.user_id = public.engage_current_user_id()
  order by l.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

create or replace function public.engage_my_reward_claims()
returns table (
  claim_id uuid, organization_id uuid, reward_id uuid, reward_name text, reward_type text,
  fulfilment text, status text, staff_code text, points_spent integer, claimed_at timestamptz,
  expires_at timestamptz, redeemed_at timestamptz
)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select rc.id, rc.organization_id, r.id, r.name, r.type, r.fulfilment,
    case when rc.status = 'claimed' and rc.expires_at <= now() then 'expired' else rc.status end,
    case when rc.status = 'claimed' and rc.expires_at > now() then rc.staff_code end,
    rc.points_spent, rc.claimed_at, rc.expires_at, rc.redeemed_at
  from public.reward_claims rc
  join public.rewards r on r.organization_id = rc.organization_id and r.id = rc.reward_id
  join public.customers c on c.organization_id = rc.organization_id and c.id = rc.customer_id
  where c.user_id = public.engage_current_user_id()
  order by rc.claimed_at desc
  limit 200
$$;

-- Rewards offered by a published campaign (config rewards.rewardIds), with the caller's
-- eligibility when signed in.
create or replace function public.engage_campaign_rewards(p_campaign uuid)
returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  with c as (
    select c.organization_id, cv.config
    from public.campaigns c
    join public.campaign_versions cv on cv.campaign_id = c.id and cv.version = c.published_version
    where c.id = p_campaign and c.lifecycle in ('published', 'paused')
  ),
  me as (
    select cu.id from c
    join public.customers cu
      on cu.organization_id = c.organization_id and cu.user_id = public.engage_current_user_id()
    where cu.status = 'active'
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'name', r.name, 'description', r.description, 'type', r.type,
    'pointsCost', r.points_cost,
    'discount', case when r.type = 'discount_coupon' then jsonb_build_object(
      'kind', r.discount_kind, 'value', r.discount_value, 'minSpend', r.min_spend) end,
    'pointsAmount', r.points_amount, 'sponsor', r.sponsor_name, 'fulfilment', r.fulfilment,
    'validFrom', r.valid_from, 'validUntil', r.valid_until,
    'available', case when r.inventory_total is null then null
                      else r.inventory_total - r.inventory_used end,
    'redeemAt', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) order by l.name)
      from public.reward_locations rl
      join public.locations l on l.organization_id = rl.organization_id and l.id = rl.location_id
      where rl.reward_id = r.id
    ), '[]'::jsonb),
    'me', case when public.engage_current_user_id() is null then null else
      public.engage_evaluate_eligibility(r.organization_id, (select id from me), r.eligibility)
      || jsonb_build_object(
        'claimed', (select count(*) from public.reward_claims rc
                    where rc.reward_id = r.id and rc.customer_id = (select id from me)
                      and rc.status in ('reserved', 'claimed', 'redeemed', 'expired')),
        'limit', r.per_customer_limit,
        'balance', (select coalesce(max(w.balance), 0) from public.point_wallets w
                    where w.organization_id = r.organization_id and w.customer_id = (select id from me))
      ) end
  ) order by r.points_cost, r.name), '[]'::jsonb)
  from c
  join public.rewards r on r.organization_id = c.organization_id
  where r.status in ('active', 'paused')
    and r.id::text in (select jsonb_array_elements_text(coalesce(c.config -> 'rewards' -> 'rewardIds', '[]'::jsonb)))
$$;

-- ---------------------------------------------------------------------------
-- Staff
-- ---------------------------------------------------------------------------

-- Finds an open claim by token or staff code in the current organization, for the redeem screen.
create or replace function public.engage_lookup_reward_claim(p_token text, p_code text)
returns table (
  claim_id uuid, reward_id uuid, reward_name text, reward_type text, fulfilment text,
  customer_label text, status text, expires_at timestamptz, points_spent integer,
  redeem_at uuid[]
)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select rc.id, r.id, r.name, r.type, r.fulfilment,
    public.engage_mask_name(cu.display_name),
    case when rc.status = 'claimed' and rc.expires_at <= now() then 'expired' else rc.status end,
    rc.expires_at, rc.points_spent,
    array(select rl.location_id from public.reward_locations rl where rl.reward_id = r.id)
  from public.reward_claims rc
  join public.rewards r on r.organization_id = rc.organization_id and r.id = rc.reward_id
  join public.customers cu on cu.organization_id = rc.organization_id and cu.id = rc.customer_id
  where public.engage_is_current_org(rc.organization_id)
    and (public.engage_has_org_permission(rc.organization_id, 'redemptions.verify')
      or public.engage_is_business_member_of_org(rc.organization_id))
    and (
      (p_token is not null and rc.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex'))
      or (p_token is null and rc.staff_code = upper(p_code)
          and rc.status = 'claimed')
    )
  order by rc.claimed_at desc
  limit 1
$$;

-- Redeem a claim at a location. Locks the claim: of two simultaneous redemptions one wins.
create or replace function public.engage_redeem_reward(p_token text, p_code text, p_location uuid)
returns table (claim_id uuid, reward_id uuid, customer_id uuid, redeemed_at timestamptz, method text)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_user    uuid := public.engage_current_user_id();
  v_org     uuid := public.engage_current_org_id();
  v_claim   public.reward_claims%rowtype;
  v_reward  public.rewards%rowtype;
  v_method  text := case when p_token is not null then 'token_scan' else 'staff_code' end;
begin
  if v_user is null or v_org is null then
    raise exception 'CLAIM_NOT_FOUND: Reward claim not found.' using errcode = 'P0001';
  end if;

  if p_token is not null then
    select * into v_claim from public.reward_claims rc
    where rc.organization_id = v_org
      and rc.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    for update;
  else
    select * into v_claim from public.reward_claims rc
    where rc.organization_id = v_org and rc.staff_code = upper(p_code) and rc.status = 'claimed'
    for update;
  end if;
  if not found then
    raise exception 'CLAIM_NOT_FOUND: No open reward matches that code.' using errcode = 'P0001';
  end if;

  if p_location is not null then
    if not exists (
      select 1 from public.locations l
      where l.organization_id = v_org and l.id = p_location and l.status = 'active'
    ) or not public.engage_can_redeem_at_location(v_org, p_location) then
      raise exception 'LOCATION_NOT_ALLOWED: You can''t redeem rewards at this location.'
        using errcode = 'P0001';
    end if;
  elsif not public.engage_has_org_permission(v_org, 'redemptions.verify') then
    raise exception 'LOCATION_NOT_ALLOWED: Choose the location where you are redeeming.'
      using errcode = 'P0001';
  end if;

  -- Re-read after the lock: a concurrent redemption may have committed first.
  if v_claim.status = 'redeemed' then
    raise exception 'ALREADY_REDEEMED: This reward has already been redeemed.' using errcode = 'P0001';
  end if;
  if v_claim.status = 'cancelled' then
    raise exception 'CLAIM_CANCELLED: This reward claim was cancelled.' using errcode = 'P0001';
  end if;
  if v_claim.status <> 'claimed' or v_claim.expires_at <= now() then
    raise exception 'CLAIM_EXPIRED: This reward claim has expired.' using errcode = 'P0001';
  end if;

  select * into v_reward from public.rewards r where r.id = v_claim.reward_id;
  if v_reward.fulfilment = 'pickup' then
    if p_location is null then
      raise exception 'LOCATION_NOT_ALLOWED: Choose the location where you are redeeming.'
        using errcode = 'P0001';
    end if;
    if exists (select 1 from public.reward_locations rl where rl.reward_id = v_reward.id)
       and not exists (
         select 1 from public.reward_locations rl
         where rl.reward_id = v_reward.id and rl.location_id = p_location
       ) then
      raise exception 'LOCATION_NOT_ALLOWED: This reward is collected at another location.'
        using errcode = 'P0001';
    end if;
  end if;

  update public.reward_claims rc
  set status = 'redeemed', redeemed_at = now(), redeemed_location_id = p_location,
      redeemed_by = v_user, method = v_method
  where rc.id = v_claim.id
  returning * into v_claim;

  perform public.engage_emit_event(
    v_org, 'reward.redeemed', 'reward_claim', v_claim.id, v_claim.customer_id, null, p_location,
    jsonb_build_object('rewardId', v_claim.reward_id, 'method', v_method, 'redeemedBy', v_user)
  );

  return query select v_claim.id, v_claim.reward_id, v_claim.customer_id, v_claim.redeemed_at,
    v_claim.method;
end
$$;

-- Cancel an unredeemed claim: refunds its points and returns the stock. rewards.manage only.
create or replace function public.engage_cancel_reward_claim(p_claim uuid, p_reason text)
returns text
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_user   uuid := public.engage_current_user_id();
  v_claim  public.reward_claims%rowtype;
  v_name   text;
begin
  select * into v_claim from public.reward_claims rc
  where rc.id = p_claim and public.engage_is_current_org(rc.organization_id)
  for update;
  if not found or not public.engage_has_org_permission(v_claim.organization_id, 'rewards.manage') then
    raise exception 'CLAIM_NOT_FOUND: Reward claim not found.' using errcode = 'P0001';
  end if;
  if v_claim.status <> 'claimed' then
    raise exception 'CLAIM_NOT_CANCELLABLE: Only claims that haven''t been redeemed can be cancelled.'
      using errcode = 'P0001';
  end if;

  -- Lock order matches engage_claim_reward (reward, then wallet).
  select r.name into v_name from public.rewards r where r.id = v_claim.reward_id for update;
  update public.rewards r set inventory_used = r.inventory_used - 1 where r.id = v_claim.reward_id;
  update public.reward_claims rc
  set status = 'cancelled', cancelled_reason = p_reason, cancelled_by = v_user
  where rc.id = v_claim.id;

  if v_claim.points_spent > 0 then
    perform public.engage_post_points(
      v_claim.organization_id, v_claim.customer_id, v_claim.points_spent, 'claim_refund',
      'Refund: ' || v_name, v_claim.id, null, 'refund:' || v_claim.id
    );
  end if;

  insert into public.audit_logs (organization_id, actor_user_id, action, target_type, target_id, metadata)
  values (v_claim.organization_id, v_user, 'reward_claim.cancelled', 'reward_claim', v_claim.id,
          jsonb_build_object('reason', p_reason, 'refunded', v_claim.points_spent));
  perform public.engage_emit_event(
    v_claim.organization_id, 'reward_claim.cancelled', 'reward_claim', v_claim.id,
    v_claim.customer_id, null, null,
    jsonb_build_object('rewardId', v_claim.reward_id, 'refunded', v_claim.points_spent)
  );
  return 'cancelled';
end
$$;

-- Manual points adjustment by staff with rewards.manage. p_key makes retries safe.
create or replace function public.engage_adjust_points(
  p_customer uuid, p_delta integer, p_note text, p_key text
) returns integer
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org     uuid := public.engage_current_org_id();
  v_balance integer;
begin
  if v_org is null or not public.engage_has_org_permission(v_org, 'rewards.manage')
     or not exists (select 1 from public.customers c where c.organization_id = v_org and c.id = p_customer) then
    raise exception 'CUSTOMER_NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  if p_delta = 0 or abs(p_delta) > 1000000 then
    raise exception 'INVALID_ADJUSTMENT: Enter a change between -1,000,000 and 1,000,000.'
      using errcode = 'P0001';
  end if;
  v_balance := public.engage_post_points(
    v_org, p_customer, p_delta, 'adjustment', 'Adjustment: ' || p_note, null, null,
    'adjust:' || p_key
  );
  insert into public.audit_logs (organization_id, actor_user_id, action, target_type, target_id, metadata)
  values (v_org, public.engage_current_user_id(), 'points.adjusted', 'customer', p_customer,
          jsonb_build_object('delta', p_delta, 'note', p_note));
  return v_balance;
end
$$;

-- ---------------------------------------------------------------------------
-- Privileges and row-level security
-- ---------------------------------------------------------------------------

revoke all on
  public.point_wallets, public.point_ledger, public.rewards, public.reward_locations,
  public.reward_claims
from public, anon, authenticated;
revoke all on sequence public.point_ledger_id_seq from public, anon, authenticated;

grant select on public.point_wallets, public.point_ledger, public.reward_claims to engage_app;
grant select, insert on public.rewards to engage_app;
-- Column grants: inventory_used and organization_id are never written by the API role.
grant update (
  name, description, type, status, points_cost, discount_kind, discount_value, min_spend,
  points_amount, sponsor_name, fulfilment, per_customer_limit, claim_valid_days, valid_from,
  valid_until, eligibility, inventory_total
) on public.rewards to engage_app;
grant select, insert, delete on public.reward_locations to engage_app;

alter table public.point_wallets    enable row level security;
alter table public.point_ledger     enable row level security;
alter table public.rewards          enable row level security;
alter table public.reward_locations enable row level security;
alter table public.reward_claims    enable row level security;

create policy point_wallets_select on public.point_wallets for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_can_read_rewards(organization_id)
      or public.engage_is_own_customer(organization_id, customer_id)));

create policy point_ledger_select on public.point_ledger for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_can_read_rewards(organization_id)
      or public.engage_is_own_customer(organization_id, customer_id)));

create policy rewards_select on public.rewards for select to engage_app
  using (public.engage_is_current_org(organization_id) and public.engage_can_read_rewards(organization_id));
create policy rewards_insert on public.rewards for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage')
    and inventory_used = 0);
create policy rewards_update on public.rewards for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'));

create policy reward_locations_select on public.reward_locations for select to engage_app
  using (public.engage_is_current_org(organization_id) and public.engage_can_read_rewards(organization_id));
create policy reward_locations_write on public.reward_locations for all to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'));

create policy reward_claims_select on public.reward_claims for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_can_read_rewards(organization_id)
      or public.engage_is_own_customer(organization_id, customer_id)));

revoke execute on function
  public.engage_mask_name(text), public.engage_customer_label(uuid, uuid),
  public.engage_staff_label(uuid, uuid),
  public.engage_post_points(uuid, uuid, integer, text, text, uuid, uuid, text),
  public.engage_award_visit_points(),
  public.engage_evaluate_eligibility(uuid, uuid, jsonb),
  public.engage_can_redeem_at_location(uuid, uuid), public.engage_can_read_rewards(uuid),
  public.engage_claim_reward(uuid, text), public.engage_rotate_claim_token(uuid, text),
  public.engage_my_wallets(), public.engage_my_ledger(uuid, integer),
  public.engage_my_reward_claims(), public.engage_campaign_rewards(uuid),
  public.engage_lookup_reward_claim(text, text), public.engage_redeem_reward(text, text, uuid),
  public.engage_cancel_reward_claim(uuid, text),
  public.engage_adjust_points(uuid, integer, text, text)
from public, anon, authenticated;

-- engage_post_points, engage_award_visit_points and engage_evaluate_eligibility stay private.
grant execute on function
  public.engage_mask_name(text), public.engage_customer_label(uuid, uuid),
  public.engage_staff_label(uuid, uuid),
  public.engage_can_redeem_at_location(uuid, uuid), public.engage_can_read_rewards(uuid),
  public.engage_claim_reward(uuid, text), public.engage_rotate_claim_token(uuid, text),
  public.engage_my_wallets(), public.engage_my_ledger(uuid, integer),
  public.engage_my_reward_claims(), public.engage_campaign_rewards(uuid),
  public.engage_lookup_reward_claim(text, text), public.engage_redeem_reward(text, text, uuid),
  public.engage_cancel_reward_claim(uuid, text),
  public.engage_adjust_points(uuid, integer, text, text)
to engage_app;
