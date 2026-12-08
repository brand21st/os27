-- Challenges: short goals players complete for points and an optional reward.
--
-- Three kinds: a quiz (answers checked by the database, players never receive them), a number
-- of verified visits (optionally at different businesses, within N days), and a secret code
-- found somewhere at the event. Visit challenges complete themselves when a qualifying visit is
-- recorded; quizzes and codes are attempted through the player functions below.
--
-- Completing awards the points (new ledger reason 'challenge') and issues the reward as a free
-- claim when it is active, in stock and within the player's limit, in the same transaction as
-- the completion. A challenge repeats once, daily or weekly in the organisation's time zone;
-- each period can be completed once.
--
-- Staff with campaigns.read see challenges and results; campaigns.manage changes them. A live
-- challenge must be paused before it is edited, and its goal is frozen once anyone completes
-- it. Ended is final.
--
-- Adds tables, functions and one ledger reason. Nothing is dropped and no data is rewritten.

alter table public.point_ledger drop constraint point_ledger_reason_check;
alter table public.point_ledger add constraint point_ledger_reason_check check (reason in (
  'checkpoint_verified', 'campaign_rule', 'reward_claim', 'claim_refund', 'points_reward',
  'adjustment', 'expiry', 'loyalty_rule', 'tier_bonus', 'challenge'
));

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- Checks the stored goal: { kind, ... } as described in the header.
create or replace function public.engage_challenge_goal_valid(p_kind text, p_goal jsonb)
returns boolean
language plpgsql immutable
as $$
declare
  v_q jsonb;
  v_n integer;
begin
  if jsonb_typeof(p_goal) <> 'object' or p_goal ->> 'kind' is distinct from p_kind then
    return false;
  end if;
  if p_kind = 'quiz' then
    if jsonb_typeof(p_goal -> 'questions') <> 'array' then return false; end if;
    v_n := jsonb_array_length(p_goal -> 'questions');
    if v_n not between 1 and 10
       or (p_goal ->> 'passMark')::int not between 1 and v_n then
      return false;
    end if;
    for v_q in select * from jsonb_array_elements(p_goal -> 'questions') loop
      if jsonb_typeof(v_q -> 'options') <> 'array'
         or jsonb_array_length(v_q -> 'options') not between 2 and 5
         or (v_q ->> 'correct')::int not between 0 and jsonb_array_length(v_q -> 'options') - 1
         or char_length(coalesce(v_q ->> 'prompt', '')) not between 5 and 200
         or coalesce(v_q ->> 'id', '') = '' then
        return false;
      end if;
    end loop;
    return true;
  elsif p_kind = 'visits' then
    return (p_goal ->> 'visits')::int between 1 and 20
      and jsonb_typeof(p_goal -> 'distinctBusinesses') = 'boolean'
      and (p_goal -> 'withinDays' = 'null'::jsonb
           or (p_goal ->> 'withinDays')::int between 1 and 365);
  elsif p_kind = 'secret_code' then
    return char_length(coalesce(p_goal ->> 'hint', '')) <= 160;
  end if;
  return false;
end
$$;

create table public.challenges (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  name             text not null,
  description      text not null default '',
  kind             text not null,
  status           text not null default 'draft',
  starts_at        date,
  ends_at          date,
  points           integer not null default 0,
  reward_id        uuid,
  repeat           text not null default 'once',
  goal             jsonb not null,
  -- Upper-case; secret_code challenges only. Kept out of `goal` so it can be unique.
  code             text,
  published_at     timestamptz,
  ended_at         timestamptz,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint challenges_org_id_key unique (organization_id, id),
  constraint challenges_reward_fk foreign key (organization_id, reward_id)
    references public.rewards (organization_id, id) on delete restrict,
  constraint challenges_name_length check (char_length(btrim(name)) between 3 and 80),
  constraint challenges_description_length check (char_length(description) <= 300),
  constraint challenges_kind_check check (kind in ('quiz', 'visits', 'secret_code')),
  constraint challenges_status_check check (status in ('draft', 'live', 'paused', 'ended')),
  constraint challenges_repeat_check check (repeat in ('once', 'daily', 'weekly')),
  constraint challenges_dates check (ends_at is null or starts_at is null or ends_at >= starts_at),
  constraint challenges_points_range check (points between 0 and 10000),
  constraint challenges_pays_something check (points > 0 or reward_id is not null),
  constraint challenges_goal_valid check (public.engage_challenge_goal_valid(kind, goal)),
  constraint challenges_code_shape check (
    (kind = 'secret_code') = (code is not null)
    and (code is null or code ~ '^[A-Z0-9-]{4,24}$')
  ),
  constraint challenges_code_once check (kind <> 'secret_code' or repeat = 'once'),
  constraint challenges_published_shape check ((status = 'draft') = (published_at is null)),
  constraint challenges_ended_shape check ((status = 'ended') = (ended_at is not null))
);
create index challenges_org_idx on public.challenges (organization_id, created_at desc);
-- Two challenges that are still running can't share a code.
create unique index challenges_code_key on public.challenges (organization_id, code)
  where code is not null and status <> 'ended';

create trigger challenges_touch before update on public.challenges
for each row execute function public.engage_touch_updated_at();

create table public.challenge_businesses (
  organization_id  uuid not null,
  challenge_id     uuid not null,
  business_id      uuid not null,
  primary key (challenge_id, business_id),
  constraint challenge_businesses_challenge_fk foreign key (organization_id, challenge_id)
    references public.challenges (organization_id, id) on delete cascade,
  constraint challenge_businesses_business_fk foreign key (organization_id, business_id)
    references public.businesses (organization_id, id) on delete cascade
);

-- Quiz answers and code guesses, right or wrong.
create table public.challenge_attempts (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  challenge_id     uuid not null,
  customer_id      uuid not null,
  period_key       text not null,
  passed           boolean not null,
  -- Quizzes: how many answers were right, and which, in question order.
  correct          integer,
  results          boolean[],
  created_at       timestamptz not null default now(),
  constraint challenge_attempts_challenge_fk foreign key (organization_id, challenge_id)
    references public.challenges (organization_id, id) on delete cascade,
  constraint challenge_attempts_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade
);
create index challenge_attempts_lookup on public.challenge_attempts
  (challenge_id, customer_id, period_key);

create table public.challenge_completions (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  challenge_id     uuid not null,
  customer_id      uuid not null,
  period_key       text not null,
  completed_at     timestamptz not null default now(),
  points_awarded   integer not null default 0,
  reward_claim_id  uuid references public.reward_claims (id) on delete set null,
  -- Why the reward wasn't issued, when it wasn't.
  reward_note      text,
  detail           text not null,
  constraint challenge_completions_once unique (challenge_id, customer_id, period_key),
  constraint challenge_completions_challenge_fk foreign key (organization_id, challenge_id)
    references public.challenges (organization_id, id) on delete cascade,
  constraint challenge_completions_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint challenge_completions_points check (points_awarded >= 0),
  constraint challenge_completions_reward_note check (
    reward_note is null or reward_note in ('unavailable', 'out_of_stock', 'limit_reached')
  )
);
create index challenge_completions_recent on public.challenge_completions
  (challenge_id, completed_at desc);
create index challenge_completions_customer on public.challenge_completions
  (organization_id, customer_id);

-- ---------------------------------------------------------------------------
-- Lifecycle guard
-- ---------------------------------------------------------------------------

-- Today in the organisation's time zone.
create or replace function public.engage_challenge_today(p_org uuid) returns date
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$ select (now() at time zone public.engage_org_timezone(p_org))::date $$;

-- draft → live; live ⇄ paused; live or paused → ended. Content changes only while draft,
-- paused, or live but not started yet (scheduled), and never to the goal once someone has
-- completed the challenge.
create or replace function public.engage_challenge_guard() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if old.status = 'ended' then
    raise exception 'CHALLENGE_ENDED: This challenge has ended.' using errcode = 'P0001';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'draft' and new.status = 'live')
    or (old.status = 'live' and new.status in ('paused', 'ended'))
    or (old.status = 'paused' and new.status in ('live', 'ended'))
  ) then
    raise exception 'CHALLENGE_STATUS: A % challenge can''t become %.', old.status, new.status
      using errcode = 'P0001';
  end if;
  if old.status = 'live'
     and (old.starts_at is null or old.starts_at <= public.engage_challenge_today(old.organization_id))
     and (
       new.name, new.description, new.kind, new.starts_at, new.ends_at, new.points,
       new.reward_id, new.repeat, new.goal, new.code
     ) is distinct from (
       old.name, old.description, old.kind, old.starts_at, old.ends_at, old.points,
       old.reward_id, old.repeat, old.goal, old.code
     ) then
    raise exception 'CHALLENGE_LIVE: Pause the challenge before editing it.'
      using errcode = 'P0001';
  end if;
  if (new.kind, new.goal, new.code, new.repeat) is distinct from
     (old.kind, old.goal, old.code, old.repeat)
     and exists (select 1 from public.challenge_completions cc where cc.challenge_id = old.id) then
    raise exception 'CHALLENGE_GOAL_LOCKED: People have already completed this challenge, so its goal can''t change. Create a new challenge instead.'
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

create trigger challenges_guard before update on public.challenges
for each row execute function public.engage_challenge_guard();

-- ---------------------------------------------------------------------------
-- Internals (no grants)
-- ---------------------------------------------------------------------------

-- Which repeat period a day falls in: 'once', the day, or its ISO week.
create or replace function public.engage_challenge_period(p_repeat text, p_day date) returns text
language sql immutable
as $$
  select case p_repeat
    when 'daily' then to_char(p_day, 'YYYY-MM-DD')
    when 'weekly' then to_char(p_day, 'IYYY-"W"IW')
    else 'once'
  end
$$;

create or replace function public.engage_challenge_is_open(p_c public.challenges, p_today date)
returns boolean
language sql immutable
as $$
  select p_c.status = 'live'
    and (p_c.starts_at is null or p_c.starts_at <= p_today)
    and (p_c.ends_at is null or p_c.ends_at >= p_today)
$$;

-- Qualifying verified visits for a visits challenge, in the current period.
create or replace function public.engage_challenge_visit_progress(
  p_c public.challenges, p_customer uuid, p_today date
) returns integer
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select case when (p_c.goal ->> 'distinctBusinesses')::boolean
              then count(distinct l.business_id) else count(*) end::int
  from public.visits v
  join public.locations l on l.organization_id = v.organization_id and l.id = v.location_id
  where v.organization_id = p_c.organization_id
    and v.customer_id = p_customer
    and v.verified_at >= p_c.published_at
    and (p_c.starts_at is null or v.visit_date >= p_c.starts_at)
    and v.visit_date <= p_today
    and (p_c.repeat <> 'daily' or v.visit_date = p_today)
    and (p_c.repeat <> 'weekly' or date_trunc('week', v.visit_date) = date_trunc('week', p_today))
    and (p_c.goal -> 'withinDays' = 'null'::jsonb
         or v.visit_date > p_today - (p_c.goal ->> 'withinDays')::int)
    and (not exists (select 1 from public.challenge_businesses b where b.challenge_id = p_c.id)
         or l.business_id in (select b.business_id from public.challenge_businesses b
                              where b.challenge_id = p_c.id))
$$;

-- Records a completion and pays it out. Returns null if this period was already completed.
create or replace function public.engage_challenge_complete(
  p_c public.challenges, p_customer uuid, p_period text, p_detail text
) returns public.challenge_completions
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_done     public.challenge_completions%rowtype;
  v_reward   public.rewards%rowtype;
  v_claim    public.reward_claims%rowtype;
  v_used     integer;
  v_note     text;
  v_code     text;
  v_attempt  integer := 0;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_today    date := (now() at time zone 'UTC')::date;
begin
  insert into public.challenge_completions
    (organization_id, challenge_id, customer_id, period_key, points_awarded, detail)
  values (p_c.organization_id, p_c.id, p_customer, p_period, p_c.points, p_detail)
  on conflict (challenge_id, customer_id, period_key) do nothing
  returning * into v_done;
  if not found then
    return null;
  end if;

  if p_c.points > 0 then
    perform public.engage_post_points(
      p_c.organization_id, p_customer, p_c.points, 'challenge', 'Challenge: ' || p_c.name,
      p_c.id, null, 'challenge:' || v_done.id
    );
  end if;

  if p_c.reward_id is not null then
    select * into v_reward from public.rewards r
    where r.organization_id = p_c.organization_id and r.id = p_c.reward_id
    for update;
    select count(*) into v_used from public.reward_claims rc
    where rc.reward_id = v_reward.id and rc.customer_id = p_customer
      and rc.status in ('reserved', 'claimed', 'redeemed', 'expired');
    if v_reward.status <> 'active'
       or v_today < coalesce(v_reward.valid_from, v_today)
       or v_today > coalesce(v_reward.valid_until, v_today) then
      v_note := 'unavailable';
    elsif v_reward.inventory_total is not null
          and v_reward.inventory_used >= v_reward.inventory_total then
      v_note := 'out_of_stock';
    elsif v_used >= v_reward.per_customer_limit then
      v_note := 'limit_reached';
    else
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
        jsonb_build_object('rewardId', v_reward.id, 'pointsSpent', 0, 'type', v_reward.type,
                           'challengeId', p_c.id)
      );
      if v_claim.status = 'redeemed' then
        perform public.engage_emit_event(
          v_reward.organization_id, 'reward.redeemed', 'reward_claim', v_claim.id,
          p_customer, null, null,
          jsonb_build_object('rewardId', v_reward.id, 'method', 'automatic')
        );
      end if;
    end if;
    update public.challenge_completions cc
    set reward_claim_id = v_claim.id, reward_note = v_note
    where cc.id = v_done.id
    returning * into v_done;
  end if;

  perform public.engage_emit_event(
    p_c.organization_id, 'challenge.completed', 'challenge_completion', v_done.id,
    p_customer, null, null,
    jsonb_build_object('challengeId', p_c.id, 'kind', p_c.kind, 'points', p_c.points,
                       'rewardClaimId', v_claim.id, 'period', p_period)
  );
  return v_done;
end
$$;

-- Visit challenges complete themselves. Runs after the visit's own points (trigger name order).
create or replace function public.engage_challenge_on_visit() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_c         public.challenges%rowtype;
  v_today     date := public.engage_challenge_today(new.organization_id);
  v_business  uuid;
  v_progress  integer;
  v_period    text;
begin
  select l.business_id into v_business from public.locations l
  where l.organization_id = new.organization_id and l.id = new.location_id;
  for v_c in
    select c.* from public.challenges c
    where c.organization_id = new.organization_id and c.kind = 'visits'
      and public.engage_challenge_is_open(c, v_today)
      and (not exists (select 1 from public.challenge_businesses b where b.challenge_id = c.id)
           or exists (select 1 from public.challenge_businesses b
                      where b.challenge_id = c.id and b.business_id = v_business))
  loop
    v_period := public.engage_challenge_period(v_c.repeat, v_today);
    continue when exists (
      select 1 from public.challenge_completions cc
      where cc.challenge_id = v_c.id and cc.customer_id = new.customer_id
        and cc.period_key = v_period
    );
    v_progress := public.engage_challenge_visit_progress(v_c, new.customer_id, v_today);
    if v_progress >= (v_c.goal ->> 'visits')::int then
      perform public.engage_challenge_complete(
        v_c, new.customer_id, v_period,
        format('%s visit%s verified', v_progress, case when v_progress = 1 then '' else 's' end)
      );
    end if;
  end loop;
  return new;
end
$$;

create trigger visits_zz_challenges after insert on public.visits
for each row execute function public.engage_challenge_on_visit();

-- ---------------------------------------------------------------------------
-- Player functions (engage_app; the caller is the signed-in customer)
-- ---------------------------------------------------------------------------

-- The caller's customer record in an organisation, or an error saying how to get one.
create or replace function public.engage_challenge_customer(p_org uuid) returns uuid
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer uuid;
begin
  if public.engage_current_user_id() is null then
    raise exception 'No authenticated user in the request context' using errcode = '42501';
  end if;
  select c.id into v_customer from public.customers c
  where c.organization_id = p_org and c.user_id = public.engage_current_user_id()
    and c.status = 'active';
  if v_customer is null then
    raise exception 'NOT_A_PLAYER: Join one of this organisation''s campaigns to take part.'
      using errcode = 'P0001';
  end if;
  return v_customer;
end
$$;

-- Challenges open today, optionally only those shown at one business, with the caller's
-- progress. Quiz answers and secret codes are never included.
create or replace function public.engage_my_challenges(p_org uuid, p_business uuid)
returns table (
  id uuid, name text, description text, kind text, starts_at date, ends_at date,
  points integer, reward_name text, repeat text, goal jsonb, progress integer,
  completed boolean, attempts_left integer
)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_today    date := public.engage_challenge_today(p_org);
  v_customer uuid;
begin
  if public.engage_current_user_id() is null then
    raise exception 'No authenticated user in the request context' using errcode = '42501';
  end if;
  if not exists (select 1 from public.organizations o where o.id = p_org and o.status = 'active') then
    return;
  end if;
  select c.id into v_customer from public.customers c
  where c.organization_id = p_org and c.user_id = public.engage_current_user_id()
    and c.status = 'active';

  return query
  select c.id, c.name, c.description, c.kind, c.starts_at, c.ends_at, c.points, r.name,
    c.repeat,
    case c.kind
      when 'quiz' then jsonb_build_object(
        'kind', 'quiz', 'passMark', c.goal -> 'passMark',
        'questions', (select jsonb_agg(jsonb_build_object(
                        'id', q -> 'id', 'prompt', q -> 'prompt', 'options', q -> 'options')
                        order by n)
                      from jsonb_array_elements(c.goal -> 'questions') with ordinality as x(q, n)))
      when 'secret_code' then jsonb_build_object('kind', 'secret_code', 'hint', c.goal -> 'hint')
      else c.goal
    end,
    case
      when v_customer is null then 0
      when c.kind = 'visits' then public.engage_challenge_visit_progress(c, v_customer, v_today)
      else 0
    end,
    v_customer is not null and exists (
      select 1 from public.challenge_completions cc
      where cc.challenge_id = c.id and cc.customer_id = v_customer
        and cc.period_key = public.engage_challenge_period(c.repeat, v_today)),
    case c.kind
      when 'quiz' then 3 - (select count(*)::int from public.challenge_attempts a
        where a.challenge_id = c.id and a.customer_id = v_customer
          and a.period_key = public.engage_challenge_period(c.repeat, v_today))
      when 'secret_code' then 5 - (select count(*)::int from public.challenge_attempts a
        where a.challenge_id = c.id and a.customer_id = v_customer and not a.passed
          and a.created_at > now() - interval '1 day')
    end
  from public.challenges c
  left join public.rewards r on r.organization_id = c.organization_id and r.id = c.reward_id
  where c.organization_id = p_org
    and public.engage_challenge_is_open(c, v_today)
    and (p_business is null
         or not exists (select 1 from public.challenge_businesses b where b.challenge_id = c.id)
         or exists (select 1 from public.challenge_businesses b
                    where b.challenge_id = c.id and b.business_id = p_business))
  order by c.published_at desc;
end
$$;

-- Answers a quiz: one answer index per question, in order. Three tries per period.
create or replace function public.engage_attempt_challenge_quiz(p_challenge uuid, p_answers integer[])
returns table (passed boolean, correct integer, total integer, points_awarded integer,
               reward_claim_id uuid)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_c         public.challenges%rowtype;
  v_customer  uuid;
  v_today     date;
  v_period    text;
  v_results   boolean[] := '{}';
  v_right     integer := 0;
  v_total     integer;
  v_done      public.challenge_completions%rowtype;
  v_q         jsonb;
  v_i         integer := 0;
begin
  select * into v_c from public.challenges c where c.id = p_challenge;
  if found then
    v_today := public.engage_challenge_today(v_c.organization_id);
  end if;
  if v_c.id is null or v_c.kind <> 'quiz' or not public.engage_challenge_is_open(v_c, v_today) then
    raise exception 'CHALLENGE_NOT_OPEN: This challenge isn''t running right now.'
      using errcode = 'P0001';
  end if;
  v_customer := public.engage_challenge_customer(v_c.organization_id);
  v_period := public.engage_challenge_period(v_c.repeat, v_today);
  perform pg_advisory_xact_lock(hashtext(v_c.id::text || v_customer::text));

  if exists (select 1 from public.challenge_completions cc
             where cc.challenge_id = v_c.id and cc.customer_id = v_customer
               and cc.period_key = v_period) then
    raise exception 'ALREADY_COMPLETED: You''ve already completed this challenge.'
      using errcode = 'P0001';
  end if;
  if (select count(*) from public.challenge_attempts a
      where a.challenge_id = v_c.id and a.customer_id = v_customer
        and a.period_key = v_period) >= 3 then
    raise exception 'NO_ATTEMPTS_LEFT: You''ve used all three tries.' using errcode = 'P0001';
  end if;

  v_total := jsonb_array_length(v_c.goal -> 'questions');
  if p_answers is null or cardinality(p_answers) <> v_total then
    raise exception 'INVALID_ANSWERS: Answer every question.' using errcode = 'P0001';
  end if;
  for v_q in select * from jsonb_array_elements(v_c.goal -> 'questions') loop
    v_i := v_i + 1;
    v_results := v_results || (p_answers[v_i] = (v_q ->> 'correct')::int);
    if p_answers[v_i] = (v_q ->> 'correct')::int then v_right := v_right + 1; end if;
  end loop;

  insert into public.challenge_attempts
    (organization_id, challenge_id, customer_id, period_key, passed, correct, results)
  values (v_c.organization_id, v_c.id, v_customer, v_period,
          v_right >= (v_c.goal ->> 'passMark')::int, v_right, v_results);

  if v_right >= (v_c.goal ->> 'passMark')::int then
    v_done := public.engage_challenge_complete(
      v_c, v_customer, v_period, format('%s of %s right', v_right, v_total));
  end if;
  return query select v_right >= (v_c.goal ->> 'passMark')::int, v_right, v_total,
    coalesce(v_done.points_awarded, 0), v_done.reward_claim_id;
end
$$;

-- Enters a secret code. Five wrong guesses a day per challenge, then the player waits.
create or replace function public.engage_attempt_challenge_code(p_challenge uuid, p_code text)
returns table (passed boolean, points_awarded integer, reward_claim_id uuid)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_c         public.challenges%rowtype;
  v_customer  uuid;
  v_today     date;
  v_period    text;
  v_ok        boolean;
  v_done      public.challenge_completions%rowtype;
begin
  select * into v_c from public.challenges c where c.id = p_challenge;
  if found then
    v_today := public.engage_challenge_today(v_c.organization_id);
  end if;
  if v_c.id is null or v_c.kind <> 'secret_code' or not public.engage_challenge_is_open(v_c, v_today) then
    raise exception 'CHALLENGE_NOT_OPEN: This challenge isn''t running right now.'
      using errcode = 'P0001';
  end if;
  v_customer := public.engage_challenge_customer(v_c.organization_id);
  v_period := public.engage_challenge_period(v_c.repeat, v_today);
  perform pg_advisory_xact_lock(hashtext(v_c.id::text || v_customer::text));

  if exists (select 1 from public.challenge_completions cc
             where cc.challenge_id = v_c.id and cc.customer_id = v_customer
               and cc.period_key = v_period) then
    raise exception 'ALREADY_COMPLETED: You''ve already completed this challenge.'
      using errcode = 'P0001';
  end if;
  if (select count(*) from public.challenge_attempts a
      where a.challenge_id = v_c.id and a.customer_id = v_customer and not a.passed
        and a.created_at > now() - interval '1 day') >= 5 then
    raise exception 'TOO_MANY_GUESSES: That''s five wrong codes today. Try again tomorrow.'
      using errcode = 'P0001';
  end if;

  v_ok := upper(btrim(coalesce(p_code, ''))) = v_c.code;
  insert into public.challenge_attempts
    (organization_id, challenge_id, customer_id, period_key, passed)
  values (v_c.organization_id, v_c.id, v_customer, v_period, v_ok);
  if v_ok then
    v_done := public.engage_challenge_complete(v_c, v_customer, v_period, 'Entered the code');
  end if;
  return query select v_ok, coalesce(v_done.points_awarded, 0), v_done.reward_claim_id;
end
$$;

-- ---------------------------------------------------------------------------
-- Staff reporting (engage_app; campaigns.read in the current organisation)
-- ---------------------------------------------------------------------------

-- Qualifying verified visits per customer since the challenge went live, at its businesses.
create or replace function public.engage_challenge_visit_counts(p_c public.challenges)
returns table (customer_id uuid, progress integer)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select v.customer_id,
    least(case when (p_c.goal ->> 'distinctBusinesses')::boolean
               then count(distinct l.business_id) else count(*) end,
          (p_c.goal ->> 'visits')::int)::int
  from public.visits v
  join public.locations l on l.organization_id = v.organization_id and l.id = v.location_id
  where v.organization_id = p_c.organization_id
    and p_c.published_at is not null
    and v.verified_at >= p_c.published_at
    and (p_c.ended_at is null or v.verified_at <= p_c.ended_at)
    and (not exists (select 1 from public.challenge_businesses b where b.challenge_id = p_c.id)
         or l.business_id in (select b.business_id from public.challenge_businesses b
                              where b.challenge_id = p_c.id))
  group by v.customer_id
$$;

-- People who started, completions and points paid. Null for challenges staff can't read.
create or replace function public.engage_challenge_stats(p_challenge uuid)
returns table (started integer, completions integer, points_awarded integer)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_c public.challenges%rowtype;
begin
  select * into v_c from public.challenges c where c.id = p_challenge;
  if not found or not public.engage_is_current_org(v_c.organization_id)
     or not public.engage_has_org_permission(v_c.organization_id, 'campaigns.read') then
    return;
  end if;
  return query select
    case when v_c.kind = 'visits'
      then (select count(*)::int from public.engage_challenge_visit_counts(v_c))
      else (select count(distinct x.customer_id)::int from (
              select a.customer_id from public.challenge_attempts a where a.challenge_id = v_c.id
              union all
              select cc.customer_id from public.challenge_completions cc where cc.challenge_id = v_c.id
            ) x)
    end,
    (select count(*)::int from public.challenge_completions cc where cc.challenge_id = v_c.id),
    (select coalesce(sum(cc.points_awarded), 0)::int from public.challenge_completions cc
     where cc.challenge_id = v_c.id);
end
$$;

-- Visits challenges: how many people reached each step, from one visit to the goal.
create or replace function public.engage_challenge_visit_steps(p_challenge uuid)
returns table (step integer, people integer)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_c public.challenges%rowtype;
begin
  select * into v_c from public.challenges c where c.id = p_challenge;
  if not found or v_c.kind <> 'visits' or not public.engage_is_current_org(v_c.organization_id)
     or not public.engage_has_org_permission(v_c.organization_id, 'campaigns.read') then
    return;
  end if;
  return query
  select s.n::int, (select count(*)::int from public.engage_challenge_visit_counts(v_c) p
                    where p.progress >= s.n)
  from generate_series(1, (v_c.goal ->> 'visits')::int) as s(n)
  order by s.n;
end
$$;

-- ---------------------------------------------------------------------------
-- Grants and row-level security
-- ---------------------------------------------------------------------------

revoke all on public.challenges, public.challenge_businesses, public.challenge_attempts,
  public.challenge_completions from public, anon, authenticated;

grant select, insert on public.challenges to engage_app;
grant update (name, description, kind, status, starts_at, ends_at, points, reward_id, repeat,
              goal, code, published_at, ended_at)
  on public.challenges to engage_app;
grant select, insert, delete on public.challenge_businesses to engage_app;
grant select on public.challenge_attempts, public.challenge_completions to engage_app;

alter table public.challenges enable row level security;
alter table public.challenge_businesses enable row level security;
alter table public.challenge_attempts enable row level security;
alter table public.challenge_completions enable row level security;

create policy challenges_select on public.challenges for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy challenges_insert on public.challenges for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and status = 'draft');
create policy challenges_update on public.challenges for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and status <> 'ended')
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));

create policy challenge_businesses_select on public.challenge_businesses for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy challenge_businesses_insert on public.challenge_businesses for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and exists (select 1 from public.challenges c
                where c.id = challenge_businesses.challenge_id
                  and (c.status in ('draft', 'paused')
                       or (c.status = 'live'
                           and c.starts_at > public.engage_challenge_today(c.organization_id)))));
create policy challenge_businesses_delete on public.challenge_businesses for delete to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and exists (select 1 from public.challenges c
                where c.id = challenge_businesses.challenge_id
                  and (c.status in ('draft', 'paused')
                       or (c.status = 'live'
                           and c.starts_at > public.engage_challenge_today(c.organization_id)))));

create policy challenge_attempts_select on public.challenge_attempts for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy challenge_completions_select on public.challenge_completions for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));

revoke execute on function
  public.engage_challenge_guard(),
  public.engage_challenge_today(uuid),
  public.engage_challenge_visit_progress(public.challenges, uuid, date),
  public.engage_challenge_complete(public.challenges, uuid, text, text),
  public.engage_challenge_on_visit(),
  public.engage_challenge_customer(uuid),
  public.engage_my_challenges(uuid, uuid),
  public.engage_attempt_challenge_quiz(uuid, integer[]),
  public.engage_attempt_challenge_code(uuid, text),
  public.engage_challenge_visit_counts(public.challenges),
  public.engage_challenge_stats(uuid),
  public.engage_challenge_visit_steps(uuid)
from public, anon, authenticated;

grant execute on function
  public.engage_challenge_today(uuid),
  public.engage_my_challenges(uuid, uuid),
  public.engage_attempt_challenge_quiz(uuid, integer[]),
  public.engage_attempt_challenge_code(uuid, text),
  public.engage_challenge_stats(uuid),
  public.engage_challenge_visit_steps(uuid)
to engage_app;
