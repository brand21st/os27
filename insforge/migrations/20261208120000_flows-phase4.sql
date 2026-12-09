-- Campaign flows, phase 4: messages (email, SMS, WhatsApp) with consent and opt-out checks,
-- aggregate journey insights for organisers and sponsors, and the organiser's journey view.
-- Additive: one new table, new functions, and create-or-replace of engage_flow_apply (same
-- signature, one new effect).

-- One row per message step a run passed. Addresses are not stored: the worker reads the
-- customer's current email or phone when it sends, after checking consent again.
create table public.flow_messages (
  id                      uuid primary key default gen_random_uuid(),
  organization_id         uuid not null,
  campaign_id             uuid not null,
  run_id                  uuid not null,
  node_id                 text not null,
  customer_id             uuid not null,
  channel                 text not null,
  status                  text not null,
  skip_reason             text,
  content                 jsonb not null,
  provider                text,
  provider_message_id     text,
  attempts                integer not null default 0,
  next_attempt_at         timestamptz not null default now(),
  lease_until             timestamptz,
  last_error              text,
  unsubscribe_token_hash  text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  sent_at                 timestamptz,
  constraint flow_messages_run_fk foreign key (organization_id, run_id)
    references public.flow_runs (organization_id, id) on delete cascade,
  constraint flow_messages_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint flow_messages_run_node_key unique (run_id, node_id),
  constraint flow_messages_channel_check check (channel in ('email', 'sms', 'whatsapp')),
  constraint flow_messages_status_check
    check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  constraint flow_messages_skip_reason_check check (
    (status = 'skipped' and skip_reason in ('no_consent', 'opted_out', 'no_contact', 'customer_inactive'))
    or (status <> 'skipped' and skip_reason is null)),
  constraint flow_messages_content_object check (jsonb_typeof(content) = 'object'),
  constraint flow_messages_attempts_range check (attempts between 0 and 20),
  constraint flow_messages_error_length check (char_length(last_error) <= 500),
  constraint flow_messages_provider_length check (char_length(provider) <= 40),
  constraint flow_messages_provider_id_length check (char_length(provider_message_id) <= 200),
  constraint flow_messages_token_hash_format check (unsubscribe_token_hash ~ '^[0-9a-f]{64}$'),
  constraint flow_messages_node_id_format check (node_id ~ '^[A-Za-z0-9_-]{1,64}$')
);

create index flow_messages_due_idx on public.flow_messages (next_attempt_at)
  where status in ('queued', 'sending');
create index flow_messages_campaign_idx on public.flow_messages (organization_id, campaign_id, node_id);
create unique index flow_messages_token_key on public.flow_messages (unsubscribe_token_hash)
  where unsubscribe_token_hash is not null;

create trigger flow_messages_touch before update on public.flow_messages
  for each row execute function public.engage_touch_updated_at();

-- Why a message may not go to this customer on this channel right now; null when it may.
-- Consent is the latest row per purpose: none means never asked, "withdrawn" means opted out.
create or replace function public.engage_flow_message_block(p_org uuid, p_customer uuid, p_channel text)
returns text
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select case
    when cu.id is null or cu.status <> 'active' then 'customer_inactive'
    when cc.status is null then 'no_consent'
    when cc.status <> 'granted' then 'opted_out'
    when nullif(btrim(case p_channel when 'email' then cu.email else cu.phone end), '') is null
      then 'no_contact'
  end
  from (select 1) one
  left join public.customers cu on cu.organization_id = p_org and cu.id = p_customer
  left join public.consent_current cc
    on cc.organization_id = p_org and cc.customer_id = p_customer
   and cc.purpose = case p_channel
     when 'email' then 'marketing_email'
     when 'sms' then 'marketing_sms'
     when 'whatsapp' then 'marketing_whatsapp' end
$$;

-- Queues (or records as skipped) the message for a run's step. Private: called only by
-- engage_flow_apply. A step queues at most one message per run.
create or replace function public.engage_flow_enqueue_message(
  p_run uuid, p_org uuid, p_customer uuid, p_campaign uuid, p_node text, p_message jsonb
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_channel text := p_message ->> 'channel';
  v_reason  text;
begin
  if jsonb_typeof(p_message) <> 'object' or v_channel is null
     or v_channel not in ('email', 'sms', 'whatsapp')
     or octet_length(p_message::text) > 8000 then
    raise exception 'FLOW_EFFECT_INVALID: Message is not valid.' using errcode = 'P0001';
  end if;
  v_reason := public.engage_flow_message_block(p_org, p_customer, v_channel);
  insert into public.flow_messages (
    organization_id, campaign_id, run_id, node_id, customer_id, channel, status, skip_reason, content
  ) values (
    p_org, p_campaign, p_run, p_node, p_customer, v_channel,
    case when v_reason is null then 'queued' else 'skipped' end, v_reason, p_message
  )
  on conflict (run_id, node_id) do nothing;
end
$$;

-- Leases due messages to the sender. Consent and contact details are checked again here, so
-- an opt-out between queueing and sending always wins. Returns a fresh unsubscribe token per
-- lease; only its hash is stored.
create or replace function public.engage_flow_claim_messages(p_limit integer, p_lease_seconds integer)
returns table (
  id uuid, channel text, recipient text, content jsonb, customer_name text, campaign_name text,
  unsubscribe_token text, attempts integer
)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_msg    public.flow_messages%rowtype;
  v_reason text;
  v_token  text;
begin
  for v_msg in
    select m.* from public.flow_messages m
    where (m.status = 'queued' and m.next_attempt_at <= now())
       or (m.status = 'sending' and m.lease_until < now())
    order by m.next_attempt_at
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
    for update skip locked
  loop
    v_reason := public.engage_flow_message_block(v_msg.organization_id, v_msg.customer_id, v_msg.channel);
    if v_reason is not null then
      update public.flow_messages m
      set status = 'skipped', skip_reason = v_reason, lease_until = null
      where m.id = v_msg.id;
      continue;
    end if;
    v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    update public.flow_messages m
    set status = 'sending',
        lease_until = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 60), 5), 600)),
        unsubscribe_token_hash = encode(sha256(convert_to(v_token, 'UTF8')), 'hex')
    where m.id = v_msg.id;

    return query
      select v_msg.id, v_msg.channel,
        btrim(case v_msg.channel when 'email' then cu.email else cu.phone end),
        v_msg.content,
        coalesce(nullif(split_part(btrim(coalesce(cu.display_name, '')), ' ', 1), ''), 'there'),
        c.name, v_token, v_msg.attempts
      from public.customers cu
      join public.campaigns c on c.organization_id = v_msg.organization_id and c.id = v_msg.campaign_id
      where cu.organization_id = v_msg.organization_id and cu.id = v_msg.customer_id;
  end loop;
end
$$;

-- Records a delivery attempt. Transient failures retry with backoff (1, 2, 4, 8 minutes);
-- permanent failures and the fifth failure end as "failed". Only leased messages change.
create or replace function public.engage_flow_message_result(
  p_id uuid, p_ok boolean, p_provider text, p_provider_message_id text, p_error text,
  p_permanent boolean
) returns text
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_msg public.flow_messages%rowtype;
begin
  select * into v_msg from public.flow_messages m where m.id = p_id for update;
  if not found or v_msg.status <> 'sending' then
    return 'stale';
  end if;
  if p_ok then
    update public.flow_messages m
    set status = 'sent', sent_at = now(), lease_until = null, last_error = null,
        attempts = m.attempts + 1, provider = left(p_provider, 40),
        provider_message_id = left(p_provider_message_id, 200)
    where m.id = p_id;
    return 'sent';
  end if;
  if coalesce(p_permanent, false) or v_msg.attempts + 1 >= 5 then
    update public.flow_messages m
    set status = 'failed', lease_until = null, attempts = m.attempts + 1,
        provider = left(p_provider, 40), last_error = left(coalesce(p_error, 'Send failed'), 500)
    where m.id = p_id;
    return 'failed';
  end if;
  update public.flow_messages m
  set status = 'queued', lease_until = null, attempts = m.attempts + 1,
      provider = left(p_provider, 40), last_error = left(coalesce(p_error, 'Send failed'), 500),
      next_attempt_at = now() + make_interval(mins => power(2, m.attempts)::int)
  where m.id = p_id;
  return 'retry';
end
$$;

-- One-click opt-out from a message's link. Withdraws the consent for that message's channel
-- (append-only, like every consent change). Idempotent; unknown tokens return null.
create or replace function public.engage_unsubscribe(p_token text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_msg     public.flow_messages%rowtype;
  v_purpose text;
  v_already boolean;
  v_org     text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select * into v_msg from public.flow_messages m
  where m.unsubscribe_token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if not found then
    return null;
  end if;
  v_purpose := case v_msg.channel
    when 'email' then 'marketing_email' when 'sms' then 'marketing_sms' else 'marketing_whatsapp' end;
  select coalesce(cc.status <> 'granted', true) into v_already
  from (select 1) one
  left join public.consent_current cc
    on cc.organization_id = v_msg.organization_id and cc.customer_id = v_msg.customer_id
   and cc.purpose = v_purpose;
  if not v_already then
    insert into public.consents (organization_id, customer_id, purpose, status, source)
    values (v_msg.organization_id, v_msg.customer_id, v_purpose, 'withdrawn', 'unsubscribe');
  end if;
  select o.name into v_org from public.organizations o where o.id = v_msg.organization_id;
  return jsonb_build_object('channel', v_msg.channel, 'organization', v_org,
    'alreadyOptedOut', v_already);
end
$$;

-- Aggregate journey results for a campaign: counts only, never who. Organisers, analysts and
-- sponsors (analytics.aggregate.read) may read it; null for anyone else.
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
        group by g.node_id) x), '{}'::jsonb)
  ) end
$$;

-- Same as phase 3, plus the send_message effect.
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
    elsif v_kind = 'send_message' then
      perform public.engage_flow_enqueue_message(
        v_run.id, v_run.organization_id, v_run.customer_id, v_run.campaign_id, v_node,
        v_effect -> 'message'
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
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on public.flow_messages from public, anon, authenticated;
grant select on public.flow_messages to engage_app;
alter table public.flow_messages enable row level security;
-- Who was messaged is row-level customer data: campaign managers and analysts only.
create policy flow_messages_select on public.flow_messages for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'campaigns.manage')
      or public.engage_has_org_permission(organization_id, 'analytics.read')));

revoke execute on function
  public.engage_flow_message_block(uuid, uuid, text),
  public.engage_flow_enqueue_message(uuid, uuid, uuid, uuid, text, jsonb),
  public.engage_flow_claim_messages(integer, integer),
  public.engage_flow_message_result(uuid, boolean, text, text, text, boolean),
  public.engage_unsubscribe(text),
  public.engage_flow_insights(uuid)
from public, anon, authenticated;

grant execute on function
  public.engage_flow_claim_messages(integer, integer),
  public.engage_flow_message_result(uuid, boolean, text, text, text, boolean)
to engage_worker;
-- The API serves the opt-out page (no sign-in) and aggregate insights (permission-checked inside).
grant execute on function public.engage_unsubscribe(text), public.engage_flow_insights(uuid)
to engage_app;
