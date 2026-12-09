-- Campaign engines for coupon, scan & win and spin & win campaigns. Loyalty campaigns run on
-- the existing visit engine (one verified visit per location and day, up to
-- rules.maxParticipationsPerCustomer) and need nothing new here.
--
-- Coupon campaigns: coupons linked to the campaign (coupons.campaign_id) are handed out to
-- participants. engage_campaign_coupons gives each participant one code per linked coupon:
-- the shared code, or an unused single-use code taken under a row lock so no code is handed to
-- two people. Redemption stays at the counter (engage_redeem_coupon).
--
-- Instant win (scan_and_win, spin_and_win): every verified visit in the campaign earns one
-- play. engage_play_instant_win spends the oldest unplayed visit and draws on the server: each
-- active prize has a chance in basis points (1-10000, summing to at most 10000), and a prize
-- that has run out (its own quantity or its reward's inventory) counts as a loss rather than
-- passing its chance to the others. A win writes a reward claim at no points cost.
--
-- Additive only: new tables and functions. Nothing is dropped or rewritten.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.campaign_prizes (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  campaign_id      uuid not null,
  reward_id        uuid not null,
  label            text not null,
  -- Chance per play in basis points: 2500 = 25%.
  odds_bp          integer not null,
  -- How many of this prize the campaign gives away. null = only the reward's own inventory.
  quantity         integer,
  awarded          integer not null default 0,
  position         integer not null default 0,
  -- removed: taken off the wheel; kept so past wins still point at it.
  status           text not null default 'active',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint campaign_prizes_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint campaign_prizes_reward_fk foreign key (organization_id, reward_id)
    references public.rewards (organization_id, id) on delete cascade,
  constraint campaign_prizes_label_length check (char_length(label) between 1 and 40),
  constraint campaign_prizes_odds_range check (odds_bp between 1 and 10000),
  constraint campaign_prizes_quantity_positive check (quantity is null or quantity > 0),
  constraint campaign_prizes_awarded_range
    check (awarded >= 0 and (quantity is null or awarded <= quantity)),
  constraint campaign_prizes_status_check check (status in ('active', 'removed')),
  constraint campaign_prizes_org_id_key unique (organization_id, id)
);

create index campaign_prizes_campaign_idx
  on public.campaign_prizes (organization_id, campaign_id, position);

create trigger campaign_prizes_touch before update on public.campaign_prizes
  for each row execute function public.engage_touch_updated_at();

create table public.instant_win_plays (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  campaign_id       uuid not null,
  participation_id  uuid not null,
  customer_id       uuid not null,
  -- The verified visit this play spent. One play per visit.
  visit_id          uuid not null,
  prize_id          uuid,
  reward_claim_id   uuid,
  played_at         timestamptz not null default now(),
  constraint instant_win_plays_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint instant_win_plays_participation_fk foreign key (organization_id, participation_id)
    references public.participations (organization_id, id) on delete cascade,
  constraint instant_win_plays_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint instant_win_plays_visit_fk foreign key (organization_id, visit_id)
    references public.visits (organization_id, id) on delete cascade,
  constraint instant_win_plays_prize_fk foreign key (organization_id, prize_id)
    references public.campaign_prizes (organization_id, id) on delete set null (prize_id),
  constraint instant_win_plays_claim_fk foreign key (organization_id, reward_claim_id)
    references public.reward_claims (organization_id, id) on delete set null (reward_claim_id),
  constraint instant_win_plays_win_shape check ((prize_id is null) = (reward_claim_id is null)),
  constraint instant_win_plays_visit_key unique (visit_id)
);

create index instant_win_plays_campaign_idx
  on public.instant_win_plays (organization_id, campaign_id, played_at desc);
create index instant_win_plays_participation_idx
  on public.instant_win_plays (participation_id, played_at desc);

create table public.campaign_coupon_grants (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  campaign_id       uuid not null,
  coupon_id         uuid not null,
  participation_id  uuid not null,
  customer_id       uuid not null,
  -- Single-use coupons: the code handed out. null for shared codes.
  code_id           uuid,
  code              text not null,
  granted_at        timestamptz not null default now(),
  constraint campaign_coupon_grants_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint campaign_coupon_grants_coupon_fk foreign key (organization_id, coupon_id)
    references public.coupons (organization_id, id) on delete cascade,
  constraint campaign_coupon_grants_participation_fk foreign key (organization_id, participation_id)
    references public.participations (organization_id, id) on delete cascade,
  constraint campaign_coupon_grants_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint campaign_coupon_grants_code_fk foreign key (code_id)
    references public.coupon_codes (id) on delete cascade,
  constraint campaign_coupon_grants_once_key unique (participation_id, coupon_id),
  constraint campaign_coupon_grants_code_key unique (code_id)
);

create index campaign_coupon_grants_campaign_idx
  on public.campaign_coupon_grants (organization_id, campaign_id, granted_at desc);

-- ---------------------------------------------------------------------------
-- Shared helpers (private)
-- ---------------------------------------------------------------------------

-- The caller's active participation in a live campaign of one of p_types, locked. Raises the
-- usual domain errors otherwise.
create or replace function public.engage_live_participation(p_campaign uuid, p_types text[])
returns public.participations
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_user      uuid := public.engage_current_user_id();
  v_campaign  public.campaigns%rowtype;
  v_part      public.participations%rowtype;
begin
  if v_user is null then
    raise exception 'No authenticated user in the request context' using errcode = '42501';
  end if;
  select * into v_campaign from public.campaigns c where c.id = p_campaign;
  if not found or v_campaign.lifecycle in ('draft', 'archived') then
    raise exception 'CAMPAIGN_NOT_FOUND: Campaign not found.' using errcode = 'P0001';
  end if;
  if not (v_campaign.type = any (p_types)) then
    raise exception 'WRONG_CAMPAIGN_TYPE: This campaign doesn''t offer that.' using errcode = 'P0001';
  end if;
  if v_campaign.lifecycle <> 'published'
     or now() < v_campaign.starts_at or now() > v_campaign.ends_at then
    raise exception 'CAMPAIGN_NOT_LIVE: This campaign is not running right now.' using errcode = 'P0001';
  end if;
  select p.* into v_part
  from public.participations p
  join public.customers cu on cu.organization_id = p.organization_id and cu.id = p.customer_id
  where p.campaign_id = p_campaign and cu.user_id = v_user
  for update of p;
  if not found or v_part.status <> 'active' then
    raise exception 'NOT_JOINED: Join the campaign first.' using errcode = 'P0001';
  end if;
  return v_part;
end
$$;

-- ---------------------------------------------------------------------------
-- Coupon campaigns
-- ---------------------------------------------------------------------------

-- Customer: the caller's codes for every active coupon linked to the campaign, handing out
-- codes on first call. Safe to call again: it returns the same codes.
create or replace function public.engage_campaign_coupons(p_campaign uuid)
returns table (
  coupon_id uuid, name text, kind text, code text, discount_kind text, discount_value numeric,
  min_spend numeric, valid_until date, redeemed boolean, sold_out boolean
)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_part    public.participations%rowtype;
  v_coupon  public.coupons%rowtype;
  v_grant   public.campaign_coupon_grants%rowtype;
  v_code    public.coupon_codes%rowtype;
  v_today   date := (now() at time zone public.engage_campaign_timezone(p_campaign))::date;
begin
  v_part := public.engage_live_participation(p_campaign, array['coupon']);

  for v_coupon in
    select * from public.coupons c
    where c.organization_id = v_part.organization_id and c.campaign_id = p_campaign
      and c.status <> 'ended'
    order by c.created_at, c.id
  loop
    select * into v_grant from public.campaign_coupon_grants g
    where g.participation_id = v_part.id and g.coupon_id = v_coupon.id;

    if not found and v_coupon.status = 'active'
       and (v_coupon.valid_until is null or v_coupon.valid_until >= v_today) then
      if v_coupon.kind = 'shared' then
        insert into public.campaign_coupon_grants (
          organization_id, campaign_id, coupon_id, participation_id, customer_id, code
        ) values (
          v_part.organization_id, p_campaign, v_coupon.id, v_part.id, v_part.customer_id,
          v_coupon.code
        ) returning * into v_grant;
      else
        select cc.* into v_code from public.coupon_codes cc
        where cc.coupon_id = v_coupon.id and cc.status = 'issued'
          and not exists (select 1 from public.campaign_coupon_grants g where g.code_id = cc.id)
        order by cc.issued_at, cc.id
        limit 1
        for update skip locked;
        if found then
          insert into public.campaign_coupon_grants (
            organization_id, campaign_id, coupon_id, participation_id, customer_id, code_id, code
          ) values (
            v_part.organization_id, p_campaign, v_coupon.id, v_part.id, v_part.customer_id,
            v_code.id, v_code.code
          ) returning * into v_grant;
        end if;
      end if;
      if v_grant.id is not null then
        perform public.engage_emit_event(
          v_part.organization_id, 'coupon.granted', 'campaign_coupon_grant', v_grant.id,
          v_part.customer_id, p_campaign, null,
          jsonb_build_object('couponId', v_coupon.id, 'kind', v_coupon.kind)
        );
      end if;
    end if;

    -- Paused or expired coupons the caller never received aren't shown.
    if v_grant.id is null and v_coupon.status <> 'active' then
      continue;
    end if;

    return query select
      v_coupon.id, v_coupon.name, v_coupon.kind, v_grant.code, v_coupon.discount_kind,
      v_coupon.discount_value, v_coupon.min_spend, v_coupon.valid_until,
      case
        when v_grant.id is null then false
        when v_grant.code_id is not null then exists (
          select 1 from public.coupon_redemptions r where r.code_id = v_grant.code_id)
        else (select count(*) from public.coupon_redemptions r
              where r.coupon_id = v_coupon.id and r.customer_id = v_part.customer_id)
             >= v_coupon.per_customer
      end,
      v_grant.id is null;
    v_grant := null;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Instant win
-- ---------------------------------------------------------------------------

-- Customer: plays left, recent plays and the prizes on offer (labels only, no odds).
create or replace function public.engage_my_instant_win(p_campaign uuid)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_part public.participations%rowtype;
begin
  v_part := public.engage_live_participation(p_campaign, array['scan_and_win', 'spin_and_win']);
  return jsonb_build_object(
    'playsLeft', (
      select count(*)::int from public.visits v
      where v.participation_id = v_part.id
        and not exists (select 1 from public.instant_win_plays p where p.visit_id = v.id)
    ),
    'prizes', coalesce((
      select jsonb_agg(jsonb_build_object('id', pr.id, 'label', pr.label)
                       order by pr.position, pr.id)
      from public.campaign_prizes pr
      where pr.campaign_id = p_campaign and pr.status = 'active'
    ), '[]'::jsonb),
    'plays', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'playedAt', p.played_at, 'won', p.prize_id is not null,
               'prize', case when pr.id is not null
                             then jsonb_build_object('id', pr.id, 'label', pr.label) end,
               'claimId', p.reward_claim_id)
             order by p.played_at desc)
      from (select * from public.instant_win_plays ip
            where ip.participation_id = v_part.id
            order by ip.played_at desc limit 50) p
      left join public.campaign_prizes pr on pr.id = p.prize_id
    ), '[]'::jsonb)
  );
end
$$;

-- Customer: spend one play and draw. Returns the result and, on a win, the reward claim.
create or replace function public.engage_play_instant_win(p_campaign uuid)
returns table (
  play_id uuid, won boolean, prize_id uuid, prize_label text, reward_id uuid, reward_name text,
  claim_id uuid, claim_status text, staff_code text, expires_at timestamptz, plays_left integer
)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_part      public.participations%rowtype;
  v_visit     uuid;
  v_roll      integer := floor(random() * 10000)::int;
  v_cum       integer := 0;
  v_prize     public.campaign_prizes%rowtype;
  v_won       public.campaign_prizes%rowtype;
  v_reward    public.rewards%rowtype;
  v_claim     public.reward_claims%rowtype;
  v_play      uuid;
  v_code      text;
  v_attempt   integer := 0;
  v_alphabet  constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_today     date := (now() at time zone 'UTC')::date;
  v_left      integer;
begin
  v_part := public.engage_live_participation(p_campaign, array['scan_and_win', 'spin_and_win']);

  -- The participation row is locked, so concurrent plays by the same person queue here.
  select v.id into v_visit from public.visits v
  where v.participation_id = v_part.id
    and not exists (select 1 from public.instant_win_plays p where p.visit_id = v.id)
  order by v.verified_at, v.id
  limit 1;
  if v_visit is null then
    raise exception 'NO_PLAYS_LEFT: Verify a visit to earn a play.' using errcode = 'P0001';
  end if;

  -- Walk the prize table in order; the roll lands in one prize's band or in the losing rest.
  for v_prize in
    select * from public.campaign_prizes pr
    where pr.campaign_id = p_campaign and pr.status = 'active'
    order by pr.position, pr.id
  loop
    v_cum := v_cum + v_prize.odds_bp;
    if v_roll < v_cum then
      v_won := v_prize;
      exit;
    end if;
  end loop;

  if v_won.id is not null then
    -- Lock and re-check stock: the prize's own quantity and the reward behind it.
    select * into v_won from public.campaign_prizes pr where pr.id = v_won.id for update;
    select * into v_reward from public.rewards r where r.id = v_won.reward_id for update;
    if (v_won.quantity is not null and v_won.awarded >= v_won.quantity)
       or v_reward.status <> 'active'
       or (v_reward.inventory_total is not null
           and v_reward.inventory_used >= v_reward.inventory_total)
       or v_today < coalesce(v_reward.valid_from, v_today)
       or v_today > coalesce(v_reward.valid_until, v_today) then
      v_won := null;
    end if;
  end if;

  if v_won.id is not null then
    loop
      v_attempt := v_attempt + 1;
      v_code := '';
      for i in 1..6 loop
        v_code := v_code || substr(v_alphabet, 1 + floor(random() * 32)::int, 1);
      end loop;
      begin
        insert into public.reward_claims (
          organization_id, reward_id, customer_id, points_spent, staff_code, expires_at
        ) values (
          v_part.organization_id, v_reward.id, v_part.customer_id, 0, v_code,
          now() + make_interval(days => v_reward.claim_valid_days)
        ) returning * into v_claim;
        exit;
      exception when unique_violation then
        if v_attempt >= 10 then raise; end if;
      end;
    end loop;

    update public.rewards r set inventory_used = r.inventory_used + 1 where r.id = v_reward.id;
    update public.campaign_prizes pr set awarded = pr.awarded + 1 where pr.id = v_won.id;

    if v_reward.type = 'points' then
      update public.reward_claims rc
      set status = 'redeemed', redeemed_at = now(), method = 'automatic'
      where rc.id = v_claim.id
      returning * into v_claim;
      perform public.engage_post_points(
        v_part.organization_id, v_part.customer_id, v_reward.points_amount, 'points_reward',
        'Prize: ' || v_reward.name, v_claim.id, p_campaign, 'points_reward:' || v_claim.id
      );
    end if;
  end if;

  insert into public.instant_win_plays (
    organization_id, campaign_id, participation_id, customer_id, visit_id, prize_id,
    reward_claim_id
  ) values (
    v_part.organization_id, p_campaign, v_part.id, v_part.customer_id, v_visit, v_won.id,
    v_claim.id
  ) returning id into v_play;

  perform public.engage_emit_event(
    v_part.organization_id, 'instant_win.played', 'instant_win_play', v_play,
    v_part.customer_id, p_campaign, null,
    jsonb_build_object('won', v_won.id is not null, 'prizeId', v_won.id, 'visitId', v_visit)
  );
  if v_claim.id is not null then
    perform public.engage_emit_event(
      v_part.organization_id, 'reward.claimed', 'reward_claim', v_claim.id,
      v_part.customer_id, p_campaign, null,
      jsonb_build_object('rewardId', v_reward.id, 'pointsSpent', 0, 'type', v_reward.type,
        'source', 'instant_win')
    );
    if v_claim.status = 'redeemed' then
      perform public.engage_emit_event(
        v_part.organization_id, 'reward.redeemed', 'reward_claim', v_claim.id,
        v_part.customer_id, p_campaign, null,
        jsonb_build_object('rewardId', v_reward.id, 'method', 'automatic')
      );
    end if;
  end if;

  select count(*)::int into v_left from public.visits v
  where v.participation_id = v_part.id
    and not exists (select 1 from public.instant_win_plays p where p.visit_id = v.id);

  return query select v_play, v_won.id is not null, v_won.id, v_won.label, v_reward.id,
    case when v_won.id is not null then v_reward.name end, v_claim.id, v_claim.status,
    case when v_claim.status = 'claimed' then v_claim.staff_code end, v_claim.expires_at, v_left;
end
$$;

-- ---------------------------------------------------------------------------
-- Grants and row-level security
-- ---------------------------------------------------------------------------

revoke all on public.campaign_prizes, public.instant_win_plays, public.campaign_coupon_grants
  from public, anon, authenticated;

-- Prizes are managed by the API under campaigns.manage; plays and grants only through the
-- functions above.
grant select, insert on public.campaign_prizes to engage_app;
grant update (label, odds_bp, quantity, position, status, reward_id)
  on public.campaign_prizes to engage_app;
grant select on public.instant_win_plays, public.campaign_coupon_grants to engage_app;

alter table public.campaign_prizes enable row level security;
alter table public.instant_win_plays enable row level security;
alter table public.campaign_coupon_grants enable row level security;

create policy campaign_prizes_select on public.campaign_prizes for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy campaign_prizes_insert on public.campaign_prizes for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));
create policy campaign_prizes_update on public.campaign_prizes for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));

create policy instant_win_plays_select on public.instant_win_plays for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy campaign_coupon_grants_select on public.campaign_coupon_grants
  for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_can_read_rewards(organization_id));

revoke execute on function
  public.engage_live_participation(uuid, text[]),
  public.engage_campaign_coupons(uuid),
  public.engage_my_instant_win(uuid),
  public.engage_play_instant_win(uuid)
from public, anon, authenticated;

grant execute on function
  public.engage_campaign_coupons(uuid),
  public.engage_my_instant_win(uuid),
  public.engage_play_instant_win(uuid)
to engage_app;
