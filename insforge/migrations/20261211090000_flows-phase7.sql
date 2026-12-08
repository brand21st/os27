-- Campaign flows, phase 7: AI segmentation and AI campaign recommendation steps. Both reuse the
-- phase 6 AI request queue: the AI only picks one of the segments or campaigns the organiser
-- listed. Additive: one widened check constraint, one new private function and
-- create-or-replace of existing functions with the same signatures.

-- ---------------------------------------------------------------------------
-- New AI step kinds
-- ---------------------------------------------------------------------------

alter table public.flow_ai_decisions drop constraint flow_ai_decisions_step_check;
alter table public.flow_ai_decisions
  add constraint flow_ai_decisions_step_check
  check (step in ('decision', 'personalization', 'segmentation', 'recommendation'));

-- Records an AI step's request. Private: called only by engage_flow_apply.
create or replace function public.engage_flow_request_ai(
  p_run uuid, p_org uuid, p_customer uuid, p_campaign uuid, p_node text, p_step text, p_options jsonb
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_options text[];
begin
  if jsonb_typeof(p_options) is distinct from 'array'
     or p_step not in ('decision', 'personalization', 'segmentation', 'recommendation') then
    raise exception 'FLOW_EFFECT_INVALID: AI request is not valid.' using errcode = 'P0001';
  end if;
  v_options := array(select jsonb_array_elements_text(p_options));
  if cardinality(v_options) not between 2 and 4 or not v_options <@ array['a', 'b', 'c', 'd'] then
    raise exception 'FLOW_EFFECT_INVALID: AI request is not valid.' using errcode = 'P0001';
  end if;
  insert into public.flow_ai_decisions (
    organization_id, campaign_id, run_id, node_id, customer_id, step, options
  ) values (p_org, p_campaign, p_run, p_node, p_customer, p_step, v_options)
  on conflict (run_id, node_id) do nothing;
end
$$;

-- What the AI may know about each option of a leased segmentation or recommendation request:
-- the segment or campaign name, whether it can be used, and whether this customer is already
-- in the segment or already joined the campaign. Names of the organization's own segments and
-- campaigns only; nothing about other customers. Options that can't be used (archived, not
-- managed, other organization, campaign not live) come back with available = false and the
-- worker leaves them out. For the worker only.
create or replace function public.engage_flow_ai_option_context(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_req    public.flow_ai_decisions%rowtype;
  v_run    public.flow_runs%rowtype;
  v_config jsonb;
  v_member jsonb;
  v_out    jsonb := '[]'::jsonb;
  v_i      integer;
  v_ref    text;
  v_item   jsonb;
begin
  select * into v_req from public.flow_ai_decisions d where d.id = p_id;
  if not found or v_req.status <> 'working'
     or v_req.step not in ('segmentation', 'recommendation') then
    return null;
  end if;
  select * into v_run from public.flow_runs r where r.id = v_req.run_id;
  select n -> 'config' into v_config
  from public.campaign_flow_versions v, jsonb_array_elements(v.graph -> 'nodes') n
  where v.campaign_id = v_run.campaign_id and v.version = v_run.flow_version
    and n ->> 'id' = v_req.node_id;
  if v_req.step = 'segmentation' then
    v_member := public.engage_customer_segment_ids(v_req.organization_id, v_req.customer_id);
  end if;

  for v_i in 1 .. cardinality(v_req.options) loop
    if v_req.step = 'segmentation' then
      v_ref := v_config -> 'segmentIds' ->> (v_i - 1);
      select jsonb_build_object(
          'id', v_req.options[v_i], 'available', true, 'name', s.name,
          'alreadyMember', coalesce(v_member ? s.id::text, false))
        into v_item
      from public.customer_segments s
      where s.organization_id = v_req.organization_id and s.id::text = v_ref
        and s.status = 'active' and s.kind = 'managed';
    else
      v_ref := v_config -> 'campaigns' -> (v_i - 1) ->> 'campaignId';
      select jsonb_build_object(
          'id', v_req.options[v_i], 'available', true, 'name', c.name,
          'alreadyJoined', exists (
            select 1 from public.participations p
            where p.organization_id = c.organization_id and p.campaign_id = c.id
              and p.customer_id = v_req.customer_id))
        into v_item
      from public.campaigns c
      where c.organization_id = v_req.organization_id and c.id::text = v_ref
        and c.lifecycle = 'published' and (c.ends_at is null or c.ends_at > now());
    end if;
    if not found then
      v_item := jsonb_build_object('id', v_req.options[v_i], 'available', false);
    end if;
    v_out := v_out || jsonb_build_array(v_item);
  end loop;
  return v_out;
end
$$;

-- ---------------------------------------------------------------------------
-- Insights: as phase 6, with the new AI steps in `ai`.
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
        group by z.node_id) y), '{}'::jsonb)
  ) end
$$;


-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on function public.engage_flow_ai_option_context(uuid)
from public, anon, authenticated;
grant execute on function public.engage_flow_ai_option_context(uuid) to engage_worker;
