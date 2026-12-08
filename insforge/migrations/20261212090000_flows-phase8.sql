-- Campaign flows, phase 8: more ways to start a journey. Besides joining the campaign, a journey
-- can now start on a check-in QR scan, by hand, at a scheduled time, or from the organization's
-- own systems through a per-campaign webhook (a plain call or a purchase).
--
-- Every trigger starts a journey only for someone who joined the campaign and has no journey in
-- it yet, so a run still belongs to exactly one participation. The worker decides whether an
-- event starts a run (the trigger's settings live in the flow graph) and only then opens it.
--
-- Additive: new nullable columns, new functions, and create-or-replace of
-- engage_flow_event_context with the same signature.

-- ---------------------------------------------------------------------------
-- Schedules and webhook keys
-- ---------------------------------------------------------------------------

alter table public.campaign_flows
  -- The published version whose scheduled start has fired (once per published version).
  add column schedule_fired_version integer,
  -- SHA-256 of the campaign's webhook key. The key itself is shown once and never stored.
  add column webhook_key_hash text,
  -- Last four characters of the key, so the dashboard can tell keys apart.
  add column webhook_key_hint text,
  add column webhook_key_created_at timestamptz,
  add constraint campaign_flows_webhook_key_hash_format
    check (webhook_key_hash is null or webhook_key_hash ~ '^[0-9a-f]{64}$'),
  add constraint campaign_flows_webhook_key_hint_format
    check (webhook_key_hint is null or webhook_key_hint ~ '^[A-Za-z0-9_-]{4}$');

-- ---------------------------------------------------------------------------
-- Routing events to runs
-- ---------------------------------------------------------------------------

-- For one domain event: the event, every run it can move and, when the customer joined the
-- campaign but has no journey in it yet, the published flow (`start`) so the worker can check
-- whether the event starts one. Unlike phases 1-7 this never creates a run itself; the worker
-- calls engage_flow_open_run once the trigger accepts the event.
create or replace function public.engage_flow_event_context(p_event uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_event  public.domain_events%rowtype;
  v_runs   jsonb;
  v_start  jsonb;
begin
  select * into v_event from public.domain_events e where e.id = p_event;
  if not found then
    return null;
  end if;
  if exists (select 1 from public.processed_events pe where pe.consumer = 'flows' and pe.event_id = p_event) then
    return jsonb_build_object('processed', true);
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
    and r.campaign_id = v_event.campaign_id
    and (
      (r.status = 'waiting' and v_event.type = any (r.waiting_for))
      -- Opened but not started yet (a worker stopped in between): any event may start it.
      or (r.status = 'active' and r.state ->> 'nodeId' is null)
    );

  return jsonb_build_object(
    'processed', false,
    'event', jsonb_build_object(
      'id', v_event.id, 'type', v_event.type, 'occurredAt', v_event.occurred_at,
      'campaignId', v_event.campaign_id, 'customerId', v_event.customer_id,
      'locationId', v_event.location_id, 'metadata', v_event.metadata
    ),
    'runs', v_runs,
    'start', v_start
  );
end
$$;

-- Opens the journey that an event starts (the worker has checked the trigger accepts it) and
-- returns it as engage_flow_run_json does. Null when there is nothing to open: the campaign or
-- flow is no longer live, the customer isn't an active participant, or another worker opened
-- the run first (that worker starts it). For the worker only.
create or replace function public.engage_flow_open_run(p_event uuid, p_version integer) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_event  public.domain_events%rowtype;
  v_part   public.participations%rowtype;
  v_run    uuid;
begin
  select * into v_event from public.domain_events e where e.id = p_event;
  if not found or v_event.customer_id is null or v_event.campaign_id is null then
    return null;
  end if;
  select p.* into v_part from public.participations p
  join public.campaign_flows f
    on f.organization_id = p.organization_id and f.campaign_id = p.campaign_id
  join public.campaigns c on c.id = p.campaign_id and c.lifecycle = 'published'
  where p.organization_id = v_event.organization_id and p.campaign_id = v_event.campaign_id
    and p.customer_id = v_event.customer_id and p.status = 'active'
    and f.published_version = p_version;
  if not found then
    return null;
  end if;
  insert into public.flow_runs (
    organization_id, campaign_id, flow_version, participation_id, customer_id, status, state
  ) values (
    v_part.organization_id, v_part.campaign_id, p_version, v_part.id, v_part.customer_id, 'active',
    '{"status":"active","nodeId":null,"wait":null,"memory":{},"stepCount":0}'::jsonb
  )
  on conflict (participation_id) do nothing
  returning id into v_run;
  if v_run is null then
    return null;
  end if;
  return public.engage_flow_run_json(v_run);
end
$$;

-- ---------------------------------------------------------------------------
-- Start events
-- ---------------------------------------------------------------------------

-- The trigger node of a campaign's live flow, or null when the campaign or its flow isn't live.
-- Private.
create or replace function public.engage_flow_live_trigger(p_org uuid, p_campaign uuid)
returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select n
  from public.campaign_flows f
  join public.campaigns c on c.id = f.campaign_id and c.lifecycle = 'published'
  join public.campaign_flow_versions fv
    on fv.campaign_id = f.campaign_id and fv.version = f.published_version
  cross join lateral jsonb_array_elements(fv.graph -> 'nodes') n
  where f.organization_id = p_org and f.campaign_id = p_campaign
    and f.published_version is not null and n ->> 'type' like 'trigger.%'
  limit 1
$$;

-- Emits a start event for each active participant of the campaign who has no journey and no
-- start event of this type yet, optionally only members of one segment. The event's target is
-- the participation, so its idempotency key (type:participation) makes a repeat a no-op.
-- Returns how many were emitted. Private.
create or replace function public.engage_flow_emit_starts(
  p_org uuid, p_campaign uuid, p_type text, p_segment uuid, p_metadata jsonb
) returns integer
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_part  record;
  v_n     integer := 0;
begin
  for v_part in
    select p.id, p.customer_id from public.participations p
    where p.organization_id = p_org and p.campaign_id = p_campaign and p.status = 'active'
      and not exists (select 1 from public.flow_runs r where r.participation_id = p.id)
      and not exists (
        select 1 from public.domain_events e
        where e.organization_id = p_org and e.idempotency_key = p_type || ':' || p.id::text)
      and (p_segment is null
        or public.engage_customer_segment_ids(p_org, p.customer_id) ? p_segment::text)
    order by p.joined_at
    limit 20000
  loop
    perform public.engage_emit_event(
      p_org, p_type, 'participation', v_part.id, v_part.customer_id, p_campaign, null, p_metadata
    );
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;

-- Manual start: staff with campaigns.manage start the journey for everyone who joined and has
-- not started it, or only for members of one segment. The live flow must start with
-- trigger.manual. Returns how many journeys were queued, or raises a coded error.
create or replace function public.engage_flow_start_manually(p_campaign uuid, p_segment uuid)
returns integer
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org      uuid;
  v_trigger  jsonb;
begin
  select c.organization_id into v_org from public.campaigns c where c.id = p_campaign;
  if v_org is null or not public.engage_is_current_org(v_org)
     or not public.engage_has_org_permission(v_org, 'campaigns.manage') then
    raise exception 'FLOW_NOT_FOUND: Campaign not found.' using errcode = 'P0001';
  end if;
  v_trigger := public.engage_flow_live_trigger(v_org, p_campaign);
  if v_trigger is null or v_trigger ->> 'type' <> 'trigger.manual' then
    raise exception 'FLOW_NOT_MANUAL: The live journey doesn''t start by hand. Publish a flow that starts with "Manual start" first.'
      using errcode = 'P0001';
  end if;
  if p_segment is not null and not exists (
    select 1 from public.customer_segments s
    where s.organization_id = v_org and s.id = p_segment and s.status = 'active'
  ) then
    raise exception 'FLOW_SEGMENT_NOT_FOUND: That segment doesn''t exist or is archived.'
      using errcode = 'P0001';
  end if;
  return public.engage_flow_emit_starts(
    v_org, p_campaign, 'flow.manual_start', p_segment,
    jsonb_build_object('segmentId', p_segment)
  );
end
$$;

-- Scheduled starts that are due: for each live flow whose trigger is trigger.scheduled and whose
-- start time has passed, emits start events once per published version. Returns how many flows
-- fired. Rows are locked so two workers never fire the same flow. For the worker only.
create or replace function public.engage_flow_fire_schedules(p_limit integer) returns integer
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_flow  record;
  v_n     integer := 0;
  v_seg   text;
begin
  for v_flow in
    select f.organization_id, f.campaign_id, f.published_version, n -> 'config' as config
    from public.campaign_flows f
    join public.campaigns c on c.id = f.campaign_id and c.lifecycle = 'published'
    join public.campaign_flow_versions fv
      on fv.campaign_id = f.campaign_id and fv.version = f.published_version
    cross join lateral jsonb_array_elements(fv.graph -> 'nodes') n
    where f.published_version is not null
      and f.schedule_fired_version is distinct from f.published_version
      and n ->> 'type' = 'trigger.scheduled'
      and n -> 'config' ->> 'startAt' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}'
      and (n -> 'config' ->> 'startAt')::timestamptz <= now()
    order by f.campaign_id
    limit least(greatest(coalesce(p_limit, 20), 1), 100)
    for update of f skip locked
  loop
    update public.campaign_flows set schedule_fired_version = v_flow.published_version
    where campaign_id = v_flow.campaign_id;
    v_seg := nullif(v_flow.config ->> 'segmentId', '');
    perform public.engage_flow_emit_starts(
      v_flow.organization_id, v_flow.campaign_id, 'flow.scheduled_start',
      case when v_seg ~ '^[0-9a-f-]{36}$' then v_seg::uuid end,
      jsonb_build_object('version', v_flow.published_version, 'startAt', v_flow.config ->> 'startAt')
    );
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;

-- A call to a campaign's journey webhook (no sign-in; the key is the proof). `p_kind` is
-- 'start' (trigger.webhook) or 'purchase' (trigger.purchase). The customer is found by id or
-- by email among the organization's customers and must be an active participant without a
-- journey. Returns {status}: started (a start call was queued), recorded (a purchase was queued;
-- the trigger's minimum decides whether it starts the journey), already_started, duplicate (the
-- same order again), not_participant, wrong_trigger, not_live, or invalid_key (also for an
-- unknown campaign, so keys can't be probed per campaign).
create or replace function public.engage_flow_webhook(
  p_campaign uuid, p_key_hash text, p_kind text, p_customer uuid, p_email text,
  p_amount numeric, p_currency text, p_order text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_flow     public.campaign_flows%rowtype;
  v_trigger  jsonb;
  v_part     public.participations%rowtype;
  v_type     text;
  v_wanted   text;
  v_target   uuid;
begin
  select * into v_flow from public.campaign_flows f where f.campaign_id = p_campaign;
  if not found or v_flow.webhook_key_hash is null or p_key_hash is null
     or v_flow.webhook_key_hash <> p_key_hash then
    return jsonb_build_object('status', 'invalid_key');
  end if;
  if p_kind not in ('start', 'purchase')
     or (p_kind = 'purchase' and (p_amount is null or p_amount < 0 or coalesce(p_order, '') = '')) then
    raise exception 'FLOW_WEBHOOK_INVALID: A purchase needs an amount and an order id.'
      using errcode = 'P0001';
  end if;
  v_trigger := public.engage_flow_live_trigger(v_flow.organization_id, p_campaign);
  if v_trigger is null then
    return jsonb_build_object('status', 'not_live');
  end if;
  v_type := case p_kind when 'start' then 'flow.webhook' else 'purchase.recorded' end;
  v_wanted := case p_kind when 'start' then 'trigger.webhook' else 'trigger.purchase' end;
  if v_trigger ->> 'type' <> v_wanted then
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
  if exists (select 1 from public.flow_runs r where r.participation_id = v_part.id) then
    return jsonb_build_object('status', 'already_started');
  end if;
  -- A plain call targets the participation (one start call each). A purchase targets the order,
  -- so the same order is recorded once but a later, larger order can still start the journey
  -- when an earlier one was under the trigger's minimum.
  v_target := case p_kind
    when 'start' then v_part.id
    else md5(v_part.id::text || ':' || p_order)::uuid end;
  if exists (
    select 1 from public.domain_events e
    where e.organization_id = v_part.organization_id
      and e.idempotency_key = v_type || ':' || v_target::text) then
    return jsonb_build_object('status', case p_kind when 'start' then 'already_started' else 'duplicate' end);
  end if;

  perform public.engage_emit_event(
    v_part.organization_id, v_type, case p_kind when 'start' then 'participation' else 'purchase' end,
    v_target, v_part.customer_id, p_campaign, null,
    case p_kind when 'purchase' then jsonb_build_object(
      'participationId', v_part.id, 'amount', p_amount, 'currency', upper(p_currency),
      'orderId', p_order)
    else '{}'::jsonb end
  );
  return jsonb_build_object('status', case p_kind when 'start' then 'started' else 'recorded' end);
end
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- Managers rotate the webhook key through the API (the update policy checks campaigns.manage).
-- schedule_fired_version is written only by engage_flow_fire_schedules.
grant update (webhook_key_hash, webhook_key_hint, webhook_key_created_at)
on public.campaign_flows to engage_app;

revoke execute on function
  public.engage_flow_open_run(uuid, integer),
  public.engage_flow_live_trigger(uuid, uuid),
  public.engage_flow_emit_starts(uuid, uuid, text, uuid, jsonb),
  public.engage_flow_start_manually(uuid, uuid),
  public.engage_flow_fire_schedules(integer),
  public.engage_flow_webhook(uuid, text, text, uuid, text, numeric, text, text)
from public, anon, authenticated;

grant execute on function
  public.engage_flow_open_run(uuid, integer),
  public.engage_flow_fire_schedules(integer)
to engage_worker;
-- Manual starts are permission-checked inside; the webhook is checked by its key.
grant execute on function
  public.engage_flow_start_manually(uuid, uuid),
  public.engage_flow_webhook(uuid, text, text, uuid, text, numeric, text, text)
to engage_app;
