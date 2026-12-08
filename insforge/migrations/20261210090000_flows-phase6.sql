-- Campaign flows, phase 6: web push notifications, managed segments that journeys change, and
-- AI steps that choose between options the organiser approved. Additive: new tables and
-- functions, two widened check constraints (a new message channel and a new segment kind) and
-- create-or-replace of existing functions with the same signatures.

-- ---------------------------------------------------------------------------
-- Managed segments: filled and emptied by journey steps instead of rules.
-- ---------------------------------------------------------------------------

alter table public.customer_segments
  add column kind text not null default 'rules';
alter table public.customer_segments
  add constraint customer_segments_kind_check check (kind in ('rules', 'managed'));
-- Rule segments keep the phase 5 shape; managed segments have no rules ('{}').
alter table public.customer_segments drop constraint customer_segments_definition_check;
alter table public.customer_segments
  add constraint customer_segments_definition_check check (
    (kind = 'rules'
      and jsonb_typeof(definition) = 'object'
      and definition ->> 'match' in ('all', 'any')
      and jsonb_typeof(definition -> 'rules') = 'array'
      and jsonb_array_length(definition -> 'rules') between 1 and 10)
    or (kind = 'managed' and definition = '{}'::jsonb));

create table public.customer_segment_members (
  organization_id  uuid not null,
  segment_id       uuid not null,
  customer_id      uuid not null,
  -- The journey that added the customer (kept as a plain id: runs may be deleted later).
  run_id           uuid,
  added_at         timestamptz not null default now(),
  primary key (segment_id, customer_id),
  constraint customer_segment_members_segment_fk foreign key (organization_id, segment_id)
    references public.customer_segments (organization_id, id) on delete cascade,
  constraint customer_segment_members_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade
);
create index customer_segment_members_customer_idx
  on public.customer_segment_members (organization_id, customer_id);

-- Active segments the customer is in: rule segments that match now, managed ones they belong to.
create or replace function public.engage_customer_segment_ids(p_org uuid, p_customer uuid)
returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select coalesce(jsonb_agg(s.id order by s.id), '[]'::jsonb)
  from (select public.engage_customer_profile(p_org, p_customer) as p) prof
  join public.customer_segments s on s.organization_id = p_org and s.status = 'active'
  where (s.kind = 'rules' and public.engage_segment_matches(s.definition, prof.p, now()))
     or (s.kind = 'managed' and exists (
       select 1 from public.customer_segment_members m
       where m.segment_id = s.id and m.customer_id = p_customer))
$$;

-- As phase 5, with managed segments counted by membership.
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
  select coalesce(jsonb_object_agg(s.id, case s.kind
      when 'managed' then (
        select count(*) from public.customer_segment_members m where m.segment_id = s.id)
      else (
        select count(*) from prof where public.engage_segment_matches(s.definition, prof.p, now()))
      end),
    '{}'::jsonb)
  into v_result
  from public.customer_segments s
  where s.organization_id = p_org and s.status = 'active';
  return v_result;
end
$$;

-- As phase 5, with managed segments counted by membership.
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
    select r.status, r.customer_id,
      public.engage_customer_profile(r.organization_id, r.customer_id) as p
    from public.flow_runs r join c on r.organization_id = c.organization_id and r.campaign_id = c.id
  ),
  seg as (
    select s.id, s.name, s.kind, s.definition from public.customer_segments s
    join c on s.organization_id = c.organization_id
    where s.status = 'active'
  ),
  counts as (
    select seg.id, seg.name,
      count(*) filter (where q.m) as n,
      count(*) filter (where q.m and q.status = 'completed') as done
    from seg
    cross join lateral (
      select prof.status,
        case seg.kind
          when 'managed' then exists (
            select 1 from public.customer_segment_members m
            where m.segment_id = seg.id and m.customer_id = prof.customer_id)
          else public.engage_segment_matches(seg.definition, prof.p, now())
        end as m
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
-- Web push: one row per browser a customer turned notifications on in, per organization.
-- The subscription itself is the opt-in; turning it off (or the browser dropping it) ends it.
-- ---------------------------------------------------------------------------

create table public.push_subscriptions (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  customer_id      uuid not null,
  endpoint         text not null,
  p256dh           text not null,
  auth             text not null,
  user_agent       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  last_sent_at     timestamptz,
  revoked_at       timestamptz,
  revoke_reason    text,
  constraint push_subscriptions_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint push_subscriptions_endpoint_key unique (organization_id, endpoint),
  constraint push_subscriptions_endpoint_check
    check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  constraint push_subscriptions_p256dh_check check (p256dh ~ '^[A-Za-z0-9_-]{40,200}={0,2}$'),
  constraint push_subscriptions_auth_check check (auth ~ '^[A-Za-z0-9_-]{10,100}={0,2}$'),
  constraint push_subscriptions_user_agent_length check (char_length(user_agent) <= 300),
  constraint push_subscriptions_revoked_check check (
    (revoked_at is null and revoke_reason is null)
    or (revoked_at is not null and revoke_reason in ('user', 'unsubscribe', 'gone')))
);
create index push_subscriptions_customer_idx
  on public.push_subscriptions (organization_id, customer_id) where revoked_at is null;

create trigger push_subscriptions_touch before update on public.push_subscriptions
  for each row execute function public.engage_touch_updated_at();

-- The signed-in customer turns notifications on for one organization in this browser.
create or replace function public.engage_push_subscribe(
  p_org uuid, p_endpoint text, p_p256dh text, p_auth text, p_user_agent text
) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer uuid;
begin
  select c.id into v_customer from public.customers c
  where c.organization_id = p_org and c.user_id = public.engage_current_user_id()
    and c.status = 'active';
  if v_customer is null then
    raise exception 'PUSH_NOT_A_CUSTOMER: Join one of this organizer''s campaigns first.'
      using errcode = 'P0001';
  end if;
  insert into public.push_subscriptions (organization_id, customer_id, endpoint, p256dh, auth, user_agent)
  values (p_org, v_customer, p_endpoint, p_p256dh, p_auth, left(nullif(btrim(p_user_agent), ''), 300))
  on conflict (organization_id, endpoint) do update
    set customer_id = excluded.customer_id, p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent, revoked_at = null, revoke_reason = null;
  return true;
end
$$;

-- Turns notifications off in this browser: for one organization, or all when p_org is null.
create or replace function public.engage_push_unsubscribe(p_org uuid, p_endpoint text)
returns integer
language sql security definer set search_path = pg_catalog, public, pg_temp
as $$
  with changed as (
    update public.push_subscriptions ps
    set revoked_at = now(), revoke_reason = 'user'
    from public.customers c
    where c.organization_id = ps.organization_id and c.id = ps.customer_id
      and c.user_id = public.engage_current_user_id()
      and ps.endpoint = p_endpoint and ps.revoked_at is null
      and (p_org is null or ps.organization_id = p_org)
    returning 1
  )
  select count(*)::integer from changed
$$;

-- Organizations the signed-in customer gets notifications from in this browser.
create or replace function public.engage_my_push_subscriptions(p_endpoint text)
returns table (organization_id uuid)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select ps.organization_id from public.push_subscriptions ps
  join public.customers c on c.organization_id = ps.organization_id and c.id = ps.customer_id
  where c.user_id = public.engage_current_user_id()
    and ps.endpoint = p_endpoint and ps.revoked_at is null
$$;

-- The push service says the subscription no longer exists (HTTP 404/410).
create or replace function public.engage_push_gone(p_subscription uuid) returns void
language sql security definer set search_path = pg_catalog, public, pg_temp
as $$
  update public.push_subscriptions
  set revoked_at = now(), revoke_reason = 'gone'
  where id = p_subscription and revoked_at is null
$$;

-- Messages: allow the push channel.
alter table public.flow_messages drop constraint flow_messages_channel_check;
alter table public.flow_messages add constraint flow_messages_channel_check
  check (channel in ('email', 'sms', 'whatsapp', 'push'));

-- As phase 4, plus push: deliverable while the customer has an active subscription.
create or replace function public.engage_flow_message_block(p_org uuid, p_customer uuid, p_channel text)
returns text
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select case
    when cu.id is null or cu.status <> 'active' then 'customer_inactive'
    when p_channel = 'push' then case when exists (
        select 1 from public.push_subscriptions ps
        where ps.organization_id = p_org and ps.customer_id = p_customer and ps.revoked_at is null)
      then null else 'no_contact' end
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

-- As phase 4, accepting push.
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
     or v_channel not in ('email', 'sms', 'whatsapp', 'push')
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

-- As phase 4. For push the recipient is a JSON list of the customer's active subscriptions
-- (newest five), which the worker sends to and reports gone ones back from.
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
        case v_msg.channel
          when 'email' then btrim(cu.email)
          when 'push' then (
            select jsonb_agg(jsonb_build_object(
              'id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))::text
            from (
              select ps.id, ps.endpoint, ps.p256dh, ps.auth from public.push_subscriptions ps
              where ps.organization_id = v_msg.organization_id and ps.customer_id = v_msg.customer_id
                and ps.revoked_at is null
              order by ps.updated_at desc limit 5) s)
          else btrim(cu.phone) end,
        v_msg.content,
        coalesce(nullif(split_part(btrim(coalesce(cu.display_name, '')), ' ', 1), ''), 'there'),
        c.name, v_token, v_msg.attempts
      from public.customers cu
      join public.campaigns c on c.organization_id = v_msg.organization_id and c.id = v_msg.campaign_id
      where cu.organization_id = v_msg.organization_id and cu.id = v_msg.customer_id;
  end loop;
end
$$;

-- As phase 4. For push, the "Turn off" action ends every active subscription the customer has
-- with that organization.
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
  if v_msg.channel = 'push' then
    with changed as (
      update public.push_subscriptions ps
      set revoked_at = now(), revoke_reason = 'unsubscribe'
      where ps.organization_id = v_msg.organization_id and ps.customer_id = v_msg.customer_id
        and ps.revoked_at is null
      returning 1
    )
    select count(*) = 0 into v_already from changed;
  else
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
  end if;
  select o.name into v_org from public.organizations o where o.id = v_msg.organization_id;
  return jsonb_build_object('channel', v_msg.channel, 'organization', v_org,
    'alreadyOptedOut', v_already);
end
$$;

-- ---------------------------------------------------------------------------
-- AI steps. One row per AI step a journey reached: what the AI was shown (facts that identify
-- nobody), what it chose and why, or why the fallback was used.
-- ---------------------------------------------------------------------------

create table public.flow_ai_decisions (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  campaign_id      uuid not null,
  run_id           uuid not null,
  node_id          text not null,
  customer_id      uuid not null,
  step             text not null,
  options          text[] not null,
  status           text not null default 'queued',
  choice           text,
  reason           text,
  fallback_reason  text,
  model            text,
  facts            jsonb,
  attempts         integer not null default 0,
  lease_until      timestamptz,
  created_at       timestamptz not null default now(),
  decided_at       timestamptz,
  constraint flow_ai_decisions_run_fk foreign key (organization_id, run_id)
    references public.flow_runs (organization_id, id) on delete cascade,
  constraint flow_ai_decisions_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint flow_ai_decisions_run_node_key unique (run_id, node_id),
  constraint flow_ai_decisions_node_id_format check (node_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint flow_ai_decisions_step_check check (step in ('decision', 'personalization')),
  constraint flow_ai_decisions_options_check check (
    cardinality(options) between 2 and 4 and options <@ array['a', 'b', 'c', 'd']),
  constraint flow_ai_decisions_status_check
    check (status in ('queued', 'working', 'decided', 'fallback', 'expired')),
  constraint flow_ai_decisions_outcome_check check (
    (status = 'decided' and choice = any (options) and decided_at is not null)
    or (status = 'fallback' and choice is null and decided_at is not null
        and fallback_reason in ('not_configured', 'rate_limited', 'invalid_answer', 'error'))
    or (status in ('queued', 'working', 'expired') and choice is null)),
  constraint flow_ai_decisions_reason_length check (char_length(reason) <= 300),
  constraint flow_ai_decisions_model_length check (char_length(model) <= 100),
  constraint flow_ai_decisions_attempts_range check (attempts between 0 and 10)
);
create index flow_ai_decisions_due_idx on public.flow_ai_decisions (created_at)
  where status in ('queued', 'working');
create index flow_ai_decisions_org_recent_idx
  on public.flow_ai_decisions (organization_id, decided_at) where status = 'decided';

-- What an AI step may know about the customer: counts, tags, segment names and the channels
-- they can be reached on. Never names, contact details or ids. Private.
create or replace function public.engage_flow_ai_facts(p_run uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'pointsBalance', coalesce((
      select w.balance from public.point_wallets w
      where w.organization_id = r.organization_id and w.customer_id = r.customer_id), 0),
    'campaignVisits', (
      select count(*) from public.visits vi
      where vi.organization_id = r.organization_id and vi.campaign_id = r.campaign_id
        and vi.customer_id = r.customer_id),
    'checkpointsVisited', (
      select count(distinct vi.checkpoint_id) from public.visits vi
      where vi.organization_id = r.organization_id and vi.campaign_id = r.campaign_id
        and vi.customer_id = r.customer_id),
    'businessesVisited', (
      select count(distinct l.business_id) from public.visits vi
      join public.locations l on l.organization_id = vi.organization_id and l.id = vi.location_id
      where vi.organization_id = r.organization_id and vi.campaign_id = r.campaign_id
        and vi.customer_id = r.customer_id),
    'campaignsJoined', (
      select count(distinct p.campaign_id) from public.participations p
      where p.organization_id = r.organization_id and p.customer_id = r.customer_id),
    'daysSinceJoined', coalesce((
      select floor(extract(epoch from now() - p.joined_at) / 86400)::integer
      from public.participations p where p.id = r.participation_id), 0),
    'daysSinceLastVisit', (
      select floor(extract(epoch from now() - max(vi.verified_at)) / 86400)::integer
      from public.visits vi
      where vi.organization_id = r.organization_id and vi.customer_id = r.customer_id),
    'tags', coalesce((
      select jsonb_agg(t.tag order by t.tag) from public.customer_tags t
      where t.organization_id = r.organization_id and t.customer_id = r.customer_id), '[]'::jsonb),
    'segments', coalesce((
      select jsonb_agg(s.name order by s.name) from public.customer_segments s
      where s.organization_id = r.organization_id
        and public.engage_customer_segment_ids(r.organization_id, r.customer_id) ? s.id::text),
      '[]'::jsonb),
    'reachableBy', coalesce((
      select jsonb_agg(ch order by ch)
      from unnest(array['email', 'sms', 'whatsapp', 'push']) ch
      where public.engage_flow_message_block(r.organization_id, r.customer_id, ch) is null),
      '[]'::jsonb)
  )
  from public.flow_runs r where r.id = p_run
$$;

-- Records an AI step's request. Private: called only by engage_flow_apply.
create or replace function public.engage_flow_request_ai(
  p_run uuid, p_org uuid, p_customer uuid, p_campaign uuid, p_node text, p_step text, p_options jsonb
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_options text[];
begin
  if jsonb_typeof(p_options) is distinct from 'array' or p_step not in ('decision', 'personalization') then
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

-- Leases AI requests to the worker with the step's settings and the facts to show the model.
-- Requests whose journey has already moved on (the step timed out) are closed as expired.
-- `rate_limited` is true once the organization had p_per_org_hour AI choices in the last hour.
create or replace function public.engage_flow_claim_ai(
  p_limit integer, p_lease_seconds integer, p_per_org_hour integer
) returns table (
  id uuid, organization_id uuid, step text, options text[], config jsonb, facts jsonb,
  rate_limited boolean, attempts integer
)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_req    public.flow_ai_decisions%rowtype;
  v_run    public.flow_runs%rowtype;
  v_config jsonb;
  v_facts  jsonb;
begin
  for v_req in
    select d.* from public.flow_ai_decisions d
    where d.status = 'queued' or (d.status = 'working' and d.lease_until < now())
    order by d.created_at
    limit least(greatest(coalesce(p_limit, 20), 1), 100)
    for update skip locked
  loop
    select * into v_run from public.flow_runs r where r.id = v_req.run_id;
    if v_run.status is distinct from 'waiting' or v_run.state ->> 'nodeId' is distinct from v_req.node_id
       or v_req.attempts >= 3 then
      update public.flow_ai_decisions d set status = 'expired', lease_until = null where d.id = v_req.id;
      continue;
    end if;
    select n -> 'config' into v_config
    from public.campaign_flow_versions v, jsonb_array_elements(v.graph -> 'nodes') n
    where v.campaign_id = v_run.campaign_id and v.version = v_run.flow_version
      and n ->> 'id' = v_req.node_id;
    v_facts := public.engage_flow_ai_facts(v_run.id);
    update public.flow_ai_decisions d
    set status = 'working', attempts = d.attempts + 1, facts = v_facts,
        lease_until = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 120), 10), 900))
    where d.id = v_req.id;
    return query select v_req.id, v_req.organization_id, v_req.step, v_req.options, v_config, v_facts,
      (select count(*) from public.flow_ai_decisions x
       where x.organization_id = v_req.organization_id and x.status = 'decided'
         and x.decided_at > now() - interval '1 hour') >= greatest(coalesce(p_per_org_hour, 0), 0),
      v_req.attempts + 1;
  end loop;
end
$$;

-- Stores the answer (or why the fallback is used) and emits flow.ai_decided, which the waiting
-- step picks up. Only a leased request changes; the choice must be one of its options.
create or replace function public.engage_flow_ai_result(
  p_id uuid, p_choice text, p_reason text, p_model text, p_fallback_reason text
) returns text
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_req    public.flow_ai_decisions%rowtype;
  v_status text;
  v_event  uuid := gen_random_uuid();
  v_key    text;
begin
  select * into v_req from public.flow_ai_decisions d where d.id = p_id for update;
  if not found or v_req.status <> 'working' then
    return 'stale';
  end if;
  if p_choice is not null and p_choice = any (v_req.options) then
    v_status := 'decided';
    update public.flow_ai_decisions d
    set status = 'decided', choice = p_choice, reason = left(nullif(btrim(p_reason), ''), 300),
        model = left(p_model, 100), decided_at = now(), lease_until = null
    where d.id = p_id;
  else
    v_status := 'fallback';
    update public.flow_ai_decisions d
    set status = 'fallback', model = left(p_model, 100), decided_at = now(), lease_until = null,
        fallback_reason = case
          when p_fallback_reason in ('not_configured', 'rate_limited', 'invalid_answer', 'error')
          then p_fallback_reason
          when p_choice is not null then 'invalid_answer'
          else 'error' end
    where d.id = p_id
    returning d.fallback_reason into p_fallback_reason;
  end if;

  v_key := 'flow.ai_decided:' || p_id;
  insert into public.domain_events (
    id, organization_id, type, customer_id, campaign_id, source, metadata, idempotency_key
  ) values (
    v_event, v_req.organization_id, 'flow.ai_decided', v_req.customer_id, v_req.campaign_id, 'flow',
    jsonb_build_object(
      'targetType', 'flow_run', 'targetId', v_req.run_id, 'nodeId', v_req.node_id,
      'choice', case when v_status = 'decided' then p_choice end,
      'reason', case when v_status = 'decided' then left(nullif(btrim(p_reason), ''), 300) end,
      'model', left(p_model, 100),
      'fallbackReason', case when v_status = 'fallback' then p_fallback_reason end),
    v_key
  )
  on conflict (organization_id, idempotency_key) do nothing;
  if found then
    insert into public.outbox (event_id, organization_id, topic, payload)
    values (v_event, v_req.organization_id, 'flow.ai_decided', jsonb_build_object(
      'id', v_event, 'type', 'flow.ai_decided', 'organizationId', v_req.organization_id,
      'occurredAt', now()));
  end if;
  return v_status;
end
$$;

-- ---------------------------------------------------------------------------
-- Run facts (as phase 5; segments now include managed ones) and the effects.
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
      'segments', public.engage_customer_segment_ids(r.organization_id, r.customer_id)
    )
  )
  from public.flow_runs r
  join public.campaign_flow_versions v on v.campaign_id = r.campaign_id and v.version = r.flow_version
  join public.campaigns c on c.id = r.campaign_id
  where r.id = p_run
$$;

-- As phase 4, plus the change_segment and request_ai effects.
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
  v_segment uuid;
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
    elsif v_kind = 'change_segment' then
      if coalesce(v_effect ->> 'segmentId', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or v_effect ->> 'action' not in ('add', 'remove') then
        raise exception 'FLOW_EFFECT_INVALID: Segment change is not valid.' using errcode = 'P0001';
      end if;
      v_segment := (v_effect ->> 'segmentId')::uuid;
      -- Only the organization's active managed segments; anything else is ignored.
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
-- Insights: as phase 5, plus `ai`: per AI step and option, journeys that took it, how many
-- completed, and how many of those choices the AI made (the rest are fallbacks).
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
          where s.node_type in ('ai.decision', 'ai.personalization') and s.outcome = 'passed'
            and s.detail ->> 'option' in ('a', 'b', 'c', 'd')
          group by s.node_id, s.detail ->> 'option') z
        group by z.node_id) y), '{}'::jsonb)
  ) end
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on public.customer_segment_members from public, anon, authenticated;
grant select on public.customer_segment_members to engage_app;
alter table public.customer_segment_members enable row level security;
-- Who is in a segment is customer data: same readers as the customer list.
create policy customer_segment_members_select on public.customer_segment_members
  for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'customers.read'));

-- Subscriptions hold browser push keys: no direct access for anyone; functions only.
revoke all on public.push_subscriptions from public, anon, authenticated;
alter table public.push_subscriptions enable row level security;

revoke all on public.flow_ai_decisions from public, anon, authenticated;
grant select on public.flow_ai_decisions to engage_app;
alter table public.flow_ai_decisions enable row level security;
-- Per-customer choices: campaign managers and analysts, like the message log.
create policy flow_ai_decisions_select on public.flow_ai_decisions for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'campaigns.manage')
      or public.engage_has_org_permission(organization_id, 'analytics.read')));

revoke execute on function
  public.engage_customer_segment_ids(uuid, uuid),
  public.engage_push_subscribe(uuid, text, text, text, text),
  public.engage_push_unsubscribe(uuid, text),
  public.engage_my_push_subscriptions(text),
  public.engage_push_gone(uuid),
  public.engage_flow_ai_facts(uuid),
  public.engage_flow_request_ai(uuid, uuid, uuid, uuid, text, text, jsonb),
  public.engage_flow_claim_ai(integer, integer, integer),
  public.engage_flow_ai_result(uuid, text, text, text, text)
from public, anon, authenticated;

-- Customers manage their own push subscriptions (checked against the signed-in user inside).
grant execute on function
  public.engage_push_subscribe(uuid, text, text, text, text),
  public.engage_push_unsubscribe(uuid, text),
  public.engage_my_push_subscriptions(text)
to engage_app;

grant execute on function
  public.engage_push_gone(uuid),
  public.engage_flow_claim_ai(integer, integer, integer),
  public.engage_flow_ai_result(uuid, text, text, text, text)
to engage_worker;
