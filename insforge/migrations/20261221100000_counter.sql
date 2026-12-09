-- The counter (core loop, part 3): member codes and check-ins, a reason when staff turn a
-- visit request down, and the staff views of the visit queue and recent counter activity.
-- Adds columns, a table and functions only; nothing is dropped or rewritten.

-- ---------------------------------------------------------------------------
-- A reason when staff turn a visit request down, shown to the customer
-- ---------------------------------------------------------------------------

alter table public.visit_claims
  add column decision_reason text,
  add constraint visit_claims_decision_reason_length
    check (decision_reason is null or char_length(decision_reason) between 3 and 200);

-- Called right after engage_decide_visit_claim, in the same transaction, by the same person.
create or replace function public.engage_set_visit_claim_reason(p_claim uuid, p_reason text)
returns void
language sql volatile security definer set search_path = pg_catalog, public, pg_temp
as $$
  update public.visit_claims vc
  set decision_reason = p_reason
  where vc.id = p_claim
    and vc.status = 'rejected'
    and vc.decision_reason is null
    and vc.decided_by = public.engage_current_user_id()
    and public.engage_is_current_org(vc.organization_id)
$$;

-- ---------------------------------------------------------------------------
-- Member codes: what a customer shows at the counter to check in ("M-7KQ2HX")
-- ---------------------------------------------------------------------------

create or replace function public.engage_new_member_code() returns text
language plpgsql volatile set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes    bytea := uuid_send(gen_random_uuid());
  v_code     text := 'M-';
begin
  for i in 0..5 loop
    v_code := v_code || substr(v_alphabet, 1 + (get_byte(v_bytes, i) % 32), 1);
  end loop;
  return v_code;
end
$$;

alter table public.customers add column member_code text;
update public.customers set member_code = public.engage_new_member_code() where member_code is null;
alter table public.customers
  alter column member_code set default public.engage_new_member_code(),
  alter column member_code set not null,
  add constraint customers_member_code_format check (member_code ~ '^M-[A-HJ-NP-Z2-9]{6}$');
create unique index customers_org_member_code_key on public.customers (organization_id, member_code);

-- ---------------------------------------------------------------------------
-- Check-ins: a staff-recorded visit to a location, once per customer per day
-- ---------------------------------------------------------------------------

create table public.check_ins (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  customer_id     uuid not null,
  location_id     uuid not null,
  -- The day in the location's time zone.
  check_in_date   date not null,
  recorded_by     uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  constraint check_ins_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint check_ins_location_fk foreign key (organization_id, location_id)
    references public.locations (organization_id, id) on delete cascade,
  constraint check_ins_once_a_day unique (organization_id, customer_id, location_id, check_in_date)
);
create index check_ins_org_location_idx
  on public.check_ins (organization_id, location_id, created_at desc);
create index check_ins_org_customer_idx
  on public.check_ins (organization_id, customer_id, created_at desc);

alter table public.check_ins enable row level security;
revoke all on public.check_ins from public, anon, authenticated;
grant select on public.check_ins to engage_app;

-- Written only by engage_counter_check_in.
create policy check_ins_select on public.check_ins for select to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'customers.read')
      or public.engage_can_verify_at_location(organization_id, location_id)
      or public.engage_is_own_customer(organization_id, customer_id)
    )
  );

-- ---------------------------------------------------------------------------
-- Counter functions. Staff at a location need visits.verify org-wide or a role at the
-- business that owns the location; they never need customers.read.
-- ---------------------------------------------------------------------------

-- The location row, when the caller may work its counter. Raises otherwise.
create or replace function public.engage_counter_location(p_location uuid)
returns public.locations
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid := public.engage_current_org_id();
  v_loc public.locations%rowtype;
begin
  select * into v_loc from public.locations l
  where l.id = p_location and l.organization_id = v_org;
  if not found or public.engage_current_user_id() is null
     or not public.engage_is_current_org(v_org)
     or not public.engage_can_verify_at_location(v_org, p_location) then
    raise exception 'LOCATION_NOT_ALLOWED: You can''t work the counter at this location.'
      using errcode = 'P0001';
  end if;
  return v_loc;
end
$$;

-- The customer behind a member code, as staff at the counter see them.
create or replace function public.engage_counter_member(p_location uuid, p_code text)
returns table (
  customer_id uuid, label text, member_code text, points integer, verified_visits integer,
  last_active_at timestamptz, checked_in_today boolean
)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_loc  public.locations%rowtype := public.engage_counter_location(p_location);
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_cust public.customers%rowtype;
begin
  select * into v_cust from public.customers c
  where c.organization_id = v_loc.organization_id
    and replace(c.member_code, '-', '') = v_code
    and c.status <> 'erased';
  if not found then
    raise exception 'MEMBER_NOT_FOUND: No customer has that member code.' using errcode = 'P0001';
  end if;
  if v_cust.status = 'blocked' then
    raise exception 'CUSTOMER_BLOCKED: This customer can''t take part right now.'
      using errcode = 'P0001';
  end if;

  return query
  select v_cust.id,
         public.engage_mask_name(v_cust.display_name),
         v_cust.member_code,
         w.balance,
         (select count(*)::int from public.visits vi
          where vi.organization_id = v_cust.organization_id and vi.customer_id = v_cust.id),
         greatest(
           v_cust.created_at,
           (select max(pl.created_at) from public.point_ledger pl
            where pl.organization_id = v_cust.organization_id and pl.customer_id = v_cust.id),
           (select max(vi.verified_at) from public.visits vi
            where vi.organization_id = v_cust.organization_id and vi.customer_id = v_cust.id),
           (select max(ci.created_at) from public.check_ins ci
            where ci.organization_id = v_cust.organization_id and ci.customer_id = v_cust.id)
         ),
         exists (
           select 1 from public.check_ins ci
           where ci.organization_id = v_cust.organization_id and ci.customer_id = v_cust.id
             and ci.location_id = v_loc.id
             and ci.check_in_date = (now() at time zone v_loc.timezone)::date
         )
  from (select 1) one
  left join public.point_wallets w
    on w.organization_id = v_cust.organization_id and w.customer_id = v_cust.id;
end
$$;

-- Records a check-in. One per customer, per location, per day (the location's day).
create or replace function public.engage_counter_check_in(p_location uuid, p_code text)
returns table (check_in_id uuid, customer_id uuid, label text)
language plpgsql volatile security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_loc   public.locations%rowtype := public.engage_counter_location(p_location);
  v_user  uuid := public.engage_current_user_id();
  v_who   record;
  v_id    uuid;
begin
  select * into v_who from public.engage_counter_member(p_location, p_code);
  insert into public.check_ins (organization_id, customer_id, location_id, check_in_date, recorded_by)
  values (v_loc.organization_id, v_who.customer_id, v_loc.id,
          (now() at time zone v_loc.timezone)::date, v_user)
  on conflict on constraint check_ins_once_a_day do nothing
  returning id into v_id;
  if v_id is null then
    raise exception 'ALREADY_CHECKED_IN: % already checked in here today.', v_who.label
      using errcode = 'P0001';
  end if;

  insert into public.audit_logs (organization_id, actor_user_id, action, target_type, target_id, metadata)
  values (v_loc.organization_id, v_user, 'check_in.recorded', 'customer', v_who.customer_id,
          jsonb_build_object('locationId', v_loc.id, 'checkInId', v_id));
  perform public.engage_emit_event(
    v_loc.organization_id, 'check_in.recorded', 'check_in', v_id,
    v_who.customer_id, null, v_loc.id, '{}'::jsonb
  );
  return query select v_id, v_who.customer_id, v_who.label;
end
$$;

-- Visit requests at the counter: waiting ones, and ones decided in the last 12 hours.
-- p_location null = every location the caller may verify at.
create or replace function public.engage_counter_visit_queue(p_location uuid)
returns table (
  id uuid, short_code text, customer_id uuid, customer_label text,
  campaign_id uuid, campaign_name text, checkpoint_name text,
  location_id uuid, location_name text, requested_at timestamptz, status text,
  decided_at timestamptz, decided_by text, reason text
)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select vc.id, vc.short_code, cu.id, public.engage_mask_name(cu.display_name),
         ca.id, ca.name, cp.name, lo.id, lo.name, vc.created_at,
         vc.status, vc.decided_at,
         coalesce(nullif(u.profile ->> 'name', ''), u.email),
         vc.decision_reason
  from public.visit_claims vc
  join public.checkpoints cp on cp.organization_id = vc.organization_id and cp.id = vc.checkpoint_id
  join public.campaigns ca on ca.organization_id = cp.organization_id and ca.id = cp.campaign_id
  join public.locations lo on lo.organization_id = cp.organization_id and lo.id = cp.location_id
  join public.participations p on p.organization_id = vc.organization_id and p.id = vc.participation_id
  join public.customers cu on cu.organization_id = p.organization_id and cu.id = p.customer_id
  left join auth.users u on u.id = vc.decided_by
  where vc.organization_id = public.engage_current_org_id()
    and public.engage_is_current_org(vc.organization_id)
    and (p_location is null or cp.location_id = p_location)
    and public.engage_can_verify_at_location(vc.organization_id, cp.location_id)
    and (
      (vc.status = 'pending' and vc.expires_at > now())
      or (vc.status in ('confirmed', 'rejected') and vc.decided_at > now() - interval '12 hours')
    )
  order by (vc.status = 'pending') desc, vc.created_at desc
  limit 100
$$;

-- What happened at the counter in the last 24 hours, newest first.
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
  ) t (id, at, kind, summary, by_name, location_id, location_name)
  where public.engage_is_current_org(public.engage_current_org_id())
  order by at desc, id desc
  limit 50
$$;

-- A reward claim looked up at the counter (by id, or by the staff code in any state), with
-- everything the screen shows, so staff can be told why a code can't be used.
create or replace function public.engage_counter_pickup(p_claim uuid, p_code text)
returns table (
  claim_id uuid, reward_id uuid, reward_name text, reward_type text,
  customer_id uuid, customer_label text, status text, points_spent integer,
  claimed_at timestamptz, expires_at timestamptz, redeemed_at timestamptz,
  location_id uuid, location_name text, verified_by text, method text, cancelled_reason text,
  redeem_at jsonb
)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select rc.id, r.id, r.name, r.type, cu.id, public.engage_mask_name(cu.display_name),
         case when rc.status = 'claimed' and rc.expires_at <= now() then 'expired' else rc.status end,
         rc.points_spent, rc.claimed_at, rc.expires_at, rc.redeemed_at,
         lo.id, lo.name, coalesce(nullif(u.profile ->> 'name', ''), u.email),
         rc.method, rc.cancelled_reason,
         coalesce((
           select jsonb_agg(jsonb_build_object('id', l2.id, 'name', l2.name) order by l2.name)
           from public.reward_locations rl
           join public.locations l2 on l2.organization_id = rl.organization_id and l2.id = rl.location_id
           where rl.reward_id = r.id
         ), '[]'::jsonb)
  from public.reward_claims rc
  join public.rewards r on r.organization_id = rc.organization_id and r.id = rc.reward_id
  join public.customers cu on cu.organization_id = rc.organization_id and cu.id = rc.customer_id
  left join public.locations lo
    on lo.organization_id = rc.organization_id and lo.id = rc.redeemed_location_id
  left join auth.users u on u.id = rc.redeemed_by
  where public.engage_is_current_org(rc.organization_id)
    and (public.engage_has_org_permission(rc.organization_id, 'redemptions.verify')
      or public.engage_is_business_member_of_org(rc.organization_id))
    and (
      (p_claim is not null and rc.id = p_claim)
      or (p_claim is null
          and rc.staff_code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')))
    )
  -- An open claim wins over older ones that reused the code.
  order by (rc.status = 'claimed') desc, rc.claimed_at desc
  limit 1
$$;

revoke execute on function
  public.engage_set_visit_claim_reason(uuid, text),
  public.engage_new_member_code(),
  public.engage_counter_location(uuid),
  public.engage_counter_member(uuid, text),
  public.engage_counter_check_in(uuid, text),
  public.engage_counter_visit_queue(uuid),
  public.engage_counter_activity(uuid),
  public.engage_counter_pickup(uuid, text)
from public, anon, authenticated;

grant execute on function
  public.engage_set_visit_claim_reason(uuid, text),
  public.engage_new_member_code(),
  public.engage_counter_member(uuid, text),
  public.engage_counter_check_in(uuid, text),
  public.engage_counter_visit_queue(uuid),
  public.engage_counter_activity(uuid),
  public.engage_counter_pickup(uuid, text)
to engage_app;
