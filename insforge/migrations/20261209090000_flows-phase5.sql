-- Campaign flows, phase 5: customer segments, A/B test results, segment results and stored AI
-- recommendations. Additive only.

-- ---------------------------------------------------------------------------
-- Customer segments: saved rule-based groups. Rules come from a closed list (see
-- packages/flows/src/segments.ts); the API validates them before saving.
-- ---------------------------------------------------------------------------

create table public.customer_segments (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  name             text not null,
  description      text,
  definition       jsonb not null,
  status           text not null default 'active',
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint customer_segments_org_id_key unique (organization_id, id),
  constraint customer_segments_name_check check (char_length(name) between 2 and 60),
  constraint customer_segments_description_check
    check (description is null or char_length(description) <= 300),
  constraint customer_segments_status_check check (status in ('active', 'archived')),
  constraint customer_segments_definition_check check (
    jsonb_typeof(definition) = 'object'
    and definition ->> 'match' in ('all', 'any')
    and jsonb_typeof(definition -> 'rules') = 'array'
    and jsonb_array_length(definition -> 'rules') between 1 and 10)
);

create unique index customer_segments_name_key
  on public.customer_segments (organization_id, lower(name)) where status = 'active';

create trigger customer_segments_touch before update on public.customer_segments
  for each row execute function public.engage_touch_updated_at();

-- What a segment can look at, across the whole organization. Private.
create or replace function public.engage_customer_profile(p_org uuid, p_customer uuid)
returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'pointsBalance', coalesce((
      select w.balance from public.point_wallets w
      where w.organization_id = p_org and w.customer_id = p_customer), 0),
    'verifiedVisits', (
      select count(*) from public.visits v
      where v.organization_id = p_org and v.customer_id = p_customer),
    'campaignsJoined', (
      select count(distinct p.campaign_id) from public.participations p
      where p.organization_id = p_org and p.customer_id = p_customer),
    'tags', coalesce((
      select jsonb_agg(t.tag order by t.tag) from public.customer_tags t
      where t.organization_id = p_org and t.customer_id = p_customer), '[]'::jsonb),
    'consents', coalesce((
      select jsonb_agg(cc.purpose order by cc.purpose) from public.consent_current cc
      where cc.organization_id = p_org and cc.customer_id = p_customer
        and cc.status = 'granted'), '[]'::jsonb),
    'lastActiveAt', (
      select max(x.at) from (
        select max(v.verified_at) as at from public.visits v
        where v.organization_id = p_org and v.customer_id = p_customer
        union all
        select max(p.joined_at) from public.participations p
        where p.organization_id = p_org and p.customer_id = p_customer) x)
  )
$$;

-- The same rules as segmentMatches() in @engage/flows. Unknown fields or operators never match.
create or replace function public.engage_segment_matches(
  p_definition jsonb, p_profile jsonb, p_now timestamptz
) returns boolean
language plpgsql stable set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_rule  jsonb;
  v_field text;
  v_op    text;
  v_num   numeric;
  v_last  timestamptz;
  v_ok    boolean;
  v_any   boolean := false;
  v_all   boolean := true;
  v_count integer := 0;
begin
  if p_definition is null or p_profile is null
     or jsonb_typeof(p_definition -> 'rules') is distinct from 'array' then
    return false;
  end if;
  for v_rule in select * from jsonb_array_elements(p_definition -> 'rules') loop
    v_count := v_count + 1;
    v_field := v_rule ->> 'field';
    v_op := v_rule ->> 'op';
    v_ok := false;
    if v_field in ('points_balance', 'verified_visits', 'campaigns_joined') then
      v_num := case v_field
        when 'points_balance' then (p_profile ->> 'pointsBalance')::numeric
        when 'verified_visits' then (p_profile ->> 'verifiedVisits')::numeric
        else (p_profile ->> 'campaignsJoined')::numeric end;
      if jsonb_typeof(v_rule -> 'value') = 'number' then
        v_ok := case v_op
          when 'gte' then v_num >= (v_rule ->> 'value')::numeric
          when 'lte' then v_num <= (v_rule ->> 'value')::numeric
          else false end;
      end if;
    elsif v_field in ('has_tag', 'consent') then
      v_ok := coalesce(p_profile -> (case v_field when 'has_tag' then 'tags' else 'consents' end), '[]'::jsonb)
        ? (v_rule ->> 'value');
      v_ok := case v_op when 'is' then v_ok when 'is_not' then not v_ok else false end;
    elsif v_field = 'last_active_days' and jsonb_typeof(v_rule -> 'value') = 'number' then
      v_last := (p_profile ->> 'lastActiveAt')::timestamptz;
      v_ok := v_last is not null
        and p_now - v_last <= make_interval(days => (v_rule ->> 'value')::integer);
      v_ok := case v_op when 'within' then v_ok when 'not_within' then not v_ok else false end;
    end if;
    v_any := v_any or v_ok;
    v_all := v_all and v_ok;
  end loop;
  if v_count = 0 then
    return false;
  end if;
  return case p_definition ->> 'match' when 'any' then v_any when 'all' then v_all else false end;
end
$$;

-- How many of the organization's customers a definition matches (before saving it). Counts only.
create or replace function public.engage_segment_preview(p_org uuid, p_definition jsonb)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_result jsonb;
begin
  if not (public.engage_is_current_org(p_org)
          and (public.engage_has_org_permission(p_org, 'customers.read')
            or public.engage_has_org_permission(p_org, 'campaigns.manage'))) then
    return null;
  end if;
  select jsonb_build_object(
    'matching', count(*) filter (where x.m),
    'total', count(*))
  into v_result
  from (
    select public.engage_segment_matches(
      p_definition, public.engage_customer_profile(p_org, c.id), now()) as m
    from public.customers c where c.organization_id = p_org) x;
  return v_result;
end
$$;

-- Current size of each active segment: { "<segment id>": count }.
create or replace function public.engage_segment_sizes(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_result jsonb;
begin
  if not (public.engage_is_current_org(p_org)
          and (public.engage_has_org_permission(p_org, 'customers.read')
            or public.engage_has_org_permission(p_org, 'campaigns.manage'))) then
    return null;
  end if;
  with prof as materialized (
    select public.engage_customer_profile(p_org, c.id) as p
    from public.customers c where c.organization_id = p_org
  )
  select coalesce(jsonb_object_agg(s.id, (
      select count(*) from prof where public.engage_segment_matches(s.definition, prof.p, now()))),
    '{}'::jsonb)
  into v_result
  from public.customer_segments s
  where s.organization_id = p_org and s.status = 'active';
  return v_result;
end
$$;

-- ---------------------------------------------------------------------------
-- Run facts: as phase 3, plus the customer id (A/B assignment) and current segments.
-- ---------------------------------------------------------------------------

create or replace function public.engage_flow_run_json(p_run uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'id', r.id,
    'organizationId', r.organization_id,
    'campaignId', r.campaign_id,
    'customerId', r.customer_id,
    'flowVersion', r.flow_version,
    'revision', r.revision,
    'status', r.status,
    'state', r.state,
    'graph', v.graph,
    'campaignLive', c.lifecycle = 'published',
    'facts', jsonb_build_object(
      'customerId', r.customer_id,
      'pointsBalance', coalesce((
        select w.balance from public.point_wallets w
        where w.organization_id = r.organization_id and w.customer_id = r.customer_id), 0),
      'verifiedVisits', (
        select count(*) from public.visits vi
        where vi.organization_id = r.organization_id and vi.campaign_id = r.campaign_id
          and vi.customer_id = r.customer_id),
      'uniqueCheckpoints', (
        select count(distinct vi.checkpoint_id) from public.visits vi
        where vi.organization_id = r.organization_id and vi.campaign_id = r.campaign_id
          and vi.customer_id = r.customer_id),
      'uniqueBusinesses', (
        select count(distinct l.business_id) from public.visits vi
        join public.locations l on l.organization_id = vi.organization_id and l.id = vi.location_id
        where vi.organization_id = r.organization_id and vi.campaign_id = r.campaign_id
          and vi.customer_id = r.customer_id),
      'tags', coalesce((
        select jsonb_agg(t.tag order by t.tag) from public.customer_tags t
        where t.organization_id = r.organization_id and t.customer_id = r.customer_id), '[]'::jsonb),
      'consents', coalesce((
        select jsonb_agg(cc.purpose order by cc.purpose) from public.consent_current cc
        where cc.organization_id = r.organization_id and cc.customer_id = r.customer_id
          and cc.status = 'granted'), '[]'::jsonb),
      'segments', coalesce((
        select jsonb_agg(s.id order by s.id)
        from (select public.engage_customer_profile(r.organization_id, r.customer_id) as p) prof
        join public.customer_segments s
          on s.organization_id = r.organization_id and s.status = 'active'
        where public.engage_segment_matches(s.definition, prof.p, now())), '[]'::jsonb)
    )
  )
  from public.flow_runs r
  join public.campaign_flow_versions v on v.campaign_id = r.campaign_id and v.version = r.flow_version
  join public.campaigns c on c.id = r.campaign_id
  where r.id = p_run
$$;

-- ---------------------------------------------------------------------------
-- Insights: as phase 4, plus A/B variants (journeys assigned and completed per variant).
-- ---------------------------------------------------------------------------

create or replace function public.engage_flow_insights(p_campaign uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  with c as (
    select c.id, c.organization_id from public.campaigns c
    where c.id = p_campaign
      and public.engage_is_current_org(c.organization_id)
      and (public.engage_has_org_permission(c.organization_id, 'campaigns.manage')
        or public.engage_has_org_permission(c.organization_id, 'analytics.read')
        or public.engage_has_org_permission(c.organization_id, 'analytics.aggregate.read'))
  ),
  runs as (
    select r.id, r.status, r.state ->> 'nodeId' as at_node
    from public.flow_runs r join c on r.organization_id = c.organization_id and r.campaign_id = c.id
  )
  select case when not exists (select 1 from c) then null else jsonb_build_object(
    'journeys', (
      select jsonb_build_object(
        'total', count(*),
        'active', count(*) filter (where status in ('active', 'waiting')),
        'completed', count(*) filter (where status = 'completed'),
        'failed', count(*) filter (where status = 'failed'))
      from runs),
    'nodes', coalesce((
      select jsonb_object_agg(x.node_id, x.counts) from (
        select s.node_id, jsonb_build_object(
          'waiting', (select count(*) from runs w where w.status = 'waiting' and w.at_node = s.node_id),
          'passed', count(distinct s.run_id) filter (where s.outcome = 'passed'),
          'completed', count(distinct s.run_id) filter (where s.outcome = 'completed'),
          'failed', count(distinct s.run_id) filter (where s.outcome = 'failed')) as counts
        from public.flow_run_steps s join runs r on r.id = s.run_id
        group by s.node_id) x), '{}'::jsonb),
    'messages', coalesce((
      select jsonb_object_agg(x.node_id, x.counts) from (
        select m.node_id, jsonb_build_object(
          'queued', count(*) filter (where m.status in ('queued', 'sending')),
          'sent', count(*) filter (where m.status = 'sent'),
          'failed', count(*) filter (where m.status = 'failed'),
          'skipped', count(*) filter (where m.status = 'skipped'),
          'optedOut', count(*) filter (where m.skip_reason = 'opted_out'),
          'testOnly', count(*) filter (where m.status = 'sent' and m.provider = 'log')) as counts
        from public.flow_messages m join runs r on r.id = m.run_id
        group by m.node_id) x), '{}'::jsonb),
    'rewards', coalesce((
      select jsonb_object_agg(x.node_id, x.counts) from (
        select g.node_id, jsonb_build_object(
          'unlocked', count(*) filter (where g.status = 'unlocked'),
          'unavailable', count(*) filter (where g.status = 'unavailable')) as counts
        from public.flow_reward_grants g join runs r on r.id = g.run_id
        group by g.node_id) x), '{}'::jsonb),
    'variants', coalesce((
      select jsonb_object_agg(y.node_id, y.ports) from (
        select z.node_id, jsonb_object_agg(z.port, jsonb_build_object(
          'entered', z.entered, 'completed', z.completed)) as ports
        from (
          select s.node_id, s.port,
            count(distinct s.run_id) as entered,
            count(distinct s.run_id) filter (where r.status = 'completed') as completed
          from public.flow_run_steps s join runs r on r.id = s.run_id
          where s.node_type = 'analytics.ab_test' and s.outcome = 'passed' and s.port is not null
          group by s.node_id, s.port) z
        group by z.node_id) y), '{}'::jsonb)
  ) end
$$;

-- Journeys and completions per active segment (membership as of now). Groups under 5 journeys
-- are suppressed so small groups can't single anyone out.
create or replace function public.engage_flow_segment_insights(p_campaign uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  with c as (
    select c.id, c.organization_id from public.campaigns c
    where c.id = p_campaign
      and public.engage_is_current_org(c.organization_id)
      and (public.engage_has_org_permission(c.organization_id, 'campaigns.manage')
        or public.engage_has_org_permission(c.organization_id, 'analytics.read')
        or public.engage_has_org_permission(c.organization_id, 'analytics.aggregate.read'))
  ),
  prof as materialized (
    select r.status, public.engage_customer_profile(r.organization_id, r.customer_id) as p
    from public.flow_runs r join c on r.organization_id = c.organization_id and r.campaign_id = c.id
  ),
  seg as (
    select s.id, s.name, s.definition from public.customer_segments s
    join c on s.organization_id = c.organization_id
    where s.status = 'active'
  ),
  counts as (
    select seg.id, seg.name,
      count(*) filter (where q.m) as n,
      count(*) filter (where q.m and q.status = 'completed') as done
    from seg
    cross join lateral (
      select prof.status, public.engage_segment_matches(seg.definition, prof.p, now()) as m
      from prof) q
    group by seg.id, seg.name
  )
  select case when not exists (select 1 from c) then null else jsonb_build_object(
    'minGroup', 5,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'segmentId', x.id,
        'name', x.name,
        'suppressed', x.n < 5,
        'journeys', case when x.n >= 5 then x.n end,
        'completed', case when x.n >= 5 then x.done end) order by x.name)
      from counts x), '[]'::jsonb)
  ) end
$$;

-- ---------------------------------------------------------------------------
-- AI recommendations. Each row keeps the aggregate metrics it was based on, the analysis period
-- and the model. Applying one only ever creates a draft change; publishing stays a separate,
-- explicit step.
-- ---------------------------------------------------------------------------

create table public.flow_recommendations (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null,
  campaign_id        uuid not null,
  batch_id           uuid not null,
  flow_version       integer,
  kind               text not null,
  title              text not null,
  evidence           jsonb not null,
  action             text not null,
  expected_benefit   text not null,
  confidence         text not null,
  change_instruction text,
  status             text not null default 'open',
  model              text,
  period_start       timestamptz,
  period_end         timestamptz not null,
  metrics            jsonb not null,
  created_by         uuid references auth.users (id) on delete set null,
  decided_by         uuid references auth.users (id) on delete set null,
  decided_at         timestamptz,
  created_at         timestamptz not null default now(),
  constraint flow_recommendations_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint flow_recommendations_kind_check check (kind in
    ('drop_off', 'step', 'message', 'reward', 'segment', 'ab_test', 'location', 'retention')),
  constraint flow_recommendations_confidence_check check (confidence in ('low', 'medium', 'high')),
  constraint flow_recommendations_status_check
    check (status in ('open', 'applied', 'dismissed', 'superseded')),
  constraint flow_recommendations_text_check check (
    char_length(title) between 1 and 120
    and char_length(action) between 1 and 600
    and char_length(expected_benefit) between 1 and 400
    and (change_instruction is null or char_length(change_instruction) between 1 and 600)),
  constraint flow_recommendations_evidence_check check (jsonb_typeof(evidence) = 'array'),
  constraint flow_recommendations_decision_check
    check ((status in ('applied', 'dismissed')) = (decided_at is not null))
);

create index flow_recommendations_campaign_idx
  on public.flow_recommendations (organization_id, campaign_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on public.customer_segments from public, anon, authenticated;
grant select, insert on public.customer_segments to engage_app;
grant update (name, description, definition, status) on public.customer_segments to engage_app;
alter table public.customer_segments enable row level security;
-- Segment definitions hold no customer data; flow editors need them for the segment step.
create policy customer_segments_select on public.customer_segments for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'customers.read')
      or public.engage_has_org_permission(organization_id, 'campaigns.manage')));
create policy customer_segments_insert on public.customer_segments for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'customers.manage'));
create policy customer_segments_update on public.customer_segments for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'customers.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'customers.manage'));

revoke all on public.flow_recommendations from public, anon, authenticated;
grant select, insert on public.flow_recommendations to engage_app;
grant update (status, decided_by, decided_at) on public.flow_recommendations to engage_app;
alter table public.flow_recommendations enable row level security;
create policy flow_recommendations_select on public.flow_recommendations for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'campaigns.manage')
      or public.engage_has_org_permission(organization_id, 'analytics.read')));
create policy flow_recommendations_insert on public.flow_recommendations for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));
create policy flow_recommendations_update on public.flow_recommendations for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));

revoke execute on function
  public.engage_customer_profile(uuid, uuid),
  public.engage_segment_matches(jsonb, jsonb, timestamptz),
  public.engage_segment_preview(uuid, jsonb),
  public.engage_segment_sizes(uuid),
  public.engage_flow_segment_insights(uuid)
from public, anon, authenticated;

-- Counts only, permission-checked inside.
grant execute on function
  public.engage_segment_preview(uuid, jsonb),
  public.engage_segment_sizes(uuid),
  public.engage_flow_segment_insights(uuid)
to engage_app;
