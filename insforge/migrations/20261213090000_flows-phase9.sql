-- Campaign flows, phase 9: rewards and codes. Typed reward steps (coupon, discount, gift,
-- digital voucher), prize redemption, generated codes, purchase status and revenue tracking.
-- Additive: one new table, new functions (two new overloads whose old signatures now call
-- them), a widened check constraint on flow_reward_grants, and create-or-replace of
-- engage_flow_run_json, engage_flow_apply, engage_flow_event_context, engage_flow_insights and
-- engage_my_flow_journey with the same signatures.

-- ---------------------------------------------------------------------------
-- Typed reward steps
-- ---------------------------------------------------------------------------

-- "wrong_type": a coupon, discount, gift or voucher step whose reward is of another type.
alter table public.flow_reward_grants drop constraint flow_reward_grants_reason_check;
alter table public.flow_reward_grants add constraint flow_reward_grants_reason_check check (
  reason is null
  or reason in ('not_active', 'outside_dates', 'limit_reached', 'out_of_stock', 'wrong_type'));

-- As phase 3, plus `p_types`: when set, the reward must be of one of these types. Private.
create or replace function public.engage_flow_unlock_reward(
  p_run uuid, p_org uuid, p_customer uuid, p_campaign uuid, p_node text, p_reward uuid,
  p_types text[]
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
    return;
  elsif p_types is not null and not (v_reward.type = any (p_types)) then
    v_reason := 'wrong_type';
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

-- The phase 3 signature: any reward type.
create or replace function public.engage_flow_unlock_reward(
  p_run uuid, p_org uuid, p_customer uuid, p_campaign uuid, p_node text, p_reward uuid
) returns void
language sql security definer set search_path = pg_catalog, public, pg_temp
as $$
  select public.engage_flow_unlock_reward(p_run, p_org, p_customer, p_campaign, p_node, p_reward, null::text[])
$$;

-- ---------------------------------------------------------------------------
-- Generated codes
-- ---------------------------------------------------------------------------

-- One row per "Generate code" step a run passed. The code is unique in the organization; the
-- customer sees it on the campaign page and in messages ({{code}}).
create table public.flow_codes (
  id               uuid primary key default gen_random_uuid(),
  seq              bigint generated always as identity,
  organization_id  uuid not null,
  campaign_id      uuid not null,
  run_id           uuid not null,
  node_id          text not null,
  customer_id      uuid not null,
  code             text not null,
  created_at       timestamptz not null default now(),
  constraint flow_codes_run_fk foreign key (organization_id, run_id)
    references public.flow_runs (organization_id, id) on delete cascade,
  constraint flow_codes_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint flow_codes_run_node_key unique (run_id, node_id),
  constraint flow_codes_org_code_key unique (organization_id, code),
  constraint flow_codes_code_format check (code ~ '^([A-Z0-9]{1,8}-)?[A-HJ-NP-Z2-9]{8}$'),
  constraint flow_codes_node_id_format check (node_id ~ '^[A-Za-z0-9_-]{1,64}$')
);

create index flow_codes_campaign_idx on public.flow_codes (organization_id, campaign_id, node_id);

-- Creates the run's code for a step, once. Private: called only by engage_flow_apply.
create or replace function public.engage_flow_generate_code(
  p_run uuid, p_org uuid, p_customer uuid, p_campaign uuid, p_node text, p_prefix text
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_prefix    text := upper(btrim(coalesce(p_prefix, '')));
  v_code      text;
  v_attempt   integer := 0;
  v_alphabet  constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  if v_prefix !~ '^[A-Z0-9]{0,8}$' then
    raise exception 'FLOW_EFFECT_INVALID: Code prefix must be up to 8 letters and digits.'
      using errcode = 'P0001';
  end if;
  if exists (select 1 from public.flow_codes c where c.run_id = p_run and c.node_id = p_node) then
    return;
  end if;
  loop
    v_attempt := v_attempt + 1;
    v_code := '';
    for i in 1..8 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * 32)::int, 1);
    end loop;
    if v_prefix <> '' then
      v_code := v_prefix || '-' || v_code;
    end if;
    begin
      insert into public.flow_codes (organization_id, campaign_id, run_id, node_id, customer_id, code)
      values (p_org, p_campaign, p_run, p_node, p_customer, v_code);
      exit;
    exception when unique_violation then
      if v_attempt >= 10 then raise; end if;
    end;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Facts: as phase 6, plus purchases in this campaign and the journey's reward claims.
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
        where g.run_id = r.id), '[]'::jsonb)
    )
  )
  from public.flow_runs r
  join public.campaign_flow_versions v on v.campaign_id = r.campaign_id and v.version = r.flow_version
  join public.campaigns c on c.id = r.campaign_id
  where r.id = p_run
$$;

-- ---------------------------------------------------------------------------
-- Applying a step: as phase 6, plus typed reward unlocks, generate_code, track_revenue, and
-- {{code}} filled in when a message is queued.
-- ---------------------------------------------------------------------------

create or replace function public.engage_flow_apply(
  p_run uuid, p_revision integer, p_event uuid, p_state jsonb, p_steps jsonb, p_effects jsonb
) returns text
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_run      public.flow_runs%rowtype;
  v_status   text := p_state ->> 'status';
  v_wait     jsonb := p_state -> 'wait';
  v_seq      integer;
  v_effect   jsonb;
  v_kind     text;
  v_node     text;
  v_points   integer;
  v_event    uuid;
  v_key      text;
  v_type     text;
  v_segment  uuid;
  v_types    text[];
  v_message  jsonb;
  v_code     text;
  v_amount   numeric;
  v_currency text;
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
      perform public.engage_post_points(
        v_run.organization_id, v_run.customer_id, v_points, 'campaign_rule',
        'Campaign: ' || left(coalesce(v_effect ->> 'label', 'flow reward'), 150),
        v_run.id, v_run.campaign_id, 'flow:' || v_run.id || ':' || v_node
      );
    elsif v_kind = 'add_tag' then
      insert into public.customer_tags (organization_id, customer_id, tag, source)
      values (v_run.organization_id, v_run.customer_id, v_effect ->> 'tag', 'flow:' || v_run.campaign_id)
      on conflict do nothing;
    elsif v_kind in ('track_conversion', 'goal_reached', 'track_revenue') then
      v_type := case v_kind when 'track_conversion' then 'flow.conversion'
                            when 'goal_reached' then 'flow.goal_reached'
                            else 'flow.revenue' end;
      if v_kind = 'track_revenue' then
        v_amount := case when jsonb_typeof(v_effect -> 'amount') = 'number'
                         then (v_effect ->> 'amount')::numeric end;
        v_currency := v_effect ->> 'currency';
        if v_amount is null or v_amount < 0 or v_amount > 100000000
           or coalesce(v_currency, '') !~ '^[A-Z]{3}$' then
          raise exception 'FLOW_EFFECT_INVALID: Revenue needs an amount and a currency.'
            using errcode = 'P0001';
        end if;
      end if;
      v_key := v_type || ':' || v_run.id || ':' || v_node;
      v_event := gen_random_uuid();
      insert into public.domain_events (
        id, organization_id, type, customer_id, campaign_id, source, metadata, idempotency_key
      ) values (
        v_event, v_run.organization_id, v_type, v_run.customer_id, v_run.campaign_id, 'flow',
        jsonb_build_object(
          'targetType', 'flow_run', 'targetId', v_run.id, 'nodeId', v_node,
          'flowVersion', v_run.flow_version
        ) || case v_kind
          when 'track_revenue' then jsonb_build_object(
            'amount', round(v_amount, 2), 'currency', v_currency,
            'orderId', left(v_effect ->> 'orderId', 100))
          else jsonb_build_object('name', left(v_effect ->> 'name', 60), 'value', v_effect -> 'value')
        end,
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
      v_types := case when jsonb_typeof(v_effect -> 'rewardTypes') = 'array'
        then array(select jsonb_array_elements_text(v_effect -> 'rewardTypes')) end;
      perform public.engage_flow_unlock_reward(
        v_run.id, v_run.organization_id, v_run.customer_id, v_run.campaign_id, v_node,
        (v_effect ->> 'rewardId')::uuid, v_types
      );
    elsif v_kind = 'generate_code' then
      perform public.engage_flow_generate_code(
        v_run.id, v_run.organization_id, v_run.customer_id, v_run.campaign_id, v_node,
        v_effect ->> 'prefix'
      );
    elsif v_kind = 'send_message' then
      v_message := v_effect -> 'message';
      -- {{code}}: the latest code a "Generate code" step created in this journey (empty if none).
      if v_message::text ~ '\{\{\s*code\s*\}\}' then
        select c.code into v_code from public.flow_codes c
        where c.run_id = v_run.id order by c.seq desc limit 1;
        v_message := regexp_replace(v_message::text, '\{\{\s*code\s*\}\}', coalesce(v_code, ''), 'g')::jsonb;
      end if;
      perform public.engage_flow_enqueue_message(
        v_run.id, v_run.organization_id, v_run.customer_id, v_run.campaign_id, v_node, v_message
      );
    elsif v_kind = 'change_segment' then
      if coalesce(v_effect ->> 'segmentId', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or v_effect ->> 'action' not in ('add', 'remove') then
        raise exception 'FLOW_EFFECT_INVALID: Segment change is not valid.' using errcode = 'P0001';
      end if;
      v_segment := (v_effect ->> 'segmentId')::uuid;
      if exists (
        select 1 from public.customer_segments s
        where s.organization_id = v_run.organization_id and s.id = v_segment
          and s.kind = 'managed' and s.status = 'active'
      ) then
        if v_effect ->> 'action' = 'add' then
          insert into public.customer_segment_members (organization_id, segment_id, customer_id, run_id)
          values (v_run.organization_id, v_segment, v_run.customer_id, v_run.id)
          on conflict do nothing;
        else
          delete from public.customer_segment_members m
          where m.segment_id = v_segment and m.customer_id = v_run.customer_id;
        end if;
      end if;
    elsif v_kind = 'request_ai' then
      perform public.engage_flow_request_ai(
        v_run.id, v_run.organization_id, v_run.customer_id, v_run.campaign_id, v_node,
        v_effect ->> 'step', v_effect -> 'options'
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

-- ---------------------------------------------------------------------------
-- Routing: as phase 8. A redemption is recorded without a campaign (staff redeem rewards from
-- any campaign at the counter), so when the claim came from a journey, the redemption is
-- routed to that journey's campaign.
-- ---------------------------------------------------------------------------

create or replace function public.engage_flow_event_context(p_event uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_event     public.domain_events%rowtype;
  v_campaign  uuid;
  v_runs      jsonb;
  v_start     jsonb;
begin
  select * into v_event from public.domain_events e where e.id = p_event;
  if not found then
    return null;
  end if;
  if exists (select 1 from public.processed_events pe where pe.consumer = 'flows' and pe.event_id = p_event) then
    return jsonb_build_object('processed', true);
  end if;

  v_campaign := v_event.campaign_id;
  if v_campaign is null and v_event.type = 'reward.redeemed'
     and coalesce(v_event.metadata ->> 'targetId', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select r.campaign_id into v_campaign
    from public.flow_reward_grants g
    join public.flow_runs r on r.id = g.run_id
    where g.organization_id = v_event.organization_id
      and g.claim_id = (v_event.metadata ->> 'targetId')::uuid
    limit 1;
  end if;

  if v_event.customer_id is not null and v_event.campaign_id is not null then
    select jsonb_build_object('version', f.published_version, 'graph', fv.graph) into v_start
    from public.campaign_flows f
    join public.campaigns c on c.id = f.campaign_id and c.lifecycle = 'published'
    join public.campaign_flow_versions fv
      on fv.campaign_id = f.campaign_id and fv.version = f.published_version
    join public.participations p
      on p.organization_id = f.organization_id and p.campaign_id = f.campaign_id
     and p.customer_id = v_event.customer_id
    where f.organization_id = v_event.organization_id and f.campaign_id = v_event.campaign_id
      and f.published_version is not null and p.status = 'active'
      and not exists (select 1 from public.flow_runs r where r.participation_id = p.id);
  end if;

  select coalesce(jsonb_agg(public.engage_flow_run_json(r.id) order by r.started_at), '[]'::jsonb)
  into v_runs
  from public.flow_runs r
  where r.organization_id = v_event.organization_id
    and r.customer_id = v_event.customer_id
    and r.campaign_id = v_campaign
    and (
      (r.status = 'waiting' and v_event.type = any (r.waiting_for))
      or (r.status = 'active' and r.state ->> 'nodeId' is null)
    );

  return jsonb_build_object(
    'processed', false,
    'event', jsonb_build_object(
      'id', v_event.id, 'type', v_event.type, 'occurredAt', v_event.occurred_at,
      'campaignId', v_campaign, 'customerId', v_event.customer_id,
      'locationId', v_event.location_id, 'metadata', v_event.metadata
    ),
    'runs', v_runs,
    'start', v_start
  );
end
$$;

-- ---------------------------------------------------------------------------
-- Journey webhook: purchases are recorded whenever the journey is live (not only when it
-- starts with trigger.purchase), so "Purchase status" and "Track revenue" can use them. A
-- purchase may carry the code of a discount or sponsor coupon the customer holds; it is then
-- redeemed (method "automatic"), if the purchase meets the coupon's minimum spend.
-- Returns {status} as phase 8, plus {coupon: redeemed | not_found | below_min_spend} when a
-- coupon code was sent with a new purchase.
-- ---------------------------------------------------------------------------

create or replace function public.engage_flow_webhook(
  p_campaign uuid, p_key_hash text, p_kind text, p_customer uuid, p_email text,
  p_amount numeric, p_currency text, p_order text, p_coupon text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_flow     public.campaign_flows%rowtype;
  v_trigger  jsonb;
  v_part     public.participations%rowtype;
  v_claim    public.reward_claims%rowtype;
  v_reward   public.rewards%rowtype;
  v_type     text;
  v_target   uuid;
  v_coupon   text;
begin
  select * into v_flow from public.campaign_flows f where f.campaign_id = p_campaign;
  if not found or v_flow.webhook_key_hash is null or p_key_hash is null
     or v_flow.webhook_key_hash <> p_key_hash then
    return jsonb_build_object('status', 'invalid_key');
  end if;
  if p_kind not in ('start', 'purchase')
     or (p_kind = 'purchase' and (p_amount is null or p_amount < 0 or coalesce(p_order, '') = ''))
     or (p_coupon is not null and (p_kind <> 'purchase' or upper(btrim(p_coupon)) !~ '^[A-HJ-NP-Z2-9]{6}$')) then
    raise exception 'FLOW_WEBHOOK_INVALID: A purchase needs an amount and an order id; a coupon code only comes with a purchase.'
      using errcode = 'P0001';
  end if;
  v_trigger := public.engage_flow_live_trigger(v_flow.organization_id, p_campaign);
  if v_trigger is null then
    return jsonb_build_object('status', 'not_live');
  end if;
  if p_kind = 'start' and v_trigger ->> 'type' <> 'trigger.webhook' then
    return jsonb_build_object('status', 'wrong_trigger', 'trigger', v_trigger ->> 'type');
  end if;

  select p.* into v_part from public.participations p
  join public.customers cu on cu.organization_id = p.organization_id and cu.id = p.customer_id
  where p.organization_id = v_flow.organization_id and p.campaign_id = p_campaign
    and p.status = 'active'
    and (case when p_customer is not null then cu.id = p_customer
              else lower(cu.email) = lower(btrim(p_email)) end)
  limit 1;
  if not found then
    return jsonb_build_object('status', 'not_participant');
  end if;

  if p_kind = 'start' then
    if exists (select 1 from public.flow_runs r where r.participation_id = v_part.id)
       or exists (
         select 1 from public.domain_events e
         where e.organization_id = v_part.organization_id
           and e.idempotency_key = 'flow.webhook:' || v_part.id::text) then
      return jsonb_build_object('status', 'already_started');
    end if;
    perform public.engage_emit_event(
      v_part.organization_id, 'flow.webhook', 'participation', v_part.id, v_part.customer_id,
      p_campaign, null, '{}'::jsonb
    );
    return jsonb_build_object('status', 'started');
  end if;

  -- A purchase targets the order: the same order is recorded once.
  v_type := 'purchase.recorded';
  v_target := md5(v_part.id::text || ':' || p_order)::uuid;
  if exists (
    select 1 from public.domain_events e
    where e.organization_id = v_part.organization_id
      and e.idempotency_key = v_type || ':' || v_target::text) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  perform public.engage_emit_event(
    v_part.organization_id, v_type, 'purchase', v_target, v_part.customer_id, p_campaign, null,
    jsonb_build_object('participationId', v_part.id, 'amount', p_amount,
      'currency', upper(p_currency), 'orderId', p_order)
  );
  if p_coupon is null then
    return jsonb_build_object('status', 'recorded');
  end if;

  select rc.* into v_claim from public.reward_claims rc
  join public.rewards r on r.organization_id = rc.organization_id and r.id = rc.reward_id
  where rc.organization_id = v_part.organization_id and rc.customer_id = v_part.customer_id
    and rc.staff_code = upper(btrim(p_coupon)) and rc.status = 'claimed'
    and rc.expires_at > now() and r.type in ('discount_coupon', 'sponsor')
  for update of rc;
  if not found then
    v_coupon := 'not_found';
  else
    select * into v_reward from public.rewards r where r.id = v_claim.reward_id;
    if v_reward.min_spend is not null and p_amount < v_reward.min_spend then
      v_coupon := 'below_min_spend';
    else
      update public.reward_claims rc
      set status = 'redeemed', redeemed_at = now(), method = 'automatic'
      where rc.id = v_claim.id;
      perform public.engage_emit_event(
        v_part.organization_id, 'reward.redeemed', 'reward_claim', v_claim.id, v_part.customer_id,
        null, null,
        jsonb_build_object('rewardId', v_claim.reward_id, 'method', 'automatic', 'orderId', p_order)
      );
      v_coupon := 'redeemed';
    end if;
  end if;
  return jsonb_build_object('status', 'recorded', 'coupon', v_coupon);
end
$$;

-- The phase 8 signature: no coupon.
create or replace function public.engage_flow_webhook(
  p_campaign uuid, p_key_hash text, p_kind text, p_customer uuid, p_email text,
  p_amount numeric, p_currency text, p_order text
) returns jsonb
language sql security definer set search_path = pg_catalog, public, pg_temp
as $$
  select public.engage_flow_webhook(
    p_campaign, p_key_hash, p_kind, p_customer, p_email, p_amount, p_currency, p_order, null::text)
$$;

-- ---------------------------------------------------------------------------
-- Insights: as phase 7, plus redemptions per reward step, codes per step and revenue.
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
        group by e.metadata ->> 'currency') x), '[]'::jsonb)
  ) end
$$;

-- ---------------------------------------------------------------------------
-- The participant's journey: as phase 3, plus their codes.
-- ---------------------------------------------------------------------------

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
    ), '[]'::jsonb),
    'codes', coalesce((
      select jsonb_agg(jsonb_build_object('nodeId', fc.node_id, 'code', fc.code) order by fc.seq)
      from public.flow_codes fc where fc.run_id = r.id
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

revoke all on public.flow_codes from public, anon, authenticated;
grant select on public.flow_codes to engage_app;
alter table public.flow_codes enable row level security;
create policy flow_codes_select on public.flow_codes for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'campaigns.manage')
      or public.engage_has_org_permission(organization_id, 'analytics.read')));

revoke execute on function
  public.engage_flow_unlock_reward(uuid, uuid, uuid, uuid, text, uuid, text[]),
  public.engage_flow_generate_code(uuid, uuid, uuid, uuid, text, text),
  public.engage_flow_webhook(uuid, text, text, uuid, text, numeric, text, text, text)
from public, anon, authenticated;
-- The webhook is checked by its key.
grant execute on function
  public.engage_flow_webhook(uuid, text, text, uuid, text, numeric, text, text, text)
to engage_app;
