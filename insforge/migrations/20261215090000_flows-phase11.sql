-- Campaign flows, phase 11: forms and questions. Participants answer registration forms,
-- phone, custom and profile forms, quizzes, polls and surveys on their journey card; journeys
-- can start from a form or from the campaign's tracked link.
-- The API checks (and scores) each answer with @engage/flows before calling
-- engage_flow_submit_form, which checks again that the journey waits at that step, stores the
-- answer once and emits the event the step waits for.
-- Additive: one new table, new functions, and create-or-replace of engage_flow_run_json,
-- engage_my_flow_journey and engage_flow_insights with the same signatures.

-- ---------------------------------------------------------------------------
-- Answers. One row per participation and step: a form can't be answered twice. Free-text
-- answers are customer data, so reading rows needs customers.read; aggregate counts come
-- from engage_flow_insights and use only `tally` (closed answers, never free text).
-- ---------------------------------------------------------------------------

create table public.flow_form_responses (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  campaign_id       uuid not null,
  participation_id  uuid not null,
  customer_id       uuid not null,
  run_id            uuid,
  node_id           text not null,
  node_type         text not null,
  flow_version      integer not null,
  answers           jsonb not null,
  tally             text[] not null default '{}',
  port              text not null,
  score             integer,
  total             integer,
  created_at        timestamptz not null default now(),
  constraint flow_form_responses_participation_fk foreign key (organization_id, participation_id)
    references public.participations (organization_id, id) on delete cascade,
  constraint flow_form_responses_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint flow_form_responses_run_fk foreign key (organization_id, run_id)
    references public.flow_runs (organization_id, id) on delete cascade,
  constraint flow_form_responses_participation_node_key unique (participation_id, node_id),
  constraint flow_form_responses_node_id_format check (node_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint flow_form_responses_node_type_check check (node_type in (
    'trigger.form_submission', 'customer.registration_form', 'customer.phone',
    'customer.custom_form', 'customer.profile', 'engagement.quiz', 'engagement.poll',
    'engagement.survey')),
  constraint flow_form_responses_answers_check
    check (jsonb_typeof(answers) = 'object' and pg_column_size(answers) <= 16000),
  constraint flow_form_responses_tally_check check (cardinality(tally) <= 100),
  constraint flow_form_responses_port_format check (port ~ '^[a-z][a-z0-9_]{0,31}$'),
  constraint flow_form_responses_score_range
    check ((score is null and total is null) or (total between 1 and 10 and score between 0 and total))
);
create index flow_form_responses_campaign_idx
  on public.flow_form_responses (organization_id, campaign_id, node_id);
create index flow_form_responses_run_idx on public.flow_form_responses (run_id);

-- The signed-in participant's customer and active participation in a published campaign.
create or replace function public.engage_flow_my_participation(p_campaign uuid)
returns table (organization_id uuid, customer_id uuid, participation_id uuid)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select p.organization_id, p.customer_id, p.id
  from public.participations p
  join public.campaigns c on c.organization_id = p.organization_id and c.id = p.campaign_id
  join public.customers cu on cu.organization_id = p.organization_id and cu.id = p.customer_id
  where p.campaign_id = p_campaign and p.status = 'active' and c.lifecycle = 'published'
    and cu.status = 'active' and cu.user_id = public.engage_current_user_id()
  limit 1
$$;

-- Emits a flow event for a participant (idempotent by key). Private.
create or replace function public.engage_flow_emit(
  p_org uuid, p_type text, p_customer uuid, p_campaign uuid, p_metadata jsonb, p_key text
) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_event uuid := gen_random_uuid();
begin
  insert into public.domain_events (
    id, organization_id, type, customer_id, campaign_id, source, metadata, idempotency_key
  ) values (v_event, p_org, p_type, p_customer, p_campaign, 'flow', p_metadata, p_key)
  on conflict (organization_id, idempotency_key) do nothing;
  if not found then
    return false;
  end if;
  insert into public.outbox (event_id, organization_id, topic, payload)
  values (v_event, p_org, p_type, jsonb_build_object(
    'id', v_event, 'type', p_type, 'organizationId', p_org, 'occurredAt', now()));
  return true;
end
$$;

-- Stores a participant's checked answer to the step their journey waits at (or to the
-- "Form submitted" trigger's form when they have no journey yet) and emits the event that
-- moves the journey. Returns {status: recorded | duplicate | not_joined | not_open}.
create or replace function public.engage_flow_submit_form(
  p_campaign uuid, p_node text, p_version integer, p_answers jsonb, p_tally text[],
  p_port text, p_score integer, p_total integer, p_saves jsonb, p_name text, p_phone text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_me       record;
  v_run      public.flow_runs%rowtype;
  v_type     text;
  v_event    text;
  v_item     jsonb;
  v_key      text;
  v_value    text;
begin
  select * into v_me from public.engage_flow_my_participation(p_campaign);
  if not found then
    return jsonb_build_object('status', 'not_joined');
  end if;
  if jsonb_typeof(coalesce(p_saves, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_saves, '[]'::jsonb)) > 10
     or (p_name is not null and (char_length(btrim(p_name)) not between 1 and 80 or p_name ~ '[[:cntrl:]]'))
     or (p_phone is not null and p_phone !~ '^\+[1-9][0-9]{7,14}$') then
    raise exception 'FORM_INVALID: Answer is not valid.' using errcode = 'P0001';
  end if;

  select * into v_run from public.flow_runs r where r.participation_id = v_me.participation_id
  for update;
  if not found then
    -- No journey yet: only the live flow's "Form submitted" trigger can be answered.
    select n ->> 'type' into v_type
    from public.campaign_flows f
    join public.campaign_flow_versions fv on fv.campaign_id = f.campaign_id and fv.version = f.published_version
    cross join lateral jsonb_array_elements(fv.graph -> 'nodes') n
    where f.organization_id = v_me.organization_id and f.campaign_id = p_campaign
      and f.published_version = p_version and n ->> 'id' = p_node
      and n ->> 'type' = 'trigger.form_submission';
    if v_type is null then
      return jsonb_build_object('status', 'not_open');
    end if;
    v_event := 'flow.form_submitted';
  else
    select n ->> 'type' into v_type
    from public.campaign_flow_versions fv
    cross join lateral jsonb_array_elements(fv.graph -> 'nodes') n
    where fv.campaign_id = p_campaign and fv.version = v_run.flow_version and n ->> 'id' = p_node;
    if v_run.status <> 'waiting' or v_run.flow_version <> p_version
       or v_run.state ->> 'nodeId' is distinct from p_node
       or not ('flow.form_answered' = any (v_run.waiting_for))
       or v_type is null or v_type = 'trigger.form_submission'
       or coalesce((v_run.state -> 'wait' ->> 'timeoutAt')::timestamptz, 'infinity') <= now() then
      return jsonb_build_object('status', 'not_open');
    end if;
    v_event := 'flow.form_answered';
  end if;

  insert into public.flow_form_responses (
    organization_id, campaign_id, participation_id, customer_id, run_id, node_id, node_type,
    flow_version, answers, tally, port, score, total
  ) values (
    v_me.organization_id, p_campaign, v_me.participation_id, v_me.customer_id, v_run.id, p_node,
    v_type, p_version, p_answers, coalesce(p_tally, '{}'), p_port, p_score, p_total
  )
  on conflict (participation_id, node_id) do nothing;
  if not found then
    return jsonb_build_object('status', 'duplicate');
  end if;

  -- The participant's own details, from the registration and phone steps.
  if p_name is not null or p_phone is not null then
    update public.customers cu
    set display_name = coalesce(btrim(p_name), cu.display_name),
        phone = coalesce(p_phone, cu.phone)
    where cu.organization_id = v_me.organization_id and cu.id = v_me.customer_id;
  end if;

  -- Answers saved as profile fields (same rules as "Update customer"; at most 50 fields).
  for v_item in select * from jsonb_array_elements(coalesce(p_saves, '[]'::jsonb)) loop
    v_key := v_item ->> 'key';
    v_value := btrim(coalesce(v_item ->> 'value', ''));
    if coalesce(v_key, '') !~ '^[a-z][a-z0-9_]{0,39}$' or char_length(v_value) not between 1 and 100
       or v_value ~ '[[:cntrl:]]' then
      raise exception 'FORM_INVALID: Profile field is not valid.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.customer_attributes a where a.customer_id = v_me.customer_id and a.key = v_key)
       or (select count(*) from public.customer_attributes a where a.customer_id = v_me.customer_id) < 50 then
      insert into public.customer_attributes (organization_id, customer_id, key, value, source)
      values (v_me.organization_id, v_me.customer_id, v_key, v_value, 'form:' || p_campaign)
      on conflict (customer_id, key) do update
        set value = excluded.value, source = excluded.source, updated_at = now();
    end if;
  end loop;

  perform public.engage_flow_emit(
    v_me.organization_id, v_event, v_me.customer_id, p_campaign,
    jsonb_build_object(
      'targetType', 'flow_run', 'targetId', v_run.id, 'nodeId', p_node, 'port', p_port,
      'score', p_score, 'total', p_total),
    'flow.form:' || v_me.participation_id || ':' || p_node);
  return jsonb_build_object('status', 'recorded');
end
$$;

-- The signed-in participant opened the campaign's tracked link. Starts their journey when the
-- live flow begins with "Link click" (once per participation). Returns {status, url}:
-- started | already_started | not_link | not_joined.
create or replace function public.engage_flow_link_click(p_campaign uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_me    record;
  v_node  jsonb;
  v_url   text;
begin
  select n into v_node
  from public.campaign_flows f
  join public.campaigns c on c.id = f.campaign_id and c.lifecycle = 'published'
  join public.campaign_flow_versions fv on fv.campaign_id = f.campaign_id and fv.version = f.published_version
  cross join lateral jsonb_array_elements(fv.graph -> 'nodes') n
  where f.campaign_id = p_campaign and n ->> 'type' = 'trigger.link_click'
  limit 1;
  v_url := nullif(v_node -> 'config' ->> 'url', '');
  if v_url is not null and v_url !~ '^https://[^\s/?#@]+([/?#]\S*)?$' then
    v_url := null;
  end if;

  select * into v_me from public.engage_flow_my_participation(p_campaign);
  if not found then
    return jsonb_build_object('status', 'not_joined', 'url', v_url);
  end if;
  if v_node is null then
    return jsonb_build_object('status', 'not_link', 'url', null);
  end if;
  if exists (select 1 from public.flow_runs r where r.participation_id = v_me.participation_id) then
    return jsonb_build_object('status', 'already_started', 'url', v_url);
  end if;
  return jsonb_build_object(
    'status', case when public.engage_flow_emit(
      v_me.organization_id, 'flow.link_clicked', v_me.customer_id, p_campaign,
      jsonb_build_object('targetType', 'participation', 'targetId', v_me.participation_id),
      'flow.link_clicked:' || v_me.participation_id) then 'started' else 'already_started' end,
    'url', v_url);
end
$$;

-- ---------------------------------------------------------------------------
-- Facts: as phase 10, plus whether the customer has a name and a mobile number on file.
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
      'segments', public.engage_customer_segment_ids(r.organization_id, r.customer_id),
      'purchases', (
        select count(*) from public.domain_events e
        where e.organization_id = r.organization_id and e.customer_id = r.customer_id
          and e.campaign_id = r.campaign_id and e.type = 'purchase.recorded'),
      'rewardClaims', coalesce((
        select jsonb_agg(jsonb_build_object(
          'rewardId', g.reward_id,
          'status', case when rc.status = 'claimed' and rc.expires_at <= now() then 'expired'
                         else rc.status end))
        from public.flow_reward_grants g
        join public.reward_claims rc on rc.id = g.claim_id
        where g.run_id = r.id), '[]'::jsonb),
      'attributes', coalesce((
        select jsonb_object_agg(a.key, a.value) from public.customer_attributes a
        where a.customer_id = r.customer_id), '{}'::jsonb),
      'completedCampaigns', coalesce((
        select jsonb_agg(distinct o.campaign_id) from public.flow_runs o
        where o.organization_id = r.organization_id and o.customer_id = r.customer_id
          and o.status = 'completed'), '[]'::jsonb),
      'contact', (
        select jsonb_build_object(
          'name', coalesce(btrim(cu.display_name), '') <> '',
          'phone', coalesce(btrim(cu.phone), '') <> '')
        from public.customers cu
        where cu.organization_id = r.organization_id and cu.id = r.customer_id)
    )
  )
  from public.flow_runs r
  join public.campaign_flow_versions v on v.campaign_id = r.campaign_id and v.version = r.flow_version
  join public.campaigns c on c.id = r.campaign_id
  where r.id = p_run
$$;

-- ---------------------------------------------------------------------------
-- The participant's own journey: as phase 9, plus quiz scores, and (status not_started) the
-- live flow for someone who joined and has no journey yet, so the API can show the
-- "Form submitted" trigger's form. The graph never leaves the API.
-- ---------------------------------------------------------------------------

create or replace function public.engage_my_flow_journey(p_campaign uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select coalesce(
    (select jsonb_build_object(
      'status', r.status,
      'state', r.state,
      'version', r.flow_version,
      'graph', v.graph,
      'steps', coalesce((
        select jsonb_agg(jsonb_build_object('nodeId', s.node_id, 'outcome', s.outcome) order by s.seq)
        from (
          select s.node_id, s.outcome, s.seq from public.flow_run_steps s
          where s.run_id = r.id order by s.seq limit 500
        ) s
      ), '[]'::jsonb),
      'grants', coalesce((
        select jsonb_agg(jsonb_build_object('nodeId', g.node_id, 'rewardName', rw.name, 'status', g.status))
        from public.flow_reward_grants g
        join public.rewards rw on rw.organization_id = g.organization_id and rw.id = g.reward_id
        where g.run_id = r.id
      ), '[]'::jsonb),
      'codes', coalesce((
        select jsonb_agg(jsonb_build_object('nodeId', fc.node_id, 'code', fc.code) order by fc.seq)
        from public.flow_codes fc where fc.run_id = r.id
      ), '[]'::jsonb),
      'responses', coalesce((
        select jsonb_agg(jsonb_build_object('nodeId', fr.node_id, 'score', fr.score, 'total', fr.total))
        from public.flow_form_responses fr where fr.participation_id = r.participation_id
      ), '[]'::jsonb)
    )
    from public.flow_runs r
    join public.customers cu on cu.organization_id = r.organization_id and cu.id = r.customer_id
    join public.campaign_flow_versions v on v.campaign_id = r.campaign_id and v.version = r.flow_version
    where r.campaign_id = p_campaign
      and cu.user_id = public.engage_current_user_id()
    limit 1),
    (select jsonb_build_object(
      'status', 'not_started',
      'version', f.published_version,
      'graph', fv.graph,
      'answered', exists (
        select 1 from public.flow_form_responses fr where fr.participation_id = me.participation_id)
    )
    from public.engage_flow_my_participation(p_campaign) me
    join public.campaign_flows f on f.organization_id = me.organization_id and f.campaign_id = p_campaign
    join public.campaign_flow_versions fv
      on fv.campaign_id = f.campaign_id and fv.version = f.published_version
    where f.published_version is not null)
  )
$$;

-- ---------------------------------------------------------------------------
-- Insights: as phase 10, plus answers per form step (responses, quiz passes and average
-- score, closed-answer counts) and tracked-link starts.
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
          'unavailable', count(*) filter (where g.status = 'unavailable'),
          'redeemed', count(*) filter (where rc.status = 'redeemed')) as counts
        from public.flow_reward_grants g join runs r on r.id = g.run_id
        left join public.reward_claims rc on rc.id = g.claim_id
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
        group by z.node_id) y), '{}'::jsonb),
    'ai', coalesce((
      select jsonb_object_agg(y.node_id, y.options) from (
        select z.node_id, jsonb_object_agg(z.opt, jsonb_build_object(
          'entered', z.entered, 'completed', z.completed, 'byAi', z.by_ai)) as options
        from (
          select s.node_id, s.detail ->> 'option' as opt,
            count(distinct s.run_id) as entered,
            count(distinct s.run_id) filter (where r.status = 'completed') as completed,
            count(distinct s.run_id) filter (where s.detail ->> 'by' = 'ai') as by_ai
          from public.flow_run_steps s join runs r on r.id = s.run_id
          where s.node_type in ('ai.decision', 'ai.personalization', 'ai.segmentation',
                                'ai.recommendation') and s.outcome = 'passed'
            and s.detail ->> 'option' in ('a', 'b', 'c', 'd')
          group by s.node_id, s.detail ->> 'option') z
        group by z.node_id) y), '{}'::jsonb),
    'codes', coalesce((
      select jsonb_object_agg(x.node_id, x.n) from (
        select fc.node_id, count(*) as n
        from public.flow_codes fc join runs r on r.id = fc.run_id
        group by fc.node_id) x), '{}'::jsonb),
    -- Measured revenue recorded by "Track revenue" steps, per currency (never converted).
    'revenue', coalesce((
      select jsonb_agg(jsonb_build_object('currency', x.currency, 'amount', x.amount,
        'journeys', x.journeys) order by x.amount desc)
      from (
        select e.metadata ->> 'currency' as currency,
          sum((e.metadata ->> 'amount')::numeric) as amount,
          count(distinct e.metadata ->> 'targetId') as journeys
        from public.domain_events e join c on e.organization_id = c.organization_id
        where e.campaign_id = c.id and e.type = 'flow.revenue'
        group by e.metadata ->> 'currency') x), '[]'::jsonb),
    -- Phase 10: named engagements (journeys that recorded each name) and webhook calls per step.
    'engagement', coalesce((
      select jsonb_agg(jsonb_build_object('name', x.name, 'journeys', x.journeys)
        order by x.journeys desc, x.name)
      from (
        select e.metadata ->> 'name' as name, count(distinct e.metadata ->> 'targetId') as journeys
        from public.domain_events e join c on e.organization_id = c.organization_id
        where e.campaign_id = c.id and e.type = 'flow.engagement'
        group by e.metadata ->> 'name') x), '[]'::jsonb),
    'webhooks', coalesce((
      select jsonb_object_agg(x.node_id, x.counts) from (
        select w.node_id, jsonb_build_object(
          'delivered', count(*) filter (where w.status = 'delivered'),
          'failed', count(*) filter (where w.status = 'failed'),
          'pending', count(*) filter (where w.status in ('queued', 'sending'))) as counts
        from public.flow_webhook_requests w join runs r on r.id = w.run_id
        group by w.node_id) x), '{}'::jsonb),
    -- Phase 11: answers per form step. `tally` holds closed answers only (never free text).
    'forms', coalesce((
      select jsonb_object_agg(x.node_id, jsonb_build_object(
        'responses', x.responses, 'passed', x.passed, 'avgScore', x.avg_score,
        'tally', coalesce((
          select jsonb_object_agg(t.v, t.n) from (
            select u.v, count(*) as n
            from public.flow_form_responses f2
            cross join lateral unnest(f2.tally) as u(v)
            join c on f2.organization_id = c.organization_id and f2.campaign_id = c.id
            where f2.node_id = x.node_id
            group by u.v) t), '{}'::jsonb)))
      from (
        select fr.node_id, count(*) as responses,
          count(*) filter (where fr.port = 'passed') as passed,
          round(avg(fr.score)::numeric, 2) as avg_score
        from public.flow_form_responses fr
        join c on fr.organization_id = c.organization_id and fr.campaign_id = c.id
        group by fr.node_id) x), '{}'::jsonb),
    'linkClicks', (
      select count(*) from public.domain_events e join c on e.organization_id = c.organization_id
      where e.campaign_id = c.id and e.type = 'flow.link_clicked')
  ) end
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on public.flow_form_responses from public, anon, authenticated;
grant select on public.flow_form_responses to engage_app;
alter table public.flow_form_responses enable row level security;
create policy flow_form_responses_select on public.flow_form_responses for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'customers.read'));

revoke execute on function
  public.engage_flow_my_participation(uuid),
  public.engage_flow_emit(uuid, text, uuid, uuid, jsonb, text),
  public.engage_flow_submit_form(uuid, text, integer, jsonb, text[], text, integer, integer, jsonb, text, text),
  public.engage_flow_link_click(uuid)
from public, anon, authenticated;

-- Checked against the signed-in participant inside.
grant execute on function
  public.engage_flow_submit_form(uuid, text, integer, jsonb, text[], text, integer, integer, jsonb, text, text),
  public.engage_flow_link_click(uuid)
to engage_app;
