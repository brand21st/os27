-- Campaign flows, phase 10: automation and outputs. Outgoing webhook requests (signed, sent by
-- the worker with retries), customer profile fields ("Update customer" and If / Else rules),
-- "Campaign completed", engagement events, redirect endings and AI-drafted content.
-- Additive: three new tables, new functions, and create-or-replace of engage_flow_run_json,
-- engage_flow_apply, engage_flow_event_context and engage_flow_insights with the same
-- signatures.

-- ---------------------------------------------------------------------------
-- Profile fields. Organisation-defined key/value pairs such as tier = gold. Names, email and
-- phone stay in customers and are never changed by a journey.
-- ---------------------------------------------------------------------------

create table public.customer_attributes (
  organization_id  uuid not null,
  customer_id      uuid not null,
  key              text not null,
  value            text not null,
  source           text not null,
  updated_at       timestamptz not null default now(),
  constraint customer_attributes_pkey primary key (customer_id, key),
  constraint customer_attributes_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint customer_attributes_key_format check (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  constraint customer_attributes_value_check
    check (char_length(value) between 1 and 100 and value !~ '[[:cntrl:]]'),
  constraint customer_attributes_source_length check (char_length(source) <= 100)
);
create index customer_attributes_org_key_idx on public.customer_attributes (organization_id, key);

-- Sets, clears and removes for one "Update customer" step. Private: called only by
-- engage_flow_apply. A customer keeps at most 50 fields; new names beyond that are skipped.
create or replace function public.engage_flow_update_customer(
  p_org uuid, p_customer uuid, p_campaign uuid, p_set jsonb, p_remove_tags jsonb
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_item   jsonb;
  v_key    text;
  v_value  text;
  v_tag    text;
begin
  if jsonb_typeof(coalesce(p_set, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_set, '[]'::jsonb)) > 5
     or jsonb_typeof(coalesce(p_remove_tags, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_remove_tags, '[]'::jsonb)) > 10 then
    raise exception 'FLOW_EFFECT_INVALID: Customer update is not valid.' using errcode = 'P0001';
  end if;
  for v_item in select * from jsonb_array_elements(coalesce(p_set, '[]'::jsonb)) loop
    v_key := v_item ->> 'key';
    v_value := btrim(coalesce(v_item ->> 'value', ''));
    if coalesce(v_key, '') !~ '^[a-z][a-z0-9_]{0,39}$' or char_length(v_value) > 100
       or v_value ~ '[[:cntrl:]]' then
      raise exception 'FLOW_EFFECT_INVALID: Profile field is not valid.' using errcode = 'P0001';
    end if;
    if v_value = '' then
      delete from public.customer_attributes a where a.customer_id = p_customer and a.key = v_key;
    elsif exists (select 1 from public.customer_attributes a where a.customer_id = p_customer and a.key = v_key)
       or (select count(*) from public.customer_attributes a where a.customer_id = p_customer) < 50 then
      insert into public.customer_attributes (organization_id, customer_id, key, value, source)
      values (p_org, p_customer, v_key, v_value, 'flow:' || p_campaign)
      on conflict (customer_id, key) do update
        set value = excluded.value, source = excluded.source, updated_at = now();
    end if;
  end loop;
  for v_tag in select * from jsonb_array_elements_text(coalesce(p_remove_tags, '[]'::jsonb)) loop
    if v_tag !~ '^[a-z0-9][a-z0-9_-]{0,39}$' then
      raise exception 'FLOW_EFFECT_INVALID: Tag is not valid.' using errcode = 'P0001';
    end if;
    delete from public.customer_tags t
    where t.organization_id = p_org and t.customer_id = p_customer and t.tag = v_tag;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Outgoing webhooks. Each campaign has one signing secret; the worker signs every request
-- body with it (HMAC-SHA256). The secret is stored because signing needs it; nothing but the
-- definer functions below can read it, and the API shows it only once, when it is created.
-- ---------------------------------------------------------------------------

create table public.flow_signing_secrets (
  campaign_id      uuid primary key,
  organization_id  uuid not null,
  secret           text not null,
  hint             text not null,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  constraint flow_signing_secrets_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint flow_signing_secrets_secret_format check (secret ~ '^whsec_[A-Za-z0-9_-]{40,64}$'),
  constraint flow_signing_secrets_hint_format check (hint ~ '^[A-Za-z0-9_-]{4}$')
);

-- Whether the campaign has a signing secret (never the secret itself).
create or replace function public.engage_flow_signing_secret(p_campaign uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select case when c.id is null then null else jsonb_build_object(
    'configured', s.campaign_id is not null,
    'hint', s.hint,
    'createdAt', s.created_at) end
  from (select 1) one
  left join public.campaigns c on c.id = p_campaign
    and public.engage_is_current_org(c.organization_id)
    and public.engage_has_org_permission(c.organization_id, 'campaigns.manage')
  left join public.flow_signing_secrets s on s.campaign_id = c.id
$$;

-- Stores a new signing secret (made by the API), replacing the old one at once.
create or replace function public.engage_flow_rotate_signing_secret(p_campaign uuid, p_secret text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org   uuid;
  v_row   public.flow_signing_secrets%rowtype;
begin
  select c.organization_id into v_org from public.campaigns c
  where c.id = p_campaign
    and public.engage_is_current_org(c.organization_id)
    and public.engage_has_org_permission(c.organization_id, 'campaigns.manage');
  if v_org is null then
    return null;
  end if;
  if coalesce(p_secret, '') !~ '^whsec_[A-Za-z0-9_-]{40,64}$' then
    raise exception 'FLOW_SECRET_INVALID: Signing secret is not valid.' using errcode = 'P0001';
  end if;
  insert into public.flow_signing_secrets (campaign_id, organization_id, secret, hint, created_by)
  values (p_campaign, v_org, p_secret, right(p_secret, 4), public.engage_current_user_id())
  on conflict (campaign_id) do update
    set secret = excluded.secret, hint = excluded.hint, created_by = excluded.created_by,
        created_at = now()
  returning * into v_row;
  return jsonb_build_object('configured', true, 'hint', v_row.hint, 'createdAt', v_row.created_at);
end
$$;

create table public.flow_webhook_requests (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  campaign_id      uuid not null,
  run_id           uuid not null,
  node_id          text not null,
  customer_id      uuid not null,
  url              text not null,
  event            text not null,
  include_contact  boolean not null default false,
  status           text not null default 'queued',
  attempts         integer not null default 0,
  next_attempt_at  timestamptz not null default now(),
  lease_until      timestamptz,
  response_status  integer,
  last_error       text,
  created_at       timestamptz not null default now(),
  completed_at     timestamptz,
  constraint flow_webhook_requests_run_fk foreign key (organization_id, run_id)
    references public.flow_runs (organization_id, id) on delete cascade,
  constraint flow_webhook_requests_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint flow_webhook_requests_run_node_key unique (run_id, node_id),
  constraint flow_webhook_requests_node_id_format check (node_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint flow_webhook_requests_url_check
    check (char_length(url) <= 500 and url ~ '^https://[^\s/?#@]+([/?#]\S*)?$'),
  constraint flow_webhook_requests_event_format check (event ~ '^[a-z0-9][a-z0-9_.-]{1,59}$'),
  constraint flow_webhook_requests_status_check
    check (status in ('queued', 'sending', 'delivered', 'failed', 'expired')),
  constraint flow_webhook_requests_attempts_range check (attempts between 0 and 10),
  constraint flow_webhook_requests_response_range check (response_status between 100 and 599),
  constraint flow_webhook_requests_error_format check (last_error ~ '^[a-z_]{1,40}$')
);
create index flow_webhook_requests_due_idx on public.flow_webhook_requests (next_attempt_at)
  where status in ('queued', 'sending');
create index flow_webhook_requests_campaign_idx
  on public.flow_webhook_requests (organization_id, campaign_id, node_id);

-- Records a "Webhook request" step's call. Private: called only by engage_flow_apply.
create or replace function public.engage_flow_request_webhook(
  p_run uuid, p_org uuid, p_customer uuid, p_campaign uuid, p_node text, p_url text,
  p_event text, p_include_contact boolean
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if coalesce(p_url, '') !~ '^https://[^\s/?#@]+([/?#]\S*)?$' or char_length(p_url) > 500
     or coalesce(p_event, '') !~ '^[a-z0-9][a-z0-9_.-]{1,59}$' then
    raise exception 'FLOW_EFFECT_INVALID: Webhook request is not valid.' using errcode = 'P0001';
  end if;
  insert into public.flow_webhook_requests (
    organization_id, campaign_id, run_id, node_id, customer_id, url, event, include_contact
  ) values (p_org, p_campaign, p_run, p_node, p_customer, p_url, p_event, coalesce(p_include_contact, false))
  on conflict (run_id, node_id) do nothing;
end
$$;

-- Ends a request and emits flow.webhook_done, which the waiting step picks up. Private.
create or replace function public.engage_flow_webhook_finish(
  p_id uuid, p_ok boolean, p_status integer, p_reason text
) returns text
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_req    public.flow_webhook_requests%rowtype;
  v_event  uuid := gen_random_uuid();
  v_key    text;
begin
  update public.flow_webhook_requests w
  set status = case when p_ok then 'delivered' else 'failed' end,
      response_status = case when p_status between 100 and 599 then p_status end,
      last_error = case when p_ok then null else p_reason end,
      lease_until = null, completed_at = now()
  where w.id = p_id
  returning * into v_req;
  v_key := 'flow.webhook_done:' || p_id;
  insert into public.domain_events (
    id, organization_id, type, customer_id, campaign_id, source, metadata, idempotency_key
  ) values (
    v_event, v_req.organization_id, 'flow.webhook_done', v_req.customer_id, v_req.campaign_id, 'flow',
    jsonb_build_object(
      'targetType', 'flow_run', 'targetId', v_req.run_id, 'nodeId', v_req.node_id,
      'requestId', v_req.id, 'ok', p_ok, 'status', v_req.response_status,
      'reason', case when p_ok then null else p_reason end),
    v_key
  )
  on conflict (organization_id, idempotency_key) do nothing;
  if found then
    insert into public.outbox (event_id, organization_id, topic, payload)
    values (v_event, v_req.organization_id, 'flow.webhook_done', jsonb_build_object(
      'id', v_event, 'type', 'flow.webhook_done', 'organizationId', v_req.organization_id,
      'occurredAt', now()));
  end if;
  return v_req.status;
end
$$;

-- Leases due requests to the worker with the campaign's secret and the body to send.
-- Requests whose journey has moved on (the step timed out) are closed as expired; a campaign
-- without a signing secret fails the request at once (reason no_secret).
create or replace function public.engage_flow_claim_webhooks(p_limit integer, p_lease_seconds integer)
returns table (
  id uuid, organization_id uuid, url text, event text, secret text, payload jsonb, attempts integer
)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_req     public.flow_webhook_requests%rowtype;
  v_run     public.flow_runs%rowtype;
  v_secret  text;
  v_payload jsonb;
begin
  for v_req in
    select w.* from public.flow_webhook_requests w
    where (w.status = 'queued' and w.next_attempt_at <= now())
       or (w.status = 'sending' and w.lease_until < now())
    order by w.next_attempt_at
    limit least(greatest(coalesce(p_limit, 20), 1), 100)
    for update skip locked
  loop
    select * into v_run from public.flow_runs r where r.id = v_req.run_id;
    if v_run.status is distinct from 'waiting' or v_run.state ->> 'nodeId' is distinct from v_req.node_id then
      update public.flow_webhook_requests w
      set status = 'expired', lease_until = null, completed_at = now() where w.id = v_req.id;
      continue;
    end if;
    select s.secret into v_secret from public.flow_signing_secrets s where s.campaign_id = v_req.campaign_id;
    if v_secret is null then
      perform public.engage_flow_webhook_finish(v_req.id, false, null, 'no_secret');
      continue;
    end if;
    update public.flow_webhook_requests w
    set status = 'sending', attempts = w.attempts + 1,
        lease_until = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 60), 10), 900))
    where w.id = v_req.id;
    select jsonb_build_object(
      'id', v_req.id,
      'event', v_req.event,
      'occurredAt', now(),
      'attempt', v_req.attempts + 1,
      'campaign', jsonb_build_object('id', c.id, 'name', c.name),
      'journey', jsonb_build_object('id', v_req.run_id, 'step', v_req.node_id),
      'customer', jsonb_build_object(
        'id', cu.id,
        'attributes', coalesce((
          select jsonb_object_agg(a.key, a.value) from public.customer_attributes a
          where a.customer_id = cu.id), '{}'::jsonb))
        || case when v_req.include_contact and cu.status = 'active' then jsonb_build_object(
             'name', cu.display_name, 'email', cu.email, 'phone', cu.phone)
           else '{}'::jsonb end)
    into v_payload
    from public.campaigns c, public.customers cu
    where c.id = v_req.campaign_id and cu.organization_id = v_req.organization_id
      and cu.id = v_req.customer_id;
    return query select v_req.id, v_req.organization_id, v_req.url, v_req.event, v_secret, v_payload,
      v_req.attempts + 1;
  end loop;
end
$$;

-- The worker's report on one attempt. A failure the worker marks retryable is tried again
-- (3 attempts: now, after 30 seconds, after 2 minutes); otherwise the request ends.
-- Returns delivered, failed, retry or stale.
create or replace function public.engage_flow_webhook_result(
  p_id uuid, p_ok boolean, p_status integer, p_reason text, p_retry boolean
) returns text
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_req     public.flow_webhook_requests%rowtype;
  v_reason  text := case when coalesce(p_reason, '') ~ '^[a-z_]{1,40}$' then p_reason else 'error' end;
begin
  select * into v_req from public.flow_webhook_requests w where w.id = p_id for update;
  if not found or v_req.status <> 'sending' then
    return 'stale';
  end if;
  if not coalesce(p_ok, false) and coalesce(p_retry, false) and v_req.attempts < 3 then
    update public.flow_webhook_requests w
    set status = 'queued', lease_until = null,
        next_attempt_at = now() + make_interval(secs => 30 * power(4, v_req.attempts - 1)),
        response_status = case when p_status between 100 and 599 then p_status end,
        last_error = v_reason
    where w.id = p_id;
    return 'retry';
  end if;
  return public.engage_flow_webhook_finish(p_id, coalesce(p_ok, false), p_status, v_reason);
end
$$;

-- ---------------------------------------------------------------------------
-- Facts: as phase 9, plus profile fields and the campaigns whose journey the
-- customer completed.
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
          and o.status = 'completed'), '[]'::jsonb)
    )
  )
  from public.flow_runs r
  join public.campaign_flow_versions v on v.campaign_id = r.campaign_id and v.version = r.flow_version
  join public.campaigns c on c.id = r.campaign_id
  where r.id = p_run
$$;

-- ---------------------------------------------------------------------------
-- Applying a step: as phase 9, plus track_engagement, call_webhook and update_customer.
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
    elsif v_kind in ('track_conversion', 'goal_reached', 'track_revenue', 'track_engagement') then
      v_type := case v_kind when 'track_conversion' then 'flow.conversion'
                            when 'goal_reached' then 'flow.goal_reached'
                            when 'track_engagement' then 'flow.engagement'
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
    elsif v_kind = 'call_webhook' then
      perform public.engage_flow_request_webhook(
        v_run.id, v_run.organization_id, v_run.customer_id, v_run.campaign_id, v_node,
        v_effect ->> 'url', v_effect ->> 'event', (v_effect ->> 'includeContact')::boolean
      );
    elsif v_kind = 'update_customer' then
      perform public.engage_flow_update_customer(
        v_run.organization_id, v_run.customer_id, v_run.campaign_id,
        v_effect -> 'set', v_effect -> 'removeTags'
      );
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
-- Routing: as phase 9, plus completed journeys for "Campaign completed" steps in
-- other campaigns.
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
    and (
      (r.campaign_id = v_campaign and (
        (r.status = 'waiting' and v_event.type = any (r.waiting_for))
        or (r.status = 'active' and r.state ->> 'nodeId' is null)))
      -- A completed journey also moves the customer's journeys in other campaigns that wait
      -- for it ("Campaign completed").
      or (v_event.type = 'flow_run.completed' and r.campaign_id is distinct from v_campaign
          and r.status = 'waiting' and v_event.type = any (r.waiting_for))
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
-- Insights: as phase 9, plus engagements and webhook calls.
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
        group by w.node_id) x), '{}'::jsonb)
  ) end
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on public.customer_attributes, public.flow_signing_secrets, public.flow_webhook_requests
  from public, anon, authenticated;

grant select on public.customer_attributes to engage_app;
alter table public.customer_attributes enable row level security;
create policy customer_attributes_select on public.customer_attributes for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'customers.read'));

-- Signing secrets: no table access at all; only the definer functions read or write them.
alter table public.flow_signing_secrets enable row level security;

grant select on public.flow_webhook_requests to engage_app;
alter table public.flow_webhook_requests enable row level security;
create policy flow_webhook_requests_select on public.flow_webhook_requests for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'campaigns.manage')
      or public.engage_has_org_permission(organization_id, 'analytics.read')));

revoke execute on function
  public.engage_flow_update_customer(uuid, uuid, uuid, jsonb, jsonb),
  public.engage_flow_signing_secret(uuid),
  public.engage_flow_rotate_signing_secret(uuid, text),
  public.engage_flow_request_webhook(uuid, uuid, uuid, uuid, text, text, text, boolean),
  public.engage_flow_webhook_finish(uuid, boolean, integer, text),
  public.engage_flow_claim_webhooks(integer, integer),
  public.engage_flow_webhook_result(uuid, boolean, integer, text, boolean)
from public, anon, authenticated;

-- Checked against the signed-in member's organization and permissions inside.
grant execute on function
  public.engage_flow_signing_secret(uuid),
  public.engage_flow_rotate_signing_secret(uuid, text)
to engage_app;

grant execute on function
  public.engage_flow_claim_webhooks(integer, integer),
  public.engage_flow_webhook_result(uuid, boolean, integer, text, boolean)
to engage_worker;
