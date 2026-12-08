-- Coupons: discounts staff accept at the counter.
--
-- A coupon is either one shared code (anyone may use it, up to a total and a per-customer
-- limit) or a batch of single-use codes made from a prefix ("CAFE-7KQ2HX"). Every use is a
-- row in coupon_redemptions, written by engage_redeem_coupon while it holds a lock on the code
-- (single-use) or the coupon (shared), so a code can't be used twice and limits hold under
-- concurrency. Shared codes need the customer's member code, so the per-customer limit is
-- real. Validity dates are checked in the redeeming location's time zone.
--
-- Uses the existing permissions: rewards.read to see coupons, rewards.manage to change them,
-- redemptions.verify (or a role at the location's business) to redeem.
--
-- Adds tables and functions, and replaces engage_counter_activity to list coupon uses.
-- Nothing is dropped and no data is rewritten.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.coupons (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  name             text not null,
  kind             text not null,
  -- The shared code, or the prefix of single-use codes. Upper case.
  code             text not null,
  discount_kind    text not null,
  discount_value   numeric(12, 2) not null,
  min_spend        numeric(12, 2),
  -- false: only at the businesses in coupon_businesses.
  all_businesses   boolean not null default true,
  campaign_id      uuid,
  status           text not null default 'active',
  valid_from       date,
  valid_until      date,
  -- Shared codes: total uses (null = unlimited) and uses per customer.
  usage_limit      integer,
  per_customer     integer not null default 1,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  ended_at         timestamptz,
  constraint coupons_org_id_key unique (organization_id, id),
  constraint coupons_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete set null (campaign_id),
  constraint coupons_name_length check (char_length(name) between 2 and 80),
  constraint coupons_kind_check check (kind in ('single_use', 'shared')),
  constraint coupons_code_format check (code ~ '^[A-Z0-9-]{3,20}$'),
  constraint coupons_discount_kind_check check (discount_kind in ('percent', 'amount')),
  constraint coupons_discount_value_range check (
    discount_value > 0 and (discount_kind <> 'percent' or discount_value <= 100)
  ),
  constraint coupons_min_spend_non_negative check (min_spend is null or min_spend >= 0),
  constraint coupons_status_check check (status in ('active', 'paused', 'ended')),
  constraint coupons_valid_range check (
    valid_from is null or valid_until is null or valid_until >= valid_from
  ),
  constraint coupons_usage_limit_check check (
    usage_limit is null or (kind = 'shared' and usage_limit > 0)
  ),
  constraint coupons_per_customer_range check (per_customer between 1 and 20)
);

-- A code (or prefix) is taken until its coupon ends.
create unique index coupons_open_code_key on public.coupons (organization_id, code)
  where status <> 'ended';
create index coupons_campaign_idx on public.coupons (organization_id, campaign_id)
  where campaign_id is not null;

create trigger coupons_touch before update on public.coupons
  for each row execute function public.engage_touch_updated_at();

create table public.coupon_businesses (
  organization_id  uuid not null,
  coupon_id        uuid not null,
  business_id      uuid not null,
  primary key (coupon_id, business_id),
  constraint coupon_businesses_coupon_fk foreign key (organization_id, coupon_id)
    references public.coupons (organization_id, id) on delete cascade,
  constraint coupon_businesses_business_fk foreign key (organization_id, business_id)
    references public.businesses (organization_id, id) on delete cascade
);

create table public.coupon_codes (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  coupon_id        uuid not null,
  code             text not null,
  status           text not null default 'issued',
  issued_at        timestamptz not null default now(),
  constraint coupon_codes_coupon_fk foreign key (organization_id, coupon_id)
    references public.coupons (organization_id, id) on delete cascade,
  constraint coupon_codes_code_key unique (organization_id, code),
  constraint coupon_codes_status_check check (status in ('issued', 'redeemed', 'void'))
);

create index coupon_codes_coupon_idx on public.coupon_codes (coupon_id, issued_at desc);

create table public.coupon_redemptions (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  coupon_id        uuid not null,
  -- Single-use codes only. Unique: a code is redeemed once.
  code_id          uuid,
  code             text not null,
  customer_id      uuid,
  location_id      uuid not null,
  redeemed_by      uuid references auth.users (id) on delete set null,
  redeemed_at      timestamptz not null default now(),
  constraint coupon_redemptions_coupon_fk foreign key (organization_id, coupon_id)
    references public.coupons (organization_id, id) on delete cascade,
  constraint coupon_redemptions_code_fk foreign key (code_id)
    references public.coupon_codes (id) on delete cascade,
  constraint coupon_redemptions_code_key unique (code_id),
  constraint coupon_redemptions_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete set null (customer_id),
  constraint coupon_redemptions_location_fk foreign key (organization_id, location_id)
    references public.locations (organization_id, id) on delete cascade
);

create index coupon_redemptions_coupon_idx
  on public.coupon_redemptions (coupon_id, redeemed_at desc);
create index coupon_redemptions_customer_idx
  on public.coupon_redemptions (organization_id, customer_id, coupon_id)
  where customer_id is not null;
create index coupon_redemptions_location_idx
  on public.coupon_redemptions (organization_id, location_id, redeemed_at desc);

-- ---------------------------------------------------------------------------
-- Privileges and row-level security
-- ---------------------------------------------------------------------------

revoke all on public.coupons, public.coupon_businesses, public.coupon_codes,
  public.coupon_redemptions from public, anon, authenticated;

grant select, insert, update on public.coupons to engage_app;
grant select, insert, delete on public.coupon_businesses to engage_app;
-- Codes are created by engage_issue_coupon_codes; the API only voids them when a coupon ends.
grant select, update (status) on public.coupon_codes to engage_app;
-- Uses are written only by engage_redeem_coupon.
grant select on public.coupon_redemptions to engage_app;

alter table public.coupons enable row level security;
alter table public.coupon_businesses enable row level security;
alter table public.coupon_codes enable row level security;
alter table public.coupon_redemptions enable row level security;

create policy coupons_select on public.coupons for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_can_read_rewards(organization_id));
create policy coupons_insert on public.coupons for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'));
create policy coupons_update on public.coupons for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'));

create policy coupon_businesses_select on public.coupon_businesses for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_can_read_rewards(organization_id));
create policy coupon_businesses_insert on public.coupon_businesses for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'));
create policy coupon_businesses_delete on public.coupon_businesses for delete to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'));

create policy coupon_codes_select on public.coupon_codes for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_can_read_rewards(organization_id));
create policy coupon_codes_update on public.coupon_codes for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'rewards.manage'));

-- Staff see uses at their own counters; reward readers see all of them.
create policy coupon_redemptions_select on public.coupon_redemptions for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_can_read_rewards(organization_id)
      or public.engage_can_verify_at_location(organization_id, location_id)));

-- ---------------------------------------------------------------------------
-- Single-use codes
-- ---------------------------------------------------------------------------

-- Adds codes to a single-use coupon. Returns how many were added. rewards.manage only.
create or replace function public.engage_issue_coupon_codes(p_coupon uuid, p_quantity integer)
returns integer
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_coupon   public.coupons%rowtype;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes    bytea;
  v_code     text;
  v_added    integer := 0;
  v_tries    integer := 0;
  v_existing integer;
begin
  select * into v_coupon from public.coupons c
  where c.id = p_coupon and public.engage_is_current_org(c.organization_id)
  for update;
  if not found or not public.engage_has_org_permission(v_coupon.organization_id, 'rewards.manage') then
    raise exception 'COUPON_NOT_FOUND: Coupon not found.' using errcode = 'P0001';
  end if;
  if v_coupon.kind <> 'single_use' then
    raise exception 'COUPON_NOT_SINGLE_USE: Only single-use coupons have codes to add.'
      using errcode = 'P0001';
  end if;
  if v_coupon.status = 'ended' then
    raise exception 'COUPON_ENDED: This coupon has ended.' using errcode = 'P0001';
  end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 5000 then
    raise exception 'INVALID_QUANTITY: Add between 1 and 5,000 codes at a time.'
      using errcode = 'P0001';
  end if;
  select count(*) into v_existing from public.coupon_codes cc where cc.coupon_id = v_coupon.id;
  if v_existing + p_quantity > 50000 then
    raise exception 'INVALID_QUANTITY: A coupon can have 50,000 codes at most.'
      using errcode = 'P0001';
  end if;

  while v_added < p_quantity loop
    v_tries := v_tries + 1;
    if v_tries > p_quantity * 3 + 100 then
      raise exception 'CODE_SPACE_EXHAUSTED: Couldn''t make enough unique codes. Try a different prefix.'
        using errcode = 'P0001';
    end if;
    v_bytes := uuid_send(gen_random_uuid());
    v_code := v_coupon.code || '-';
    for i in 0..5 loop
      v_code := v_code || substr(v_alphabet, 1 + (get_byte(v_bytes, i) % 32), 1);
    end loop;
    insert into public.coupon_codes (organization_id, coupon_id, code)
    values (v_coupon.organization_id, v_coupon.id, v_code)
    on conflict (organization_id, code) do nothing;
    if found then
      v_added := v_added + 1;
    end if;
  end loop;
  return v_added;
end
$$;

-- ---------------------------------------------------------------------------
-- Redemption
-- ---------------------------------------------------------------------------

-- Why a coupon can't be used at a location right now, as 'CODE: message', or null.
-- p_code_status is the single-use code's status (null for shared codes). p_customer is
-- checked against the per-customer limit when given.
create or replace function public.engage_coupon_problem(
  p_coupon public.coupons, p_code_status text, p_location public.locations, p_customer uuid
) returns text
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_today date := (now() at time zone p_location.timezone)::date;
  v_used  integer;
begin
  if p_coupon.status = 'ended' or p_code_status = 'void' then
    return 'COUPON_ENDED: This coupon has ended.';
  end if;
  if p_code_status = 'redeemed' then
    return 'ALREADY_REDEEMED: This code has already been used.';
  end if;
  if p_coupon.status = 'paused' then
    return 'COUPON_PAUSED: This coupon is paused.';
  end if;
  if p_coupon.valid_from is not null and v_today < p_coupon.valid_from then
    return 'COUPON_NOT_STARTED: This coupon starts on ' || to_char(p_coupon.valid_from, 'DD Mon YYYY') || '.';
  end if;
  if p_coupon.valid_until is not null and v_today > p_coupon.valid_until then
    return 'COUPON_EXPIRED: This coupon expired on ' || to_char(p_coupon.valid_until, 'DD Mon YYYY') || '.';
  end if;
  if not p_coupon.all_businesses and not exists (
    select 1 from public.coupon_businesses cb
    where cb.coupon_id = p_coupon.id and cb.business_id = p_location.business_id
  ) then
    return 'LOCATION_NOT_ALLOWED: This coupon isn''t valid at this business.';
  end if;
  if p_coupon.kind = 'shared' then
    if p_coupon.usage_limit is not null then
      select count(*) into v_used from public.coupon_redemptions r where r.coupon_id = p_coupon.id;
      if v_used >= p_coupon.usage_limit then
        return 'COUPON_LIMIT: This coupon has been used up.';
      end if;
    end if;
    if p_customer is not null then
      select count(*) into v_used from public.coupon_redemptions r
      where r.coupon_id = p_coupon.id and r.customer_id = p_customer;
      if v_used >= p_coupon.per_customer then
        return 'COUPON_CUSTOMER_LIMIT: This customer has already used this coupon '
          || case when p_coupon.per_customer = 1 then 'once' else p_coupon.per_customer || ' times' end
          || ', the most allowed.';
      end if;
    end if;
  end if;
  return null;
end
$$;

-- The coupon behind a code typed at the counter, with why it can't be used (if it can't).
create or replace function public.engage_lookup_coupon(p_location uuid, p_code text)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_loc     public.locations%rowtype := public.engage_counter_location(p_location);
  v_code    text := upper(btrim(coalesce(p_code, '')));
  v_row     public.coupon_codes%rowtype;
  v_coupon  public.coupons%rowtype;
  v_problem text;
  v_used    integer;
begin
  select * into v_row from public.coupon_codes cc
  where cc.organization_id = v_loc.organization_id and cc.code = v_code;
  if found then
    select * into v_coupon from public.coupons c where c.id = v_row.coupon_id;
  else
    select * into v_coupon from public.coupons c
    where c.organization_id = v_loc.organization_id and c.kind = 'shared' and c.code = v_code
    order by (c.status <> 'ended') desc, c.created_at desc
    limit 1;
    if not found then
      raise exception 'COUPON_NOT_FOUND: No coupon has that code.' using errcode = 'P0001';
    end if;
  end if;

  v_problem := public.engage_coupon_problem(v_coupon, v_row.status, v_loc, null);
  select count(*) into v_used from public.coupon_redemptions r where r.coupon_id = v_coupon.id;
  return jsonb_build_object(
    'code', v_code,
    'coupon', jsonb_build_object(
      'id', v_coupon.id, 'name', v_coupon.name, 'kind', v_coupon.kind,
      'discount', jsonb_build_object(
        'kind', v_coupon.discount_kind, 'value', v_coupon.discount_value,
        'minSpend', v_coupon.min_spend),
      'validUntil', v_coupon.valid_until,
      'perCustomer', v_coupon.per_customer),
    'usesLeft', case when v_coupon.kind = 'shared' and v_coupon.usage_limit is not null
                     then greatest(v_coupon.usage_limit - v_used, 0) end,
    -- Shared codes need the customer's member code, so the per-customer limit holds.
    'needsMember', v_coupon.kind = 'shared',
    'problem', case when v_problem is null then null
                    else substr(v_problem, position(': ' in v_problem) + 2) end
  );
end
$$;

-- Redeems a code at a location. Locks the code (single-use) or the coupon (shared) first, so
-- of two simultaneous redemptions one wins and limits hold.
create or replace function public.engage_redeem_coupon(
  p_location uuid, p_code text, p_member_code text
) returns table (redemption_id uuid, coupon_id uuid, coupon_name text, customer_id uuid,
                 redeemed_at timestamptz)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_loc      public.locations%rowtype := public.engage_counter_location(p_location);
  v_user     uuid := public.engage_current_user_id();
  v_code     text := upper(btrim(coalesce(p_code, '')));
  v_member   text := upper(regexp_replace(coalesce(p_member_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_row      public.coupon_codes%rowtype;
  v_coupon   public.coupons%rowtype;
  v_customer public.customers%rowtype;
  v_problem  text;
  v_id       uuid;
  v_at       timestamptz;
begin
  select * into v_row from public.coupon_codes cc
  where cc.organization_id = v_loc.organization_id and cc.code = v_code
  for update;
  if found then
    select * into v_coupon from public.coupons c where c.id = v_row.coupon_id;
  else
    select * into v_coupon from public.coupons c
    where c.organization_id = v_loc.organization_id and c.kind = 'shared' and c.code = v_code
    order by (c.status <> 'ended') desc, c.created_at desc
    limit 1
    for update;
    if not found then
      raise exception 'COUPON_NOT_FOUND: No coupon has that code.' using errcode = 'P0001';
    end if;
  end if;

  if v_member <> '' then
    select * into v_customer from public.customers c
    where c.organization_id = v_loc.organization_id
      and replace(c.member_code, '-', '') = v_member
      and c.status <> 'erased';
    if not found then
      raise exception 'MEMBER_NOT_FOUND: No customer has that member code.' using errcode = 'P0001';
    end if;
    if v_customer.status = 'blocked' then
      raise exception 'CUSTOMER_BLOCKED: This customer can''t take part right now.'
        using errcode = 'P0001';
    end if;
  elsif v_coupon.kind = 'shared' then
    raise exception 'MEMBER_REQUIRED: Enter the customer''s member code to use a shared coupon.'
      using errcode = 'P0001';
  end if;

  v_problem := public.engage_coupon_problem(v_coupon, v_row.status, v_loc, v_customer.id);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'P0001';
  end if;

  insert into public.coupon_redemptions (
    organization_id, coupon_id, code_id, code, customer_id, location_id, redeemed_by
  ) values (
    v_coupon.organization_id, v_coupon.id, v_row.id, v_code, v_customer.id, v_loc.id, v_user
  ) returning id, redeemed_at into v_id, v_at;
  if v_row.id is not null then
    update public.coupon_codes cc set status = 'redeemed' where cc.id = v_row.id;
  end if;

  perform public.engage_emit_event(
    v_coupon.organization_id, 'coupon.redeemed', 'coupon_redemption', v_id, v_customer.id,
    v_coupon.campaign_id, v_loc.id,
    jsonb_build_object('couponId', v_coupon.id, 'kind', v_coupon.kind,
                       'codeLast4', right(v_code, 4), 'redeemedBy', v_user)
  );

  return query select v_id, v_coupon.id, v_coupon.name, v_customer.id, v_at;
end
$$;

-- ---------------------------------------------------------------------------
-- Counter activity: also lists coupon uses (replaces the version in 20261208100000_counter)
-- ---------------------------------------------------------------------------

create or replace function public.engage_counter_activity(p_location uuid)
returns table (
  id text, at timestamptz, kind text, summary text, by_name text,
  location_id uuid, location_name text
)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select * from (
    select 'visit-' || vc.id, vc.decided_at,
           case vc.status when 'confirmed' then 'visit_confirmed' else 'visit_rejected' end,
           case vc.status when 'confirmed' then 'Confirmed a visit for ' else 'Turned down a visit for ' end
             || public.engage_mask_name(cu.display_name) || ' (' || cp.name || ')',
           coalesce(nullif(u.profile ->> 'name', ''), u.email), lo.id, lo.name
    from public.visit_claims vc
    join public.checkpoints cp on cp.organization_id = vc.organization_id and cp.id = vc.checkpoint_id
    join public.locations lo on lo.organization_id = cp.organization_id and lo.id = cp.location_id
    join public.participations p on p.organization_id = vc.organization_id and p.id = vc.participation_id
    join public.customers cu on cu.organization_id = p.organization_id and cu.id = p.customer_id
    left join auth.users u on u.id = vc.decided_by
    where vc.organization_id = public.engage_current_org_id()
      and vc.status in ('confirmed', 'rejected')
      and vc.decided_at > now() - interval '24 hours'
      and (p_location is null or cp.location_id = p_location)
      and public.engage_can_verify_at_location(vc.organization_id, cp.location_id)
    union all
    select 'checkin-' || ci.id, ci.created_at, 'check_in',
           'Checked in ' || public.engage_mask_name(cu.display_name),
           coalesce(nullif(u.profile ->> 'name', ''), u.email), lo.id, lo.name
    from public.check_ins ci
    join public.locations lo on lo.organization_id = ci.organization_id and lo.id = ci.location_id
    join public.customers cu on cu.organization_id = ci.organization_id and cu.id = ci.customer_id
    left join auth.users u on u.id = ci.recorded_by
    where ci.organization_id = public.engage_current_org_id()
      and ci.created_at > now() - interval '24 hours'
      and (p_location is null or ci.location_id = p_location)
      and public.engage_can_verify_at_location(ci.organization_id, ci.location_id)
    union all
    select 'pickup-' || rc.id, rc.redeemed_at, 'redeemed',
           'Handed over ' || r.name || ' to ' || public.engage_mask_name(cu.display_name),
           coalesce(nullif(u.profile ->> 'name', ''), u.email), lo.id, lo.name
    from public.reward_claims rc
    join public.rewards r on r.organization_id = rc.organization_id and r.id = rc.reward_id
    join public.locations lo on lo.organization_id = rc.organization_id and lo.id = rc.redeemed_location_id
    join public.customers cu on cu.organization_id = rc.organization_id and cu.id = rc.customer_id
    left join auth.users u on u.id = rc.redeemed_by
    where rc.organization_id = public.engage_current_org_id()
      and rc.status = 'redeemed'
      and rc.redeemed_at > now() - interval '24 hours'
      and (p_location is null or rc.redeemed_location_id = p_location)
      and public.engage_can_verify_at_location(rc.organization_id, rc.redeemed_location_id)
    union all
    select 'coupon-' || cr.id, cr.redeemed_at, 'coupon_redeemed',
           'Accepted ' || c.name || coalesce(' from ' || public.engage_mask_name(cu.display_name), ''),
           coalesce(nullif(u.profile ->> 'name', ''), u.email), lo.id, lo.name
    from public.coupon_redemptions cr
    join public.coupons c on c.id = cr.coupon_id
    join public.locations lo on lo.organization_id = cr.organization_id and lo.id = cr.location_id
    left join public.customers cu on cu.organization_id = cr.organization_id and cu.id = cr.customer_id
    left join auth.users u on u.id = cr.redeemed_by
    where cr.organization_id = public.engage_current_org_id()
      and cr.redeemed_at > now() - interval '24 hours'
      and (p_location is null or cr.location_id = p_location)
      and public.engage_can_verify_at_location(cr.organization_id, cr.location_id)
  ) t (id, at, kind, summary, by_name, location_id, location_name)
  where public.engage_is_current_org(public.engage_current_org_id())
  order by at desc, id desc
  limit 50
$$;

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------

revoke execute on function
  public.engage_issue_coupon_codes(uuid, integer),
  public.engage_coupon_problem(public.coupons, text, public.locations, uuid),
  public.engage_lookup_coupon(uuid, text),
  public.engage_redeem_coupon(uuid, text, text),
  public.engage_counter_activity(uuid)
from public, anon, authenticated;

grant execute on function
  public.engage_issue_coupon_codes(uuid, integer),
  public.engage_lookup_coupon(uuid, text),
  public.engage_redeem_coupon(uuid, text, text),
  public.engage_counter_activity(uuid)
to engage_app;
