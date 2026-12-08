-- Campaign flows, phase 12: games and location. Spin & win and scratch cards draw a prize on
-- the server, treasure hunts and challenges move on verified visits and purchases (in the
-- engine), and location checks compare a position the participant shares once with the
-- campaign's checkpoints.
-- The API draws prizes with server-side randomness; engage_flow_play_game checks the journey
-- waits at that step, enforces each prize's stock, records the play once and emits the event
-- the step waits for. engage_flow_check_location computes the distance here and stores only the
-- result and a rounded distance, never the position.
-- Additive: two new tables, new functions, and create-or-replace of engage_my_flow_journey and
-- engage_flow_insights with the same signatures.

-- ---------------------------------------------------------------------------
-- Game plays. One row per participation and step. prize_id is null for "no prize".
-- ---------------------------------------------------------------------------

create table public.flow_game_plays (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  campaign_id       uuid not null,
  participation_id  uuid not null,
  customer_id       uuid not null,
  run_id            uuid,
  node_id           text not null,
  node_type         text not null,
  flow_version      integer not null,
  prize_id          text,
  prize_label       text,
  port              text not null,
  created_at        timestamptz not null default now(),
  constraint flow_game_plays_participation_fk foreign key (organization_id, participation_id)
    references public.participations (organization_id, id) on delete cascade,
  constraint flow_game_plays_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint flow_game_plays_run_fk foreign key (organization_id, run_id)
    references public.flow_runs (organization_id, id) on delete cascade,
  constraint flow_game_plays_participation_node_key unique (participation_id, node_id),
  constraint flow_game_plays_node_id_format check (node_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint flow_game_plays_node_type_check
    check (node_type in ('engagement.spin_win', 'engagement.scratch_card')),
  constraint flow_game_plays_prize_check check (
    (prize_id is null and prize_label is null and port = 'lost')
    or (prize_id ~ '^p[a-z0-9]{1,12}$' and char_length(prize_label) between 1 and 40
        and port = prize_id))
);
create index flow_game_plays_prize_idx
  on public.flow_game_plays (organization_id, campaign_id, node_id, prize_id);
create index flow_game_plays_run_idx on public.flow_game_plays (run_id);

-- ---------------------------------------------------------------------------
-- Location checks. One row per participation and step: the result and the distance to the
-- nearest checkpoint, rounded to 10 m. The position itself is never stored.
-- ---------------------------------------------------------------------------

create table public.flow_location_checks (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  campaign_id       uuid not null,
  participation_id  uuid not null,
  customer_id       uuid not null,
  run_id            uuid,
  node_id           text not null,
  flow_version      integer not null,
  port              text not null,
  distance_m        integer not null,
  created_at        timestamptz not null default now(),
  constraint flow_location_checks_participation_fk foreign key (organization_id, participation_id)
    references public.participations (organization_id, id) on delete cascade,
  constraint flow_location_checks_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint flow_location_checks_run_fk foreign key (organization_id, run_id)
    references public.flow_runs (organization_id, id) on delete cascade,
  constraint flow_location_checks_participation_node_key unique (participation_id, node_id),
  constraint flow_location_checks_node_id_format check (node_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint flow_location_checks_port_check check (port in ('near', 'far')),
  constraint flow_location_checks_distance_check check (distance_m between 0 and 20100000)
);
create index flow_location_checks_campaign_idx
  on public.flow_location_checks (organization_id, campaign_id, node_id);
create index flow_location_checks_run_idx on public.flow_location_checks (run_id);

-- ---------------------------------------------------------------------------
-- The journey the signed-in participant has in a campaign, waiting at a step of one of the
-- given types for the given event (locked for update). Null when it isn't open.
-- ---------------------------------------------------------------------------

create or replace function public.engage_flow_open_step(
  p_campaign uuid, p_participation uuid, p_node text, p_version integer, p_event text,
  p_types text[]
) returns table (run_id uuid, node jsonb)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_run  public.flow_runs%rowtype;
  v_node jsonb;
begin
  select * into v_run from public.flow_runs r where r.participation_id = p_participation
  for update;
  if not found then
    return;
  end if;
  select n into v_node
  from public.campaign_flow_versions fv
  cross join lateral jsonb_array_elements(fv.graph -> 'nodes') n
  where fv.campaign_id = p_campaign and fv.version = v_run.flow_version and n ->> 'id' = p_node;
  if v_run.status <> 'waiting' or v_run.flow_version <> p_version
     or v_run.state ->> 'nodeId' is distinct from p_node
     or not (p_event = any (v_run.waiting_for))
     or v_node is null or not (v_node ->> 'type' = any (p_types))
     or coalesce((v_run.state -> 'wait' ->> 'timeoutAt')::timestamptz, 'infinity') <= now() then
    return;
  end if;
  run_id := v_run.id;
  node := v_node;
  return next;
end
$$;

-- ---------------------------------------------------------------------------
-- A participant plays the game their journey waits at. p_prize: the API's draw (null = no
-- prize). A prize that has run out becomes "no prize"; plays of one step are serialised so
-- stock can't be overspent.
-- ---------------------------------------------------------------------------

create or replace function public.engage_flow_play_game(
  p_campaign uuid, p_node text, p_version integer, p_prize text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_me     record;
  v_open   record;
  v_prize  jsonb;
  v_stock  integer;
  v_id     text;
  v_label  text;
  v_port   text;
begin
  select * into v_me from public.engage_flow_my_participation(p_campaign);
  if not found then
    return jsonb_build_object('status', 'not_joined');
  end if;
  select * into v_open from public.engage_flow_open_step(
    p_campaign, v_me.participation_id, p_node, p_version, 'flow.game_played',
    array['engagement.spin_win', 'engagement.scratch_card']);
  if not found then
    return jsonb_build_object('status', 'not_open');
  end if;

  if p_prize is not null then
    select pr into v_prize
    from jsonb_array_elements(coalesce(v_open.node -> 'config' -> 'prizes', '[]'::jsonb)) pr
    where pr ->> 'id' = p_prize;
    if v_prize is null then
      raise exception 'GAME_INVALID: Unknown prize.' using errcode = 'P0001';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_campaign::text || ':' || p_node, 12));
    v_stock := coalesce((v_prize ->> 'stock')::integer, 0);
    if v_stock = 0 or (
      select count(*) from public.flow_game_plays gp
      where gp.organization_id = v_me.organization_id and gp.campaign_id = p_campaign
        and gp.node_id = p_node and gp.prize_id = p_prize) < v_stock then
      v_id := p_prize;
      v_label := v_prize ->> 'label';
    end if;
  end if;
  v_port := coalesce(v_id, 'lost');

  insert into public.flow_game_plays (
    organization_id, campaign_id, participation_id, customer_id, run_id, node_id, node_type,
    flow_version, prize_id, prize_label, port
  ) values (
    v_me.organization_id, p_campaign, v_me.participation_id, v_me.customer_id, v_open.run_id,
    p_node, v_open.node ->> 'type', p_version, v_id, v_label, v_port
  )
  on conflict (participation_id, node_id) do nothing;
  if not found then
    return jsonb_build_object('status', 'duplicate');
  end if;

  perform public.engage_flow_emit(
    v_me.organization_id, 'flow.game_played', v_me.customer_id, p_campaign,
    jsonb_build_object('targetType', 'flow_run', 'targetId', v_open.run_id, 'nodeId', p_node,
      'port', v_port),
    'flow.game:' || v_me.participation_id || ':' || p_node);
  return jsonb_build_object('status', 'recorded', 'port', v_port, 'prize', v_label);
end
$$;

-- ---------------------------------------------------------------------------
-- A participant shares their position for the location check their journey waits at. The
-- distance to the nearest of the step's checkpoints (any active checkpoint of the campaign when
-- the step names none) is computed here. A position too far away is not recorded when the step
-- lets people try again ('far', with the distance rounded to 100 m).
-- ---------------------------------------------------------------------------

create or replace function public.engage_flow_check_location(
  p_campaign uuid, p_node text, p_version integer, p_lat double precision,
  p_lng double precision
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_me      record;
  v_open    record;
  v_cfg     jsonb;
  v_ids     jsonb;
  v_radius  integer;
  v_dist    double precision;
  v_port    text;
  v_rounded integer;
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90
     or p_lng not between -180 and 180 then
    raise exception 'LOCATION_INVALID: Position is not valid.' using errcode = 'P0001';
  end if;
  select * into v_me from public.engage_flow_my_participation(p_campaign);
  if not found then
    return jsonb_build_object('status', 'not_joined');
  end if;
  select * into v_open from public.engage_flow_open_step(
    p_campaign, v_me.participation_id, p_node, p_version, 'flow.location_checked',
    array['condition.location']);
  if not found then
    return jsonb_build_object('status', 'not_open');
  end if;
  v_cfg := v_open.node -> 'config';
  v_ids := coalesce(v_cfg -> 'checkpointIds', '[]'::jsonb);
  v_radius := greatest(coalesce((v_cfg ->> 'radiusMeters')::integer, 200), 50);

  select min(2 * 6371000 * asin(least(1, sqrt(
      power(sin(radians(l.latitude::double precision - p_lat) / 2), 2)
      + cos(radians(p_lat)) * cos(radians(l.latitude::double precision))
        * power(sin(radians(l.longitude::double precision - p_lng) / 2), 2)))))
  into v_dist
  from public.checkpoints cp
  join public.locations l on l.organization_id = cp.organization_id and l.id = cp.location_id
  where cp.organization_id = v_me.organization_id and cp.campaign_id = p_campaign
    and cp.status = 'active' and l.latitude is not null and l.longitude is not null
    and (jsonb_array_length(v_ids) = 0
      or cp.id::text in (select jsonb_array_elements_text(v_ids)));
  if v_dist is null then
    return jsonb_build_object('status', 'no_places');
  end if;

  v_port := case when v_dist <= v_radius then 'near' else 'far' end;
  if v_port = 'far' and coalesce((v_cfg ->> 'untilNear')::boolean, true) then
    return jsonb_build_object('status', 'far',
      'distance', (round(v_dist / 100) * 100)::integer, 'radius', v_radius);
  end if;
  v_rounded := (round(v_dist / 10) * 10)::integer;

  insert into public.flow_location_checks (
    organization_id, campaign_id, participation_id, customer_id, run_id, node_id, flow_version,
    port, distance_m
  ) values (
    v_me.organization_id, p_campaign, v_me.participation_id, v_me.customer_id, v_open.run_id,
    p_node, p_version, v_port, least(v_rounded, 20100000)
  )
  on conflict (participation_id, node_id) do nothing;
  if not found then
    return jsonb_build_object('status', 'duplicate');
  end if;

  perform public.engage_flow_emit(
    v_me.organization_id, 'flow.location_checked', v_me.customer_id, p_campaign,
    jsonb_build_object('targetType', 'flow_run', 'targetId', v_open.run_id, 'nodeId', p_node,
      'port', v_port),
    'flow.location:' || v_me.participation_id || ':' || p_node);
  return jsonb_build_object('status', 'recorded', 'port', v_port);
end
$$;

-- ---------------------------------------------------------------------------
-- The participant's own journey: as phase 11, with the port each step took (prize milestones,
-- solved hunts, completed challenges).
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
        select jsonb_agg(jsonb_build_object('nodeId', s.node_id, 'outcome', s.outcome, 'port', s.port) order by s.seq)
        from (
          select s.node_id, s.outcome, s.port, s.seq from public.flow_run_steps s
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
-- Insights: as phase 11, plus games and location checks.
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
      where e.campaign_id = c.id and e.type = 'flow.link_clicked'),
    -- Phase 12: plays per game step (prizes won per prize id, and no-prize plays) and location
    -- checks per step (nearby or not). Counts only: no positions are stored anywhere.
    'games', coalesce((
      select jsonb_object_agg(x.node_id, jsonb_build_object(
        'plays', x.plays, 'lost', x.lost,
        'prizes', coalesce((
          select jsonb_object_agg(t.prize_id, t.n) from (
            select gp.prize_id, count(*) as n
            from public.flow_game_plays gp
            join c on gp.organization_id = c.organization_id and gp.campaign_id = c.id
            where gp.node_id = x.node_id and gp.prize_id is not null
            group by gp.prize_id) t), '{}'::jsonb)))
      from (
        select gp.node_id, count(*) as plays, count(*) filter (where gp.prize_id is null) as lost
        from public.flow_game_plays gp
        join c on gp.organization_id = c.organization_id and gp.campaign_id = c.id
        group by gp.node_id) x), '{}'::jsonb),
    'locations', coalesce((
      select jsonb_object_agg(x.node_id, jsonb_build_object('near', x.near, 'far', x.far))
      from (
        select lc.node_id,
          count(*) filter (where lc.port = 'near') as near,
          count(*) filter (where lc.port = 'far') as far
        from public.flow_location_checks lc
        join c on lc.organization_id = c.organization_id and lc.campaign_id = c.id
        group by lc.node_id) x), '{}'::jsonb)
  ) end
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on public.flow_game_plays from public, anon, authenticated;
grant select on public.flow_game_plays to engage_app;
alter table public.flow_game_plays enable row level security;
create policy flow_game_plays_select on public.flow_game_plays for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'customers.read'));

revoke all on public.flow_location_checks from public, anon, authenticated;
grant select on public.flow_location_checks to engage_app;
alter table public.flow_location_checks enable row level security;
create policy flow_location_checks_select on public.flow_location_checks for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'customers.read'));

revoke execute on function
  public.engage_flow_open_step(uuid, uuid, text, integer, text, text[]),
  public.engage_flow_play_game(uuid, text, integer, text),
  public.engage_flow_check_location(uuid, text, integer, double precision, double precision)
from public, anon, authenticated;

-- Checked against the signed-in participant inside.
grant execute on function
  public.engage_flow_play_game(uuid, text, integer, text),
  public.engage_flow_check_location(uuid, text, integer, double precision, double precision)
to engage_app;
