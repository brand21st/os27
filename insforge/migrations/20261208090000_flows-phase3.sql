-- Campaign flows, phase 3: reward unlocks, consent checks and the participant's journey.
-- Additive: one new table, one new private function, one new participant function, and
-- create-or-replace of two worker functions (same signatures, one new effect / fact each).

-- One row per reward-unlock step a run passed. "unavailable" records why nothing was issued
-- (out of stock, paused, limit reached) so organisers can see it and the step never retries.
create table public.flow_reward_grants (
  run_id           uuid not null,
  node_id          text not null,
  organization_id  uuid not null,
  reward_id        uuid not null,
  claim_id         uuid references public.reward_claims (id) on delete set null,
  status           text not null,
  reason           text,
  created_at       timestamptz not null default now(),
  primary key (run_id, node_id),
  constraint flow_reward_grants_run_fk foreign key (organization_id, run_id)
    references public.flow_runs (organization_id, id) on delete cascade,
  constraint flow_reward_grants_reward_fk foreign key (organization_id, reward_id)
    references public.rewards (organization_id, id) on delete cascade,
  constraint flow_reward_grants_status_check check (status in ('unlocked', 'unavailable')),
  constraint flow_reward_grants_reason_check check (
    reason is null or reason in ('not_active', 'outside_dates', 'limit_reached', 'out_of_stock')),
  constraint flow_reward_grants_node_id_format check (node_id ~ '^[A-Za-z0-9_-]{1,64}$')
);

create index flow_reward_grants_reward_idx on public.flow_reward_grants (organization_id, reward_id);

-- Issues a reward to a run's customer at no points cost. Private: called only by
-- engage_flow_apply, inside its locked transaction. Never raises for business reasons:
-- a reward that can't be issued is recorded as "unavailable" and the journey carries on.
create or replace function public.engage_flow_unlock_reward(
  p_run uuid, p_org uuid, p_customer uuid, p_campaign uuid, p_node text, p_reward uuid
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_reward    public.rewards%rowtype;
  v_reason    text;
  v_used      integer;
  v_claim     public.reward_claims%rowtype;
  v_code      text;
  v_attempt   integer := 0;
  v_alphabet  constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_today     date := (now() at time zone 'UTC')::date;
begin
  if p_reward is null then
    raise exception 'FLOW_EFFECT_INVALID: Reward unlock without a reward.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.flow_reward_grants g where g.run_id = p_run and g.node_id = p_node) then
    return;
  end if;

  select * into v_reward from public.rewards r
  where r.id = p_reward and r.organization_id = p_org
  for update;
  if not found then
    -- Deleted, or not this organization's: there is no reward row to record against.
    return;
  elsif v_reward.status <> 'active' then
    v_reason := 'not_active';
  elsif v_today < coalesce(v_reward.valid_from, v_today)
        or v_today > coalesce(v_reward.valid_until, v_today) then
    v_reason := 'outside_dates';
  else
    select count(*) into v_used from public.reward_claims rc
    where rc.reward_id = v_reward.id and rc.customer_id = p_customer
      and rc.status in ('reserved', 'claimed', 'redeemed', 'expired');
    if v_used >= v_reward.per_customer_limit then
      v_reason := 'limit_reached';
    elsif v_reward.inventory_total is not null
          and v_reward.inventory_used >= v_reward.inventory_total then
      v_reason := 'out_of_stock';
    end if;
  end if;

  if v_reason is not null then
    insert into public.flow_reward_grants (run_id, node_id, organization_id, reward_id, status, reason)
    values (p_run, p_node, p_org, v_reward.id, 'unavailable', v_reason)
    on conflict do nothing;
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
        organization_id, reward_id, customer_id, points_spent, token_hash, staff_code, expires_at
      ) values (
        p_org, v_reward.id, p_customer, 0, null, v_code,
        now() + make_interval(days => v_reward.claim_valid_days)
      ) returning * into v_claim;
      exit;
    exception when unique_violation then
      if v_attempt >= 10 then raise; end if;
    end;
  end loop;

  update public.rewards r set inventory_used = r.inventory_used + 1 where r.id = v_reward.id;

  if v_reward.type = 'points' then
    -- Points rewards are fulfilled at once, as when a customer claims one.
    update public.reward_claims rc
    set status = 'redeemed', redeemed_at = now(), method = 'automatic'
    where rc.id = v_claim.id
    returning * into v_claim;
    perform public.engage_post_points(
      p_org, p_customer, v_reward.points_amount, 'points_reward',
      'Reward: ' || v_reward.name, v_claim.id, null, 'points_reward:' || v_claim.id
    );
  end if;

  insert into public.flow_reward_grants (run_id, node_id, organization_id, reward_id, claim_id, status)
  values (p_run, p_node, p_org, v_reward.id, v_claim.id, 'unlocked');

  perform public.engage_emit_event(
    p_org, 'reward.claimed', 'reward_claim', v_claim.id, p_customer, p_campaign, null,
    jsonb_build_object('rewardId', v_reward.id, 'pointsSpent', 0, 'type', v_reward.type,
      'source', 'flow', 'runId', p_run, 'nodeId', p_node)
  );
end
$$;

-- Adds the customer's current consents to the facts conditions can use.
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
          and cc.status = 'granted'), '[]'::jsonb)
    )
  )
  from public.flow_runs r
  join public.campaign_flow_versions v on v.campaign_id = r.campaign_id and v.version = r.flow_version
  join public.campaigns c on c.id = r.campaign_id
  where r.id = p_run
$$;

-- Same as phase 1, plus the unlock_reward effect.
create or replace function public.engage_flow_apply(
  p_run uuid, p_revision integer, p_event uuid, p_state jsonb, p_steps jsonb, p_effects jsonb
) returns text
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_run     public.flow_runs%rowtype;
  v_status  text := p_state ->> 'status';
  v_wait    jsonb := p_state -> 'wait';
  v_seq     integer;
  v_effect  jsonb;
  v_kind    text;
  v_node    text;
  v_points  integer;
  v_event   uuid;
  v_key     text;
  v_type    text;
begin
  select * into v_run from public.flow_runs r where r.id = p_run for update;
  if not found then
    return 'missing';
  end if;
  if v_run.revision <> p_revision then
    return 'stale';
  end if;
  if v_run.status in ('completed', 'failed', 'cancelled') then
    return 'stale';
  end if;
  if p_event is not null then
    insert into public.flow_run_events (run_id, event_id, organization_id)
    values (v_run.id, p_event, v_run.organization_id)
    on conflict do nothing;
    if not found then
      return 'duplicate';
    end if;
  end if;

  if v_status is null or v_status not in ('active', 'waiting', 'completed', 'failed') then
    raise exception 'FLOW_STATE_INVALID: Unknown run status %', v_status using errcode = 'P0001';
  end if;
  if jsonb_typeof(coalesce(p_steps, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_steps, '[]'::jsonb)) > 100
     or jsonb_typeof(coalesce(p_effects, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_effects, '[]'::jsonb)) > 50 then
    raise exception 'FLOW_STATE_INVALID: Too many steps or effects.' using errcode = 'P0001';
  end if;

  update public.flow_runs r set
    state = p_state,
    status = v_status,
    revision = r.revision + 1,
    waiting_for = case when v_status = 'waiting' and v_wait ->> 'kind' = 'event'
      then array(select jsonb_array_elements_text(v_wait -> 'eventTypes')) else '{}'::text[] end,
    wait_until = case when v_status = 'waiting'
      then coalesce(v_wait ->> 'until', v_wait ->> 'timeoutAt')::timestamptz end,
    lease_until = null,
    last_error = null,
    ended_at = case when v_status in ('completed', 'failed') then now() end
  where r.id = v_run.id;

  select coalesce(max(s.seq), 0) into v_seq from public.flow_run_steps s where s.run_id = v_run.id;
  insert into public.flow_run_steps (organization_id, run_id, seq, node_id, node_type, outcome, port, detail, event_id)
  select v_run.organization_id, v_run.id, v_seq + s.ord::integer, s.step ->> 'nodeId', s.step ->> 'nodeType',
         s.step ->> 'outcome', s.step ->> 'port', s.step -> 'detail', p_event
  from jsonb_array_elements(coalesce(p_steps, '[]'::jsonb)) with ordinality as s(step, ord);

  for v_effect in select * from jsonb_array_elements(coalesce(p_effects, '[]'::jsonb)) loop
    v_kind := v_effect ->> 'kind';
    v_node := v_effect ->> 'nodeId';
    if v_node is null or v_node !~ '^[A-Za-z0-9_-]{1,64}$' then
      raise exception 'FLOW_EFFECT_INVALID: Effect without a node.' using errcode = 'P0001';
    end if;
    if v_kind = 'award_points' then
      v_points := (v_effect ->> 'points')::integer;
      if v_points is null or v_points not between 1 and 10000 then
        raise exception 'FLOW_EFFECT_INVALID: Points must be 1 to 10000.' using errcode = 'P0001';
      end if;
      -- Keyed by run and node: a retried or replayed step never pays out twice.
      perform public.engage_post_points(
        v_run.organization_id, v_run.customer_id, v_points, 'campaign_rule',
        'Campaign: ' || left(coalesce(v_effect ->> 'label', 'flow reward'), 150),
        v_run.id, v_run.campaign_id, 'flow:' || v_run.id || ':' || v_node
      );
    elsif v_kind = 'add_tag' then
      insert into public.customer_tags (organization_id, customer_id, tag, source)
      values (v_run.organization_id, v_run.customer_id, v_effect ->> 'tag', 'flow:' || v_run.campaign_id)
      on conflict do nothing;
    elsif v_kind in ('track_conversion', 'goal_reached') then
      v_type := case v_kind when 'track_conversion' then 'flow.conversion' else 'flow.goal_reached' end;
      v_key := v_type || ':' || v_run.id || ':' || v_node;
      v_event := gen_random_uuid();
      insert into public.domain_events (
        id, organization_id, type, customer_id, campaign_id, source, metadata, idempotency_key
      ) values (
        v_event, v_run.organization_id, v_type, v_run.customer_id, v_run.campaign_id, 'flow',
        jsonb_build_object(
          'targetType', 'flow_run', 'targetId', v_run.id, 'nodeId', v_node,
          'name', left(v_effect ->> 'name', 60), 'value', v_effect -> 'value',
          'flowVersion', v_run.flow_version
        ),
        v_key
      )
      on conflict (organization_id, idempotency_key) do nothing;
      if found then
        insert into public.outbox (event_id, organization_id, topic, payload)
        values (v_event, v_run.organization_id, v_type, jsonb_build_object(
          'id', v_event, 'type', v_type, 'organizationId', v_run.organization_id, 'occurredAt', now()
        ));
      end if;
    elsif v_kind = 'unlock_reward' then
      perform public.engage_flow_unlock_reward(
        v_run.id, v_run.organization_id, v_run.customer_id, v_run.campaign_id, v_node,
        (v_effect ->> 'rewardId')::uuid
      );
    else
      raise exception 'FLOW_EFFECT_INVALID: Unknown effect %', v_kind using errcode = 'P0001';
    end if;
  end loop;

  if v_status in ('completed', 'failed') then
    v_type := case v_status when 'completed' then 'flow_run.completed' else 'flow_run.failed' end;
    v_event := gen_random_uuid();
    insert into public.domain_events (
      id, organization_id, type, customer_id, campaign_id, source, metadata, idempotency_key
    ) values (
      v_event, v_run.organization_id, v_type, v_run.customer_id, v_run.campaign_id, 'flow',
      jsonb_build_object('targetType', 'flow_run', 'targetId', v_run.id,
        'nodeId', p_state ->> 'nodeId', 'flowVersion', v_run.flow_version),
      v_type || ':' || v_run.id
    )
    on conflict (organization_id, idempotency_key) do nothing;
    if found then
      insert into public.outbox (event_id, organization_id, topic, payload)
      values (v_event, v_run.organization_id, v_type, jsonb_build_object(
        'id', v_event, 'type', v_type, 'organizationId', v_run.organization_id, 'occurredAt', now()
      ));
    end if;
  end if;
  return 'applied';
end
$$;

-- The signed-in participant's own journey in one campaign: run state, the pinned graph and
-- the step history. Null when they have no run. Only ever the caller's own data.
create or replace function public.engage_my_flow_journey(p_campaign uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'status', r.status,
    'state', r.state,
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
    ), '[]'::jsonb)
  )
  from public.flow_runs r
  join public.customers cu on cu.organization_id = r.organization_id and cu.id = r.customer_id
  join public.campaign_flow_versions v on v.campaign_id = r.campaign_id and v.version = r.flow_version
  where r.campaign_id = p_campaign
    and cu.user_id = public.engage_current_user_id()
  limit 1
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on public.flow_reward_grants from public, anon, authenticated;
grant select on public.flow_reward_grants to engage_app;
alter table public.flow_reward_grants enable row level security;
create policy flow_reward_grants_select on public.flow_reward_grants for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'campaigns.manage')
      or public.engage_has_org_permission(organization_id, 'analytics.read')));

revoke execute on function
  public.engage_flow_unlock_reward(uuid, uuid, uuid, uuid, text, uuid),
  public.engage_my_flow_journey(uuid)
from public, anon, authenticated;
-- create or replace keeps the existing grants on the two worker functions.
grant execute on function public.engage_my_flow_journey(uuid) to engage_app;
