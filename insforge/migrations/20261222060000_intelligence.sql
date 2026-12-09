-- AI Intelligence: recommendations, assistant answers and the figures behind them.
--
-- Everything here is built from aggregates. engage_intelligence_facts returns counts for the
-- last 30 days (organisation timezone) and never a customer-level row. Reading, asking and
-- sending a suggestion for approval need analytics.read; approving or dismissing a
-- recommendation needs campaigns.manage. Approving runs nothing: someone still has to build
-- and publish a campaign.
--
-- The API refreshes the scheduled analysis at most once a day per organisation
-- (intelligence_analyses) and never opens a second pending recommendation of the same kind.
--
-- Adds tables and functions only.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.intelligence_recommendations (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  kind              text not null,
  title             text not null,
  evidence          jsonb not null default '[]'::jsonb,
  objective         text not null,
  suggested_action  text not null,
  priority          text not null,
  section           text,
  origin            text not null,
  approval          text not null default 'pending',
  analysis_from     date not null,
  analysis_to       date not null,
  created_by        uuid references auth.users (id) on delete set null,
  decided_by        uuid references auth.users (id) on delete set null,
  decided_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint intelligence_recommendations_org_id_key unique (organization_id, id),
  constraint intelligence_recommendations_kind check (kind in (
    'repeat_visits', 'loyalty_campaign', 'reengage_inactive', 'campaign_conversion',
    'reward_distribution', 'top_locations')),
  constraint intelligence_recommendations_title check (char_length(title) between 1 and 300),
  constraint intelligence_recommendations_evidence check (jsonb_typeof(evidence) = 'array'),
  constraint intelligence_recommendations_objective check (char_length(objective) between 1 and 300),
  constraint intelligence_recommendations_action check (
    char_length(suggested_action) between 1 and 600),
  constraint intelligence_recommendations_priority check (priority in ('high', 'medium', 'low')),
  constraint intelligence_recommendations_origin check (origin in ('analysis', 'assistant')),
  constraint intelligence_recommendations_approval check (
    approval in ('pending', 'approved', 'dismissed')),
  constraint intelligence_recommendations_decision check (
    (approval = 'pending') = (decided_at is null)),
  constraint intelligence_recommendations_period check (analysis_from <= analysis_to)
);
-- One open (pending) recommendation per kind.
create unique index intelligence_recommendations_pending_key
  on public.intelligence_recommendations (organization_id, kind) where approval = 'pending';
create index intelligence_recommendations_org_idx
  on public.intelligence_recommendations (organization_id, created_at desc);

create table public.intelligence_answers (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations (id) on delete cascade,
  asked_by           uuid references auth.users (id) on delete set null,
  question           text not null,
  scope              text not null,
  topic              text not null,
  paragraphs         jsonb not null,
  refs               jsonb not null default '[]'::jsonb,
  proposal           jsonb,
  recommendation_id  uuid,
  already_open       boolean not null default false,
  unanswered         boolean not null default false,
  wording            text not null default 'rules',
  asked_at           timestamptz not null default now(),
  constraint intelligence_answers_recommendation_fk foreign key (organization_id, recommendation_id)
    references public.intelligence_recommendations (organization_id, id),
  constraint intelligence_answers_question check (char_length(question) between 2 and 500),
  constraint intelligence_answers_paragraphs check (jsonb_typeof(paragraphs) = 'array'),
  constraint intelligence_answers_refs check (jsonb_typeof(refs) = 'array'),
  constraint intelligence_answers_proposal check (
    proposal is null or jsonb_typeof(proposal) = 'object'),
  constraint intelligence_answers_wording check (wording in ('ai', 'rules'))
);
create index intelligence_answers_org_idx
  on public.intelligence_answers (organization_id, asked_at desc);

create table public.intelligence_analyses (
  organization_id  uuid primary key references public.organizations (id) on delete cascade,
  analysed_at      timestamptz not null default now()
);

create trigger intelligence_recommendations_touch before update
  on public.intelligence_recommendations
  for each row execute function public.engage_touch_updated_at();

-- A decision is final: a recommendation leaves 'pending' once and its content never changes.
create or replace function public.engage_intelligence_guard() returns trigger
language plpgsql set search_path = pg_catalog, public, pg_temp
as $$
begin
  if old.approval <> 'pending' then
    raise exception 'ALREADY_DECIDED: This recommendation was already %.', old.approval
      using errcode = 'P0001';
  end if;
  if new.kind is distinct from old.kind or new.title is distinct from old.title
     or new.evidence is distinct from old.evidence or new.objective is distinct from old.objective
     or new.suggested_action is distinct from old.suggested_action
     or new.organization_id is distinct from old.organization_id then
    raise exception 'A recommendation''s content can''t be changed.' using errcode = 'P0001';
  end if;
  return new;
end
$$;
create trigger intelligence_recommendations_guard before update
  on public.intelligence_recommendations
  for each row execute function public.engage_intelligence_guard();

-- ---------------------------------------------------------------------------
-- Figures (counts only)
-- ---------------------------------------------------------------------------

create or replace function public.engage_intelligence_facts(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_tz text := public.engage_org_timezone(p_org);
  v_today date := (now() at time zone v_tz)::date;
  v_from date := v_today - 29;
  v_start timestamptz := (v_from::timestamp at time zone v_tz);
begin
  if not public.engage_has_org_permission(p_org, 'analytics.read') then
    raise exception 'FORBIDDEN: You can''t see analytics for this organisation.';
  end if;

  return jsonb_build_object(
    'from', to_char(v_from, 'YYYY-MM-DD'),
    'to', to_char(v_today, 'YYYY-MM-DD'),
    'totals', (
      select jsonb_build_object(
        'current', jsonb_build_object(
          'newCustomers', coalesce(sum(new_customers) filter (where day >= v_from), 0),
          'joined', coalesce(sum(joined) filter (where day >= v_from), 0),
          'engagements', coalesce(sum(engagements) filter (where day >= v_from), 0),
          'verified', coalesce(sum(verified) filter (where day >= v_from), 0),
          'rewardsClaimed', coalesce(sum(rewards_claimed) filter (where day >= v_from), 0),
          'rewardsRedeemed', coalesce(sum(rewards_redeemed) filter (where day >= v_from), 0)),
        'previous', jsonb_build_object(
          'newCustomers', coalesce(sum(new_customers) filter (where day < v_from), 0),
          'joined', coalesce(sum(joined) filter (where day < v_from), 0),
          'engagements', coalesce(sum(engagements) filter (where day < v_from), 0),
          'verified', coalesce(sum(verified) filter (where day < v_from), 0),
          'rewardsClaimed', coalesce(sum(rewards_claimed) filter (where day < v_from), 0),
          'rewardsRedeemed', coalesce(sum(rewards_redeemed) filter (where day < v_from), 0)),
        'hasPrevious', coalesce(bool_or(day < v_from and (joined > 0 or engagements > 0
                                                            or verified > 0)), false))
      from public.org_daily_stats
      where organization_id = p_org and day between v_from - 30 and v_today),
    'scans', (select count(*) from public.qr_scans
              where organization_id = p_org and scanned_at >= v_start),
    'customers', (
      with act as (
        select customer_id, verified_at as at from public.visits where organization_id = p_org
        union all
        select customer_id, joined_at from public.participations where organization_id = p_org
        union all
        select customer_id, claimed_at from public.reward_claims where organization_id = p_org
        union all
        select customer_id, created_at from public.point_ledger where organization_id = p_org
      ),
      per as (
        select c.id, c.created_at,
               greatest(c.created_at, max(a.at)) as last_active,
               bool_or(a.at >= v_start) as active_now,
               bool_or(a.at < v_start) as before_window
        from public.customers c
        left join act a on a.customer_id = c.id
        where c.organization_id = p_org and c.status = 'active'
        group by c.id, c.created_at
      ),
      consent as (
        select distinct on (customer_id, purpose) customer_id, purpose, status
        from public.consents
        where organization_id = p_org
          and purpose in ('marketing_whatsapp', 'marketing_sms', 'marketing_email')
        order by customer_id, purpose, recorded_at desc
      ),
      lapsed as (
        select p.id from per p
        where p.created_at <= now() - interval '7 days'
          and p.last_active < now() - interval '21 days'
      )
      select jsonb_build_object(
        'total', (select count(*) from per),
        'active', (select count(*) from per where active_now),
        'returning', (select count(*) from per where active_now and before_window),
        'lapsed', (select count(*) from lapsed),
        'lapsedWhatsapp', (select count(*) from lapsed l where exists (
            select 1 from consent k where k.customer_id = l.id
              and k.purpose = 'marketing_whatsapp' and k.status = 'granted')),
        'lapsedAnyConsent', (select count(*) from lapsed l where exists (
            select 1 from consent k where k.customer_id = l.id and k.status = 'granted')),
        'activeWithPoints', (select count(*) from per p
            join public.point_wallets w on w.organization_id = p_org and w.customer_id = p.id
            where p.active_now and w.balance > 0))),
    'secondVisit', (
      with firsts as (
        select customer_id, min(visit_date) as first_day,
               count(distinct visit_date) as days
        from public.visits where organization_id = p_org
        group by customer_id
      )
      select jsonb_build_object(
        'firstTimers', count(*),
        'returned', count(*) filter (where days >= 2))
      from firsts where first_day >= v_today - 59),
    'campaigns', coalesce((
      select jsonb_agg(x order by x.participants desc, x.name)
      from (
        select c.id, c.name, count(p.id) as participants,
               count(p.id) filter (where exists (
                 select 1 from public.visits v
                 where v.organization_id = p_org and v.participation_id = p.id)) as verified
        from public.campaigns c
        join public.participations p on p.organization_id = p_org and p.campaign_id = c.id
                                    and p.joined_at >= v_start
        where c.organization_id = p_org
        group by c.id, c.name
        order by count(p.id) desc, c.name
        limit 20) x), '[]'::jsonb),
    'locations', coalesce((
      select jsonb_agg(x order by x.verified desc, x.name)
      from (
        select l.id, l.name, count(v.id) as verified,
               count(distinct v.customer_id) as visitors,
               (select count(*) from (
                  select v2.customer_id from public.visits v2
                  where v2.organization_id = p_org and v2.location_id = l.id
                    and v2.verified_at >= v_start
                  group by v2.customer_id having count(distinct v2.visit_date) >= 2) r
               ) as repeat_visitors
        from public.locations l
        left join public.visits v on v.organization_id = p_org and v.location_id = l.id
                                 and v.verified_at >= v_start
        where l.organization_id = p_org and l.status = 'active'
        group by l.id, l.name
        order by count(v.id) desc, l.name
        limit 20) x), '[]'::jsonb),
    'rewards', coalesce((
      select jsonb_agg(x order by x.claimed desc, x.name)
      from (
        select r.id, r.name, count(rc.id) as claimed,
               count(rc.id) filter (where rc.status = 'redeemed') as redeemed
        from public.rewards r
        join public.reward_claims rc on rc.organization_id = p_org and rc.reward_id = r.id
                                    and rc.claimed_at >= v_start and rc.status <> 'reserved'
        where r.organization_id = p_org
        group by r.id, r.name
        order by count(rc.id) desc, r.name
        limit 20) x), '[]'::jsonb),
    'closedClaims', (
      select jsonb_build_object(
        'redeemed', count(*) filter (where status = 'redeemed'),
        'expired', count(*) filter (where status = 'expired'))
      from public.reward_claims
      where organization_id = p_org
        and coalesce(redeemed_at, expires_at) >= v_start
        and coalesce(redeemed_at, expires_at) <= now()
        and status in ('redeemed', 'expired')),
    'busiest', (
      select jsonb_build_object('day', d, 'hour', h, 'count', n)
      from (
        select extract(isodow from verified_at at time zone v_tz)::int - 1 as d,
               extract(hour from verified_at at time zone v_tz)::int as h,
               count(*) as n
        from public.visits
        where organization_id = p_org and verified_at >= v_start
        group by 1, 2
        order by 3 desc, 1, 2
        limit 1) b)
  );
end
$$;

-- ---------------------------------------------------------------------------
-- Grants and row-level security
-- ---------------------------------------------------------------------------

revoke all on public.intelligence_recommendations, public.intelligence_answers,
  public.intelligence_analyses from public, anon, authenticated;

grant select, insert on public.intelligence_recommendations to engage_app;
grant update (approval, decided_by, decided_at) on public.intelligence_recommendations
  to engage_app;
grant select, insert on public.intelligence_answers to engage_app;
grant update (recommendation_id, already_open) on public.intelligence_answers to engage_app;
grant select, insert on public.intelligence_analyses to engage_app;
grant update (analysed_at) on public.intelligence_analyses to engage_app;

alter table public.intelligence_recommendations enable row level security;
alter table public.intelligence_answers enable row level security;
alter table public.intelligence_analyses enable row level security;

create policy intelligence_recommendations_select on public.intelligence_recommendations
  for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'analytics.read'));
create policy intelligence_recommendations_insert on public.intelligence_recommendations
  for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'analytics.read')
    and approval = 'pending' and decided_at is null);
create policy intelligence_recommendations_update on public.intelligence_recommendations
  for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and decided_by = public.engage_current_user_id());

create policy intelligence_answers_select on public.intelligence_answers
  for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'analytics.read'));
create policy intelligence_answers_insert on public.intelligence_answers
  for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'analytics.read')
    and asked_by = public.engage_current_user_id());
create policy intelligence_answers_update on public.intelligence_answers
  for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'analytics.read'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'analytics.read'));

create policy intelligence_analyses_select on public.intelligence_analyses
  for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'analytics.read'));
create policy intelligence_analyses_insert on public.intelligence_analyses
  for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'analytics.read'));
create policy intelligence_analyses_update on public.intelligence_analyses
  for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'analytics.read'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'analytics.read'));

revoke execute on function
  public.engage_intelligence_guard(),
  public.engage_intelligence_facts(uuid)
from public, anon, authenticated;

grant execute on function public.engage_intelligence_facts(uuid) to engage_app;
