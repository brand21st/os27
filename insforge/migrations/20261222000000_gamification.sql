-- Gamification: XP, levels and achievements.
--
-- XP is separate from spendable loyalty points and only ever goes up. It is earned from verified
-- visits and completed challenges at the rates the organisation sets, and from achievement
-- bonuses. Hunt checkpoints, finished hunts and contest entries have no source tables yet, so
-- their rates must stay at 0 (XP_SOURCE_NOT_AVAILABLE) and achievements can't count them
-- (CRITERION_NOT_AVAILABLE).
--
-- XP is awarded by the database in the same transaction as the activity that earned it, once
-- per activity (xp_ledger.ref_key). The daily cap, in the organisation's time zone, limits XP
-- from activities; achievement bonuses aren't capped. XP counts from when the levels are first
-- saved; achievements look at all past activity.
--
-- Levels are thresholds on total XP. Reaching a level records it once per person and, when the
-- level has a perk, issues that reward as a free claim (if active, in stock and within the
-- person's limit). Saving the levels re-levels everyone from their XP straight away.
--
-- Achievements are earned when a person's count (verified visits, businesses visited,
-- challenges completed, longest daily visit streak) reaches the target. Creating or restoring
-- one awards it to everyone who already qualifies. Once anyone has earned it, what it takes is
-- frozen (ACHIEVEMENT_LOCKED) and it can only be retired, not deleted (ACHIEVEMENT_EARNED).
--
-- Staff with campaigns.read see the settings and achievements; campaigns.manage changes them.
-- Per-person XP is only exposed as counts to staff and to the person themself.
--
-- Adds tables, functions and triggers. Nothing is dropped and no data is rewritten.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create or replace function public.engage_game_rules_valid(p_rules jsonb) returns boolean
language sql immutable set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_typeof(p_rules) = 'object'
    and (select count(*) from jsonb_object_keys(p_rules)) = 5
    and (select bool_and(
           k in ('verified_visit', 'checkpoint', 'hunt_completed', 'challenge_completed',
                 'contest_entry')
           and jsonb_typeof(p_rules -> k) = 'number'
           and (p_rules ->> k) ~ '^\d+$'
           and (p_rules ->> k)::numeric between 0 and 1000)
         from jsonb_object_keys(p_rules) k)
$$;

create table public.game_settings (
  organization_id  uuid primary key references public.organizations (id) on delete cascade,
  xp_rules         jsonb not null,
  daily_cap        integer,
  updated_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint game_settings_rules check (public.engage_game_rules_valid(xp_rules)),
  constraint game_settings_cap check (daily_cap is null or daily_cap between 10 and 100000)
);
create trigger game_settings_touch before update on public.game_settings
for each row execute function public.engage_touch_updated_at();

create table public.game_levels (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  position         smallint not null,
  name             text not null,
  xp               integer not null,
  perk_reward_id   uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint game_levels_org_id_key unique (organization_id, id),
  constraint game_levels_position_key unique (organization_id, position)
    deferrable initially deferred,
  constraint game_levels_perk_fk foreign key (organization_id, perk_reward_id)
    references public.rewards (organization_id, id),
  constraint game_levels_position_range check (position between 0 and 9),
  constraint game_levels_name_length check (char_length(name) between 2 and 30),
  constraint game_levels_xp_range check (xp between 0 and 1000000),
  constraint game_levels_first_at_zero check (position <> 0 or xp = 0)
);
create trigger game_levels_touch before update on public.game_levels
for each row execute function public.engage_touch_updated_at();

-- Running XP total per person, locked while XP is added so the daily cap holds.
create table public.game_players (
  organization_id  uuid not null,
  customer_id      uuid not null,
  xp               integer not null default 0,
  updated_at       timestamptz not null default now(),
  primary key (organization_id, customer_id),
  constraint game_players_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint game_players_xp check (xp >= 0)
);
create index game_players_xp_idx on public.game_players (organization_id, xp);

create table public.xp_ledger (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  customer_id      uuid not null,
  source           text not null,
  xp               integer not null,
  -- What the activity was worth before the daily cap.
  requested        integer not null,
  -- One entry per activity, e.g. 'visit:<id>'.
  ref_key          text not null,
  -- The day in the organisation's time zone, for the daily cap.
  earned_on        date not null,
  created_at       timestamptz not null default now(),
  constraint xp_ledger_ref_key unique (organization_id, ref_key),
  constraint xp_ledger_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint xp_ledger_source_check check (source in (
    'verified_visit', 'checkpoint', 'hunt_completed', 'challenge_completed', 'contest_entry',
    'achievement'
  )),
  constraint xp_ledger_xp check (xp > 0 and requested >= xp)
);
create index xp_ledger_day_idx on public.xp_ledger (organization_id, customer_id, earned_on);

create table public.game_level_unlocks (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  customer_id      uuid not null,
  level_id         uuid,
  -- Kept in case the level is later removed.
  level_name       text not null,
  reward_claim_id  uuid references public.reward_claims (id) on delete set null,
  reward_note      text,
  unlocked_at      timestamptz not null default now(),
  constraint game_level_unlocks_once unique (level_id, customer_id),
  constraint game_level_unlocks_level_fk foreign key (level_id)
    references public.game_levels (id) on delete set null,
  constraint game_level_unlocks_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint game_level_unlocks_reward_note check (
    reward_note is null or reward_note in ('unavailable', 'out_of_stock', 'limit_reached')
  )
);
create index game_level_unlocks_customer on public.game_level_unlocks (organization_id, customer_id);

create table public.achievements (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  name             text not null,
  description      text not null,
  icon             text not null,
  criterion        text not null,
  threshold        integer not null,
  xp               integer not null default 0,
  secret           boolean not null default false,
  status           text not null default 'active',
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  retired_at       timestamptz,
  constraint achievements_org_id_key unique (organization_id, id),
  constraint achievements_name_length check (char_length(name) between 3 and 40),
  constraint achievements_description_length check (char_length(description) between 5 and 140),
  constraint achievements_icon_check check (icon in (
    'trophy', 'star', 'map', 'footprints', 'flame', 'coffee', 'compass', 'crown'
  )),
  constraint achievements_criterion_check check (criterion in (
    'visits', 'distinct_businesses', 'checkpoints', 'hunts_completed', 'challenges_completed',
    'streak_days'
  )),
  constraint achievements_threshold_range check (threshold between 1 and 1000),
  constraint achievements_xp_range check (xp between 0 and 5000),
  constraint achievements_status_check check (status in ('active', 'retired')),
  constraint achievements_retired_shape check ((status = 'retired') = (retired_at is not null))
);
create unique index achievements_name_key on public.achievements (organization_id, lower(name));
create index achievements_org_idx on public.achievements (organization_id, created_at desc);
create trigger achievements_touch before update on public.achievements
for each row execute function public.engage_touch_updated_at();

create table public.achievement_awards (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  achievement_id   uuid not null,
  customer_id      uuid not null,
  xp_awarded       integer not null default 0,
  earned_at        timestamptz not null default now(),
  constraint achievement_awards_once unique (achievement_id, customer_id),
  constraint achievement_awards_achievement_fk foreign key (organization_id, achievement_id)
    references public.achievements (organization_id, id),
  constraint achievement_awards_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint achievement_awards_xp check (xp_awarded >= 0)
);
create index achievement_awards_customer on public.achievement_awards (organization_id, customer_id);

-- ---------------------------------------------------------------------------
-- Internals (no grants)
-- ---------------------------------------------------------------------------

-- Issues a reward as a free claim if it is active, in stock and within the person's limit.
-- Returns the claim, or a note saying why not.
create or replace function public.engage_game_issue_reward(
  p_org uuid, p_reward uuid, p_customer uuid, p_meta jsonb,
  out claim_id uuid, out note text
)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_reward   public.rewards%rowtype;
  v_claim    public.reward_claims%rowtype;
  v_used     integer;
  v_code     text;
  v_attempt  integer := 0;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_today    date := (now() at time zone 'UTC')::date;
begin
  select * into v_reward from public.rewards r
  where r.organization_id = p_org and r.id = p_reward
  for update;
  if not found then
    note := 'unavailable';
    return;
  end if;
  select count(*) into v_used from public.reward_claims rc
  where rc.reward_id = v_reward.id and rc.customer_id = p_customer
    and rc.status in ('reserved', 'claimed', 'redeemed', 'expired');
  if v_reward.status <> 'active'
     or v_today < coalesce(v_reward.valid_from, v_today)
     or v_today > coalesce(v_reward.valid_until, v_today) then
    note := 'unavailable';
    return;
  elsif v_reward.inventory_total is not null
        and v_reward.inventory_used >= v_reward.inventory_total then
    note := 'out_of_stock';
    return;
  elsif v_used >= v_reward.per_customer_limit then
    note := 'limit_reached';
    return;
  end if;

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
        v_reward.organization_id, v_reward.id, p_customer, 0, v_code,
        now() + make_interval(days => v_reward.claim_valid_days)
      ) returning * into v_claim;
      exit;
    exception when unique_violation then
      if v_attempt >= 10 then raise; end if;
    end;
  end loop;
  update public.rewards r set inventory_used = r.inventory_used + 1 where r.id = v_reward.id;
  if v_reward.type = 'points' then
    update public.reward_claims rc
    set status = 'redeemed', redeemed_at = now(), method = 'automatic'
    where rc.id = v_claim.id
    returning * into v_claim;
    perform public.engage_post_points(
      v_reward.organization_id, p_customer, v_reward.points_amount, 'points_reward',
      'Reward: ' || v_reward.name, v_claim.id, null, 'points_reward:' || v_claim.id
    );
  end if;
  perform public.engage_emit_event(
    v_reward.organization_id, 'reward.claimed', 'reward_claim', v_claim.id,
    p_customer, null, null,
    jsonb_build_object('rewardId', v_reward.id, 'pointsSpent', 0, 'type', v_reward.type)
      || coalesce(p_meta, '{}'::jsonb)
  );
  if v_claim.status = 'redeemed' then
    perform public.engage_emit_event(
      v_reward.organization_id, 'reward.redeemed', 'reward_claim', v_claim.id,
      p_customer, null, null,
      jsonb_build_object('rewardId', v_reward.id, 'method', 'automatic')
    );
  end if;
  claim_id := v_claim.id;
end
$$;

-- Records every level a person's XP has reached and hands out level perks, once each.
create or replace function public.engage_game_unlock_levels(p_org uuid, p_customer uuid, p_xp integer)
returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_level   public.game_levels%rowtype;
  v_unlock  public.game_level_unlocks%rowtype;
  v_claim   uuid;
  v_note    text;
begin
  for v_level in
    select l.* from public.game_levels l
    where l.organization_id = p_org and l.xp <= p_xp
      and not exists (select 1 from public.game_level_unlocks u
                      where u.level_id = l.id and u.customer_id = p_customer)
    order by l.position
  loop
    insert into public.game_level_unlocks (organization_id, customer_id, level_id, level_name)
    values (p_org, p_customer, v_level.id, v_level.name)
    on conflict (level_id, customer_id) do nothing
    returning * into v_unlock;
    continue when not found;
    v_claim := null;
    v_note := null;
    if v_level.perk_reward_id is not null then
      select r.claim_id, r.note into v_claim, v_note from public.engage_game_issue_reward(
        p_org, v_level.perk_reward_id, p_customer,
        jsonb_build_object('levelId', v_level.id, 'levelUnlockId', v_unlock.id)
      ) r;
      update public.game_level_unlocks u
      set reward_claim_id = v_claim, reward_note = v_note
      where u.id = v_unlock.id;
    end if;
    perform public.engage_emit_event(
      p_org, 'game.level_reached', 'game_level_unlock', v_unlock.id, p_customer, null, null,
      jsonb_build_object('levelId', v_level.id, 'level', v_level.name, 'xp', p_xp,
                         'rewardClaimId', v_claim)
    );
  end loop;
end
$$;

-- Adds XP for one activity, at most once per ref_key, within the daily cap for activities.
-- Returns the XP actually added.
create or replace function public.engage_game_grant(
  p_org uuid, p_customer uuid, p_source text, p_ref text, p_xp integer
) returns integer
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_today  date := public.engage_challenge_today(p_org);
  v_cap    integer;
  v_used   integer;
  v_give   integer := p_xp;
  v_total  integer;
begin
  if coalesce(p_xp, 0) <= 0 then
    return 0;
  end if;
  insert into public.game_players (organization_id, customer_id) values (p_org, p_customer)
  on conflict do nothing;
  perform 1 from public.game_players gp
  where gp.organization_id = p_org and gp.customer_id = p_customer
  for update;
  if exists (select 1 from public.xp_ledger x where x.organization_id = p_org and x.ref_key = p_ref) then
    return 0;
  end if;
  if p_source <> 'achievement' then
    select s.daily_cap into v_cap from public.game_settings s where s.organization_id = p_org;
    if v_cap is not null then
      select coalesce(sum(x.xp), 0) into v_used from public.xp_ledger x
      where x.organization_id = p_org and x.customer_id = p_customer
        and x.earned_on = v_today and x.source <> 'achievement';
      v_give := least(p_xp, greatest(v_cap - v_used, 0));
    end if;
  end if;
  if v_give <= 0 then
    return 0;
  end if;
  insert into public.xp_ledger (organization_id, customer_id, source, xp, requested, ref_key, earned_on)
  values (p_org, p_customer, p_source, v_give, p_xp, p_ref, v_today);
  update public.game_players gp set xp = gp.xp + v_give, updated_at = now()
  where gp.organization_id = p_org and gp.customer_id = p_customer
  returning gp.xp into v_total;
  perform public.engage_game_unlock_levels(p_org, p_customer, v_total);
  return v_give;
end
$$;

-- XP an activity is worth under the organisation's rules (0 when gamification isn't set up).
create or replace function public.engage_game_rate(p_org uuid, p_source text) returns integer
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select coalesce((select (s.xp_rules ->> p_source)::int from public.game_settings s
                   where s.organization_id = p_org), 0)
$$;

-- Everyone's count for one achievement criterion. Hunts and checkpoints aren't recorded yet.
create or replace function public.engage_game_metric_all(p_org uuid, p_criterion text)
returns table (customer_id uuid, value integer)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if p_criterion = 'visits' then
    return query select v.customer_id, count(*)::int from public.visits v
      where v.organization_id = p_org group by v.customer_id;
  elsif p_criterion = 'distinct_businesses' then
    return query select v.customer_id, count(distinct l.business_id)::int from public.visits v
      join public.locations l on l.organization_id = v.organization_id and l.id = v.location_id
      where v.organization_id = p_org group by v.customer_id;
  elsif p_criterion = 'challenges_completed' then
    return query select cc.customer_id, count(*)::int from public.challenge_completions cc
      where cc.organization_id = p_org group by cc.customer_id;
  elsif p_criterion = 'streak_days' then
    -- Longest run of consecutive days with a verified visit.
    return query
      select r.customer_id, max(r.n)::int from (
        select d.customer_id, count(*) as n from (
          select x.customer_id, x.visit_date,
            x.visit_date - (row_number() over (partition by x.customer_id order by x.visit_date))::int as grp
          from (select distinct v.customer_id, v.visit_date from public.visits v
                where v.organization_id = p_org) x
        ) d group by d.customer_id, d.grp
      ) r group by r.customer_id;
  end if;
end
$$;

-- One person's count for one criterion.
create or replace function public.engage_game_metric(p_org uuid, p_customer uuid, p_criterion text)
returns integer
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v integer;
begin
  if p_criterion = 'visits' then
    select count(*) into v from public.visits x
    where x.organization_id = p_org and x.customer_id = p_customer;
  elsif p_criterion = 'distinct_businesses' then
    select count(distinct l.business_id) into v from public.visits x
    join public.locations l on l.organization_id = x.organization_id and l.id = x.location_id
    where x.organization_id = p_org and x.customer_id = p_customer;
  elsif p_criterion = 'challenges_completed' then
    select count(*) into v from public.challenge_completions cc
    where cc.organization_id = p_org and cc.customer_id = p_customer;
  elsif p_criterion = 'streak_days' then
    select coalesce(max(n), 0) into v from (
      select count(*) as n from (
        select d.visit_date - (row_number() over (order by d.visit_date))::int as grp
        from (select distinct x.visit_date from public.visits x
              where x.organization_id = p_org and x.customer_id = p_customer) d
      ) g group by g.grp
    ) runs;
  end if;
  return coalesce(v, 0);
end
$$;

-- Awards an achievement and its bonus XP, once.
create or replace function public.engage_game_award(p_a public.achievements, p_customer uuid)
returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_award  public.achievement_awards%rowtype;
  v_xp     integer;
begin
  insert into public.achievement_awards (organization_id, achievement_id, customer_id)
  values (p_a.organization_id, p_a.id, p_customer)
  on conflict (achievement_id, customer_id) do nothing
  returning * into v_award;
  if not found then
    return;
  end if;
  v_xp := public.engage_game_grant(
    p_a.organization_id, p_customer, 'achievement', 'achievement:' || v_award.id, p_a.xp
  );
  if v_xp > 0 then
    update public.achievement_awards aa set xp_awarded = v_xp where aa.id = v_award.id;
  end if;
  perform public.engage_emit_event(
    p_a.organization_id, 'achievement.earned', 'achievement_award', v_award.id, p_customer,
    null, null,
    jsonb_build_object('achievementId', p_a.id, 'name', p_a.name, 'xp', v_xp)
  );
end
$$;

-- Awards every active achievement one person now qualifies for.
create or replace function public.engage_game_check(p_org uuid, p_customer uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_a      public.achievements%rowtype;
  v_seen   jsonb := '{}'::jsonb;
  v_value  integer;
begin
  for v_a in
    select a.* from public.achievements a
    where a.organization_id = p_org and a.status = 'active'
      and a.criterion not in ('checkpoints', 'hunts_completed')
      and not exists (select 1 from public.achievement_awards aa
                      where aa.achievement_id = a.id and aa.customer_id = p_customer)
    order by a.created_at
  loop
    if v_seen ? v_a.criterion then
      v_value := (v_seen ->> v_a.criterion)::int;
    else
      v_value := public.engage_game_metric(p_org, p_customer, v_a.criterion);
      v_seen := v_seen || jsonb_build_object(v_a.criterion, v_value);
    end if;
    if v_value >= v_a.threshold then
      perform public.engage_game_award(v_a, p_customer);
    end if;
  end loop;
end
$$;

-- Awards one achievement to everyone who already qualifies.
create or replace function public.engage_game_backfill(p_a public.achievements) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer uuid;
begin
  for v_customer in
    select m.customer_id from public.engage_game_metric_all(p_a.organization_id, p_a.criterion) m
    join public.customers c on c.organization_id = p_a.organization_id and c.id = m.customer_id
    where m.value >= p_a.threshold and c.status = 'active'
      and not exists (select 1 from public.achievement_awards aa
                      where aa.achievement_id = p_a.id and aa.customer_id = m.customer_id)
    order by m.customer_id
  loop
    perform public.engage_game_award(p_a, v_customer);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- Runs after the visit's points and any challenge it completes (trigger name order).
create or replace function public.engage_game_on_visit() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  perform public.engage_game_grant(
    new.organization_id, new.customer_id, 'verified_visit', 'visit:' || new.id,
    public.engage_game_rate(new.organization_id, 'verified_visit')
  );
  perform public.engage_game_check(new.organization_id, new.customer_id);
  return new;
end
$$;
create trigger visits_zzz_game after insert on public.visits
for each row execute function public.engage_game_on_visit();

create or replace function public.engage_game_on_challenge() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  perform public.engage_game_grant(
    new.organization_id, new.customer_id, 'challenge_completed', 'challenge:' || new.id,
    public.engage_game_rate(new.organization_id, 'challenge_completed')
  );
  perform public.engage_game_check(new.organization_id, new.customer_id);
  return new;
end
$$;
create trigger challenge_completions_zz_game after insert on public.challenge_completions
for each row execute function public.engage_game_on_challenge();

-- Achievement rules: unavailable criteria, frozen once earned, retired ones read-only.
create or replace function public.engage_achievement_guard() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.achievement_awards aa where aa.achievement_id = old.id) then
      raise exception 'ACHIEVEMENT_EARNED: People have earned this, so it can only be retired.'
        using errcode = 'P0001';
    end if;
    return old;
  end if;
  if new.criterion in ('checkpoints', 'hunts_completed')
     and (tg_op = 'INSERT' or new.criterion is distinct from old.criterion) then
    raise exception 'CRITERION_NOT_AVAILABLE: Treasure hunts aren''t recorded yet.'
      using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'active' then
      raise exception 'ACHIEVEMENT_STATUS: New achievements start active.' using errcode = 'P0001';
    end if;
    new.retired_at := null;
    return new;
  end if;
  if new.organization_id <> old.organization_id then
    raise exception 'Achievements can''t move between organisations' using errcode = '42501';
  end if;
  if old.status = 'retired' and new.status = 'retired'
     and (new.name, new.description, new.icon, new.criterion, new.threshold, new.xp, new.secret)
         is distinct from
         (old.name, old.description, old.icon, old.criterion, old.threshold, old.xp, old.secret) then
    raise exception 'ACHIEVEMENT_RETIRED: Restore it before editing.' using errcode = 'P0001';
  end if;
  if (new.criterion, new.threshold) is distinct from (old.criterion, old.threshold)
     and exists (select 1 from public.achievement_awards aa where aa.achievement_id = old.id) then
    raise exception 'ACHIEVEMENT_LOCKED: People have already earned this, so what it takes can''t change. Retire it and create a new one.'
      using errcode = 'P0001';
  end if;
  if new.status = 'retired' and old.status = 'active' then
    new.retired_at := now();
  elsif new.status = 'active' then
    new.retired_at := null;
  end if;
  return new;
end
$$;
create trigger achievements_guard before insert or update or delete on public.achievements
for each row execute function public.engage_achievement_guard();

-- New, restored or re-targeted achievements go to everyone who already qualifies.
create or replace function public.engage_achievement_after() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.status = 'active' and (
       tg_op = 'INSERT' or old.status <> 'active'
       or (new.criterion, new.threshold) is distinct from (old.criterion, old.threshold)) then
    perform public.engage_game_backfill(new);
  end if;
  return null;
end
$$;
create trigger achievements_backfill after insert or update on public.achievements
for each row execute function public.engage_achievement_after();

-- ---------------------------------------------------------------------------
-- Staff functions (engage_app; current organisation)
-- ---------------------------------------------------------------------------

-- Saves the levels and XP rules in one go and re-levels everyone.
-- p_levels: [{ id?: uuid, name, xp, perkRewardId?: uuid }], first level at 0 XP.
create or replace function public.engage_save_game_settings(
  p_levels jsonb, p_rules jsonb, p_daily_cap integer
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org     uuid := public.engage_current_org_id();
  v_n       integer;
  v_item    jsonb;
  v_pos     integer := 0;
  v_id      uuid;
  v_prev    integer := -1;
  v_names   text[] := '{}';
  v_keep    uuid[] := '{}';
  v_perk    uuid;
  v_player  record;
begin
  if v_org is null or not public.engage_has_org_permission(v_org, 'campaigns.manage') then
    raise exception 'You don''t have permission to change the levels' using errcode = '42501';
  end if;
  if not public.engage_game_rules_valid(p_rules) then
    raise exception 'INVALID_XP_RULES: Each activity earns between 0 and 1000 XP.' using errcode = 'P0001';
  end if;
  if (p_rules ->> 'checkpoint')::int > 0 or (p_rules ->> 'hunt_completed')::int > 0
     or (p_rules ->> 'contest_entry')::int > 0 then
    raise exception 'XP_SOURCE_NOT_AVAILABLE: Treasure hunts and contests aren''t recorded yet, so they can''t earn XP.'
      using errcode = 'P0001';
  end if;
  if (select bool_and((p_rules ->> k)::int = 0) from jsonb_object_keys(p_rules) k) then
    raise exception 'INVALID_XP_RULES: At least one activity must earn XP.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_levels) <> 'array' then
    raise exception 'INVALID_LEVELS: Levels must be a list.' using errcode = 'P0001';
  end if;
  v_n := jsonb_array_length(p_levels);
  if v_n < 2 or v_n > 10 then
    raise exception 'INVALID_LEVELS: Have between 2 and 10 levels.' using errcode = 'P0001';
  end if;

  insert into public.game_settings (organization_id, xp_rules, daily_cap, updated_by)
  values (v_org, p_rules, p_daily_cap, public.engage_current_user_id())
  on conflict (organization_id) do update
  set xp_rules = excluded.xp_rules, daily_cap = excluded.daily_cap,
      updated_by = excluded.updated_by;

  for v_item in select value from jsonb_array_elements(p_levels) loop
    if (v_item ->> 'xp') is null or (v_item ->> 'xp')::int <= v_prev then
      raise exception 'INVALID_LEVELS: Each level needs more XP than the one before.'
        using errcode = 'P0001';
    end if;
    if lower(v_item ->> 'name') = any (v_names) then
      raise exception 'INVALID_LEVELS: Two levels are called %.', v_item ->> 'name'
        using errcode = 'P0001';
    end if;
    v_names := v_names || lower(v_item ->> 'name');
    v_prev := (v_item ->> 'xp')::int;
    v_perk := nullif(v_item ->> 'perkRewardId', '')::uuid;
    if v_perk is not null and not exists (
      select 1 from public.rewards r where r.organization_id = v_org and r.id = v_perk
    ) then
      raise exception 'UNKNOWN_REWARD: The perk for % no longer exists.', v_item ->> 'name'
        using errcode = 'P0001';
    end if;
    v_id := nullif(v_item ->> 'id', '')::uuid;
    if v_id is not null then
      update public.game_levels l
      set position = v_pos, name = v_item ->> 'name', xp = (v_item ->> 'xp')::int,
          perk_reward_id = v_perk
      where l.organization_id = v_org and l.id = v_id;
      if not found then
        raise exception 'UNKNOWN_LEVEL: A level was removed by someone else. Reload and try again.'
          using errcode = 'P0001';
      end if;
    else
      insert into public.game_levels (organization_id, position, name, xp, perk_reward_id)
      values (v_org, v_pos, v_item ->> 'name', (v_item ->> 'xp')::int, v_perk)
      returning id into v_id;
    end if;
    v_keep := v_keep || v_id;
    v_pos := v_pos + 1;
  end loop;

  delete from public.game_levels l where l.organization_id = v_org and l.id <> all (v_keep);
  set constraints public.game_levels_position_key immediate;

  for v_player in
    select gp.customer_id, gp.xp from public.game_players gp
    where gp.organization_id = v_org and gp.xp > 0
    order by gp.customer_id
  loop
    perform public.engage_game_unlock_levels(v_org, v_player.customer_id, v_player.xp);
  end loop;
end
$$;

-- Players with XP, players per level, and achievements earned. Null outside the caller's access.
create or replace function public.engage_game_overview(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if not public.engage_is_current_org(p_org)
     or not public.engage_has_org_permission(p_org, 'campaigns.read') then
    return null;
  end if;
  return jsonb_build_object(
    'players', (select count(*) from public.game_players gp
                where gp.organization_id = p_org and gp.xp > 0),
    'levels', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'players', (
               select count(*) from public.game_players gp
               where gp.organization_id = p_org and gp.xp > 0 and gp.xp >= l.xp
                 and (nx.xp is null or gp.xp < nx.xp))) order by l.position)
      from public.game_levels l
      left join lateral (select n.xp from public.game_levels n
                         where n.organization_id = p_org and n.position > l.position
                         order by n.position limit 1) nx on true
      where l.organization_id = p_org), '[]'::jsonb),
    'achievementsEarned', (select count(*) from public.achievement_awards aa
                           where aa.organization_id = p_org)
  );
end
$$;

-- How many people earned each achievement in the caller's organisation.
create or replace function public.engage_achievement_counts(p_org uuid)
returns table (achievement_id uuid, earned integer)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if not public.engage_is_current_org(p_org)
     or not public.engage_has_org_permission(p_org, 'campaigns.read') then
    return;
  end if;
  return query select aa.achievement_id, count(*)::int from public.achievement_awards aa
    where aa.organization_id = p_org group by aa.achievement_id;
end
$$;

-- ---------------------------------------------------------------------------
-- Player function (engage_app; the caller is the signed-in customer)
-- ---------------------------------------------------------------------------

-- The caller's XP, level, next level and achievements. Secret achievements appear once earned;
-- retired ones only if earned.
create or replace function public.engage_my_game(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer uuid := public.engage_challenge_customer(p_org);
  v_xp       integer;
  v_today    integer;
  v_level    public.game_levels%rowtype;
  v_next     public.game_levels%rowtype;
  v_badges   jsonb;
begin
  select coalesce((select gp.xp from public.game_players gp
                   where gp.organization_id = p_org and gp.customer_id = v_customer), 0)
  into v_xp;
  select coalesce(sum(x.xp), 0) into v_today from public.xp_ledger x
  where x.organization_id = p_org and x.customer_id = v_customer
    and x.earned_on = public.engage_challenge_today(p_org) and x.source <> 'achievement';
  select * into v_level from public.game_levels l
  where l.organization_id = p_org and l.xp <= v_xp order by l.position desc limit 1;
  select * into v_next from public.game_levels l
  where l.organization_id = p_org and l.xp > v_xp order by l.position limit 1;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'name', a.name, 'description', a.description, 'icon', a.icon,
      'criterion', a.criterion, 'threshold', a.threshold, 'xp', a.xp,
      'progress', case when aa.id is not null then a.threshold
                       else least(public.engage_game_metric(p_org, v_customer, a.criterion),
                                  a.threshold) end,
      'earnedAt', aa.earned_at
    ) order by aa.earned_at desc nulls last, a.created_at), '[]'::jsonb)
  into v_badges
  from public.achievements a
  left join public.achievement_awards aa on aa.achievement_id = a.id and aa.customer_id = v_customer
  where a.organization_id = p_org
    and (aa.id is not null or (a.status = 'active' and not a.secret));

  return jsonb_build_object(
    'xp', v_xp,
    'todayXp', v_today,
    'dailyCap', (select s.daily_cap from public.game_settings s where s.organization_id = p_org),
    'level', case when v_level.id is null then null
                  else jsonb_build_object('id', v_level.id, 'name', v_level.name, 'xp', v_level.xp) end,
    'nextLevel', case when v_next.id is null then null
                      else jsonb_build_object('id', v_next.id, 'name', v_next.name, 'xp', v_next.xp) end,
    'achievements', v_badges
  );
end
$$;

-- ---------------------------------------------------------------------------
-- Grants and row-level security
-- ---------------------------------------------------------------------------

revoke all on public.game_settings, public.game_levels, public.game_players, public.xp_ledger,
  public.game_level_unlocks, public.achievements, public.achievement_awards
  from public, anon, authenticated;

grant select on public.game_settings, public.game_levels to engage_app;
grant select, insert, delete on public.achievements to engage_app;
grant update (name, description, icon, criterion, threshold, xp, secret, status)
  on public.achievements to engage_app;

alter table public.game_settings enable row level security;
alter table public.game_levels enable row level security;
alter table public.game_players enable row level security;
alter table public.xp_ledger enable row level security;
alter table public.game_level_unlocks enable row level security;
alter table public.achievements enable row level security;
alter table public.achievement_awards enable row level security;

create policy game_settings_select on public.game_settings for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy game_levels_select on public.game_levels for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));

create policy achievements_select on public.achievements for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy achievements_insert on public.achievements for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));
create policy achievements_update on public.achievements for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));
create policy achievements_delete on public.achievements for delete to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));

revoke execute on function
  public.engage_game_rules_valid(jsonb),
  public.engage_game_issue_reward(uuid, uuid, uuid, jsonb),
  public.engage_game_unlock_levels(uuid, uuid, integer),
  public.engage_game_grant(uuid, uuid, text, text, integer),
  public.engage_game_rate(uuid, text),
  public.engage_game_metric_all(uuid, text),
  public.engage_game_metric(uuid, uuid, text),
  public.engage_game_award(public.achievements, uuid),
  public.engage_game_check(uuid, uuid),
  public.engage_game_backfill(public.achievements),
  public.engage_game_on_visit(),
  public.engage_game_on_challenge(),
  public.engage_achievement_guard(),
  public.engage_achievement_after(),
  public.engage_save_game_settings(jsonb, jsonb, integer),
  public.engage_game_overview(uuid),
  public.engage_achievement_counts(uuid),
  public.engage_my_game(uuid)
from public, anon, authenticated;

grant execute on function
  public.engage_game_rules_valid(jsonb),
  public.engage_save_game_settings(jsonb, jsonb, integer),
  public.engage_game_overview(uuid),
  public.engage_achievement_counts(uuid),
  public.engage_my_game(uuid)
to engage_app;
