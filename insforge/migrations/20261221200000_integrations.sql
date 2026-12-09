-- Integrations: API keys and signed webhooks.
--
-- New permission integrations.manage goes to owners and admins. It covers reading and
-- changing keys and webhook endpoints; no API key scope maps to it, so a key can't mint keys.
--
-- API keys: the API stores only a SHA-256 hash and the public prefix ("eos_live_7Hk2"). A key
-- acts as the person who created it, limited to its scopes, so it loses access as soon as its
-- creator does. engage_api_key_authenticate is the only way to resolve a key.
--
-- Webhooks: endpoint secrets sign deliveries, so they are stored, but the API role can write
-- them and never read them back; only the worker's functions read them. Domain events fan out
-- into webhook_deliveries (one row per endpoint and event, payload frozen as sent) and the
-- worker sends them with retries. 20 failed attempts in a row disable the endpoint.
--
-- campaign.ended and customer.created have no source event yet; the API rejects them.
--
-- Adds tables, functions and permissions. Nothing is dropped and no data is rewritten.

insert into public.role_permissions (role, permission) values
  ('org_owner', 'integrations.manage'),
  ('org_admin', 'integrations.manage')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.api_keys (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  name             text not null,
  prefix           text not null,
  key_hash         text not null,
  scopes           text[] not null,
  created_by       uuid not null,
  created_at       timestamptz not null default now(),
  expires_at       timestamptz,
  last_used_at     timestamptz,
  revoked_at       timestamptz,
  revoked_by       uuid,
  constraint api_keys_name_length check (char_length(btrim(name)) between 2 and 60),
  constraint api_keys_prefix_format check (prefix ~ '^eos_live_[A-Za-z0-9]{4}$'),
  constraint api_keys_hash_format check (key_hash ~ '^[0-9a-f]{64}$'),
  constraint api_keys_scopes_valid check (
    cardinality(scopes) between 1 and 7
    and scopes <@ array['campaigns:read', 'campaigns:write', 'customers:read', 'qr:read',
                        'rewards:read', 'coupons:redeem', 'analytics:read']::text[]
  ),
  constraint api_keys_revoked_shape check ((revoked_at is null) = (revoked_by is null)),
  constraint api_keys_expiry_after_creation check (expires_at is null or expires_at > created_at)
);
create unique index api_keys_hash_key on public.api_keys (key_hash);
create index api_keys_org_idx on public.api_keys (organization_id, created_at desc);

create table public.webhook_endpoints (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations (id) on delete cascade,
  url                text not null,
  description        text,
  events             text[] not null,
  status             text not null default 'active',
  auto_disabled      boolean not null default false,
  secret             text not null,
  secret_prefix      text not null,
  secret_rotated_at  timestamptz,
  failure_streak     integer not null default 0,
  created_by         uuid not null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint webhook_endpoints_url_format check (
    url ~ '^https://[^/?#@\s]+' and char_length(url) <= 2048
  ),
  constraint webhook_endpoints_description_length check (
    description is null or char_length(description) <= 120
  ),
  constraint webhook_endpoints_events_valid check (
    cardinality(events) between 1 and 6
    and events <@ array['campaign.published', 'customer.consent_changed', 'checkpoint.verified',
                        'reward.claimed', 'reward.redeemed', 'coupon.redeemed']::text[]
  ),
  constraint webhook_endpoints_status_check check (status in ('active', 'disabled')),
  constraint webhook_endpoints_auto_disabled_shape check (not auto_disabled or status = 'disabled'),
  constraint webhook_endpoints_secret_format check (secret ~ '^whsec_[A-Za-z0-9]{32}$'),
  constraint webhook_endpoints_secret_prefix check (secret_prefix = left(secret, 10)),
  constraint webhook_endpoints_streak_nonnegative check (failure_streak >= 0)
);
create index webhook_endpoints_org_idx on public.webhook_endpoints (organization_id, created_at);

create trigger webhook_endpoints_touch before update on public.webhook_endpoints
for each row execute function public.engage_touch_updated_at();

create table public.webhook_deliveries (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  endpoint_id      uuid not null references public.webhook_endpoints (id) on delete cascade,
  event            text not null,
  -- The domain event it came from; null for test deliveries.
  event_id         uuid references public.domain_events (id) on delete set null,
  test             boolean not null default false,
  -- The JSON body exactly as it is (or will be) sent, so retries sign the same bytes.
  payload          text not null,
  status           text not null default 'pending',
  attempt          integer not null default 0,
  next_attempt_at  timestamptz not null default now(),
  response_code    integer,
  duration_ms      integer,
  error            text,
  created_at       timestamptz not null default now(),
  completed_at     timestamptz,
  constraint webhook_deliveries_event_valid check (
    event in ('campaign.published', 'campaign.ended', 'customer.created',
              'customer.consent_changed', 'checkpoint.verified', 'reward.claimed',
              'reward.redeemed', 'coupon.redeemed')
  ),
  constraint webhook_deliveries_status_check check (
    status in ('pending', 'succeeded', 'failed', 'not_sent')
  ),
  constraint webhook_deliveries_source_shape check (test or event_id is not null or status <> 'pending'),
  constraint webhook_deliveries_attempt_range check (attempt between 0 and 50),
  constraint webhook_deliveries_completed_shape check ((status = 'pending') = (completed_at is null)),
  constraint webhook_deliveries_payload_size check (octet_length(payload) <= 65536),
  constraint webhook_deliveries_response_code check (response_code is null or response_code between 100 and 599),
  constraint webhook_deliveries_error_length check (error is null or char_length(error) <= 500)
);
create unique index webhook_deliveries_once on public.webhook_deliveries (endpoint_id, event_id)
  where event_id is not null;
create index webhook_deliveries_endpoint_idx on public.webhook_deliveries (endpoint_id, created_at desc);
create index webhook_deliveries_due_idx on public.webhook_deliveries (next_attempt_at)
  where status = 'pending';
create index webhook_deliveries_created_idx on public.webhook_deliveries (created_at);

-- At most 5 endpoints per organisation. Locks the organisation row so two requests can't both
-- add the 5th.
create or replace function public.engage_webhook_endpoint_limit() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  perform 1 from public.organizations o where o.id = new.organization_id for update;
  if (select count(*) from public.webhook_endpoints e
      where e.organization_id = new.organization_id) >= 5 then
    raise exception 'WEBHOOK_LIMIT: You can have 5 endpoints. Delete one you no longer use.'
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

create trigger webhook_endpoints_limit before insert on public.webhook_endpoints
for each row execute function public.engage_webhook_endpoint_limit();

-- At most 10 usable (not revoked, not expired) keys per organisation.
create or replace function public.engage_api_key_limit() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  perform 1 from public.organizations o where o.id = new.organization_id for update;
  if (select count(*) from public.api_keys k
      where k.organization_id = new.organization_id and k.revoked_at is null
        and (k.expires_at is null or k.expires_at > now())) >= 10 then
    raise exception 'API_KEY_LIMIT: You can have 10 active keys. Revoke one you no longer use.'
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

create trigger api_keys_limit before insert on public.api_keys
for each row execute function public.engage_api_key_limit();

-- Disabling an endpoint (by a person or by the worker) stops what's still queued for it.
create or replace function public.engage_webhook_endpoint_disabled() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.status = 'disabled' and old.status = 'active' then
    update public.webhook_deliveries d
    set status = 'not_sent', completed_at = now(),
        error = case when new.auto_disabled
                     then 'Endpoint was disabled after repeated failures.'
                     else 'Endpoint was disabled before this was sent.' end
    where d.endpoint_id = new.id and d.status = 'pending';
  end if;
  return new;
end
$$;

create trigger webhook_endpoints_disabled after update of status on public.webhook_endpoints
for each row execute function public.engage_webhook_endpoint_disabled();

-- ---------------------------------------------------------------------------
-- API key authentication (engage_app)
-- ---------------------------------------------------------------------------

-- Resolves a key by its SHA-256 hash. Returns nothing for unknown, revoked or expired keys,
-- keys whose creator is no longer an active member, and inactive organisations. Records
-- last use at most once a minute.
create or replace function public.engage_api_key_authenticate(p_hash text)
returns table (key_id uuid, organization_id uuid, user_id uuid, prefix text, scopes text[])
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_key public.api_keys%rowtype;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    return;
  end if;
  select * into v_key from public.api_keys k where k.key_hash = p_hash;
  if not found or v_key.revoked_at is not null
     or (v_key.expires_at is not null and v_key.expires_at <= now()) then
    return;
  end if;
  if not exists (select 1 from public.organizations o
                 where o.id = v_key.organization_id and o.status = 'active')
     or not exists (select 1 from public.org_members m
                    where m.organization_id = v_key.organization_id
                      and m.user_id = v_key.created_by and m.status = 'active') then
    return;
  end if;
  if v_key.last_used_at is null or v_key.last_used_at < now() - interval '1 minute' then
    update public.api_keys k set last_used_at = now() where k.id = v_key.id;
  end if;
  return query select v_key.id, v_key.organization_id, v_key.created_by, v_key.prefix, v_key.scopes;
end
$$;

-- ---------------------------------------------------------------------------
-- Webhook payloads and delivery (engage_worker)
-- ---------------------------------------------------------------------------

-- The webhook event a domain event becomes, or null when it isn't sent.
create or replace function public.engage_webhook_event_for(p_type text) returns text
language sql immutable
as $$
  select case p_type
    when 'campaign.published' then 'campaign.published'
    when 'consent.withdrawn'  then 'customer.consent_changed'
    when 'visit.verified'     then 'checkpoint.verified'
    when 'reward.claimed'     then 'reward.claimed'
    when 'reward.redeemed'    then 'reward.redeemed'
    when 'coupon.redeemed'    then 'coupon.redeemed'
  end
$$;

-- The JSON body for a domain event. Only ids and the event's own facts: no names, contact
-- details or staff ids.
create or replace function public.engage_webhook_payload(p_event public.domain_events)
returns text
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  m       jsonb := p_event.metadata;
  v_type  text := public.engage_webhook_event_for(p_event.type);
  v_data  jsonb;
begin
  v_data := case v_type
    when 'campaign.published' then jsonb_build_object(
      'campaignId', m ->> 'targetId', 'version', m -> 'version',
      'republish', coalesce(m -> 'republish', 'false'::jsonb))
    when 'customer.consent_changed' then jsonb_build_object(
      'customerId', m ->> 'targetId', 'consent', 'withdrawn', 'channel', m -> 'channel')
    when 'checkpoint.verified' then jsonb_build_object(
      'visitId', m ->> 'targetId', 'customerId', p_event.customer_id,
      'campaignId', p_event.campaign_id, 'locationId', p_event.location_id,
      'checkpointId', m -> 'checkpointId', 'method', m -> 'method',
      'points', m -> 'points', 'visitDate', m -> 'visitDate')
    when 'reward.claimed' then jsonb_build_object(
      'claimId', m ->> 'targetId', 'customerId', p_event.customer_id,
      'rewardId', m -> 'rewardId', 'rewardType', m -> 'type',
      'pointsSpent', m -> 'pointsSpent')
    when 'reward.redeemed' then jsonb_build_object(
      'claimId', m ->> 'targetId', 'customerId', p_event.customer_id,
      'rewardId', m -> 'rewardId', 'locationId', p_event.location_id,
      'method', m -> 'method')
    when 'coupon.redeemed' then jsonb_build_object(
      'redemptionId', m ->> 'targetId', 'couponId', m -> 'couponId',
      'customerId', p_event.customer_id, 'campaignId', p_event.campaign_id,
      'locationId', p_event.location_id, 'kind', m -> 'kind', 'codeLast4', m -> 'codeLast4')
  end;
  if v_type is null then
    return null;
  end if;
  return jsonb_build_object(
    'id', p_event.id,
    'type', v_type,
    'createdAt', to_char(p_event.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'organizationId', p_event.organization_id,
    'data', v_data
  )::text;
end
$$;

-- Webhooks consumer: queues one delivery per active endpoint subscribed to the event.
-- Idempotent through processed_events and the (endpoint, event) unique index.
create or replace function public.engage_consume_webhooks(p_event uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_event    public.domain_events%rowtype;
  v_type     text;
  v_payload  text;
begin
  select * into v_event from public.domain_events e where e.id = p_event;
  if not found then
    return false;
  end if;
  insert into public.processed_events (consumer, event_id, organization_id)
  values ('webhooks', v_event.id, v_event.organization_id)
  on conflict do nothing;
  if not found then
    return false;
  end if;

  v_type := public.engage_webhook_event_for(v_event.type);
  if v_type is null then
    return true;
  end if;
  v_payload := public.engage_webhook_payload(v_event);

  insert into public.webhook_deliveries (organization_id, endpoint_id, event, event_id, payload)
  select e.organization_id, e.id, v_type, v_event.id, v_payload
  from public.webhook_endpoints e
  where e.organization_id = v_event.organization_id
    and e.status = 'active'
    and v_type = any (e.events)
  on conflict (endpoint_id, event_id) where event_id is not null do nothing;
  return true;
end
$$;

-- Leases due deliveries for sending. Each lease counts as an attempt; a worker that dies
-- mid-send leaves the delivery to be retried when the lease runs out.
create or replace function public.engage_webhook_claim(p_limit integer, p_lease_seconds integer)
returns table (id uuid, endpoint_id uuid, url text, secret text, event text, payload text,
               attempt integer)
language sql security definer set search_path = pg_catalog, public, pg_temp
as $$
  with due as (
    select d.id from public.webhook_deliveries d
    join public.webhook_endpoints e on e.id = d.endpoint_id
    where d.status = 'pending' and d.next_attempt_at <= now() and e.status = 'active'
    order by d.next_attempt_at, d.created_at
    limit least(greatest(p_limit, 1), 100)
    for update of d skip locked
  )
  update public.webhook_deliveries d
  set attempt = d.attempt + 1,
      next_attempt_at = now() + make_interval(secs => least(greatest(p_lease_seconds, 15), 600))
  from due, public.webhook_endpoints e
  where d.id = due.id and e.id = d.endpoint_id
  returning d.id, d.endpoint_id, e.url, e.secret, d.event, d.payload, d.attempt
$$;

-- Records one attempt. Returns 'succeeded', 'retry', 'failed' or 'stale' (the delivery was
-- already settled or re-leased). Retries back off 1, 5, 30 minutes, then 2 and 6 hours; test
-- deliveries are tried once. 20 failures in a row disable the endpoint.
create or replace function public.engage_webhook_record(
  p_id uuid, p_attempt integer, p_ok boolean, p_response_code integer, p_duration_ms integer,
  p_error text, p_max_attempts integer
) returns text
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_delivery  public.webhook_deliveries%rowtype;
  v_streak    integer;
  v_backoff   interval;
begin
  select * into v_delivery from public.webhook_deliveries d where d.id = p_id for update;
  if not found or v_delivery.status <> 'pending' or v_delivery.attempt <> p_attempt then
    return 'stale';
  end if;

  if p_ok then
    update public.webhook_deliveries d
    set status = 'succeeded', response_code = p_response_code, duration_ms = p_duration_ms,
        error = null, completed_at = now()
    where d.id = p_id;
    update public.webhook_endpoints e set failure_streak = 0
    where e.id = v_delivery.endpoint_id and e.failure_streak <> 0;
    return 'succeeded';
  end if;

  update public.webhook_endpoints e set failure_streak = e.failure_streak + 1
  where e.id = v_delivery.endpoint_id
  returning e.failure_streak into v_streak;

  if v_delivery.test or p_attempt >= least(greatest(p_max_attempts, 1), 50)
     or coalesce(v_streak, 20) >= 20 then
    update public.webhook_deliveries d
    set status = 'failed', response_code = p_response_code, duration_ms = p_duration_ms,
        error = left(p_error, 500), completed_at = now()
    where d.id = p_id;
    if v_streak >= 20 then
      update public.webhook_endpoints e set status = 'disabled', auto_disabled = true
      where e.id = v_delivery.endpoint_id and e.status = 'active';
    end if;
    return 'failed';
  end if;

  v_backoff := case p_attempt
    when 1 then interval '1 minute'
    when 2 then interval '5 minutes'
    when 3 then interval '30 minutes'
    when 4 then interval '2 hours'
    else interval '6 hours'
  end;
  update public.webhook_deliveries d
  set response_code = p_response_code, duration_ms = p_duration_ms,
      error = left(p_error, 500), next_attempt_at = now() + v_backoff
  where d.id = p_id;
  return 'retry';
end
$$;

-- Deletes settled deliveries older than p_days. Returns how many were removed.
create or replace function public.engage_webhook_purge(p_days integer) returns integer
language sql security definer set search_path = pg_catalog, public, pg_temp
as $$
  with gone as (
    delete from public.webhook_deliveries d
    where d.status <> 'pending'
      and d.created_at < now() - make_interval(days => least(greatest(p_days, 1), 365))
    returning 1
  )
  select count(*)::int from gone
$$;

-- ---------------------------------------------------------------------------
-- Grants and row-level security
-- ---------------------------------------------------------------------------

revoke all on public.api_keys, public.webhook_endpoints, public.webhook_deliveries
  from public, anon, authenticated;

-- key_hash is written once and never read back by the API.
grant select (id, organization_id, name, prefix, scopes, created_by, created_at, expires_at,
              last_used_at, revoked_at, revoked_by)
  on public.api_keys to engage_app;
grant insert on public.api_keys to engage_app;
grant update (revoked_at, revoked_by) on public.api_keys to engage_app;

-- The signing secret can be set and rotated but not read back.
grant select (id, organization_id, url, description, events, status, auto_disabled,
              secret_prefix, secret_rotated_at, failure_streak, created_by, created_at, updated_at)
  on public.webhook_endpoints to engage_app;
grant insert, delete on public.webhook_endpoints to engage_app;
grant update (url, description, events, status, auto_disabled, failure_streak, secret,
              secret_prefix, secret_rotated_at)
  on public.webhook_endpoints to engage_app;

grant select, insert on public.webhook_deliveries to engage_app;

alter table public.api_keys enable row level security;
alter table public.webhook_endpoints enable row level security;
alter table public.webhook_deliveries enable row level security;

create policy api_keys_select on public.api_keys for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'integrations.manage'));
create policy api_keys_insert on public.api_keys for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'integrations.manage')
    and created_by = public.engage_current_user_id()
    and revoked_at is null and last_used_at is null);
-- Revoking is final.
create policy api_keys_update on public.api_keys for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'integrations.manage')
    and revoked_at is null)
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'integrations.manage')
    and revoked_by = public.engage_current_user_id());

create policy webhook_endpoints_select on public.webhook_endpoints for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'integrations.manage'));
create policy webhook_endpoints_insert on public.webhook_endpoints for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'integrations.manage')
    and created_by = public.engage_current_user_id()
    and status = 'active' and not auto_disabled and failure_streak = 0);
create policy webhook_endpoints_update on public.webhook_endpoints for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'integrations.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'integrations.manage'));
create policy webhook_endpoints_delete on public.webhook_endpoints for delete to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'integrations.manage'));

create policy webhook_deliveries_select on public.webhook_deliveries for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'integrations.manage'));
-- The API only queues test deliveries; real ones come from the worker.
create policy webhook_deliveries_insert on public.webhook_deliveries for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'integrations.manage')
    and test and event_id is null and status = 'pending' and attempt = 0
    and exists (select 1 from public.webhook_endpoints e
                where e.id = webhook_deliveries.endpoint_id
                  and e.organization_id = webhook_deliveries.organization_id
                  and e.status = 'active'));

revoke execute on function
  public.engage_webhook_endpoint_limit(),
  public.engage_api_key_limit(),
  public.engage_webhook_endpoint_disabled(),
  public.engage_api_key_authenticate(text),
  public.engage_webhook_event_for(text),
  public.engage_webhook_payload(public.domain_events),
  public.engage_consume_webhooks(uuid),
  public.engage_webhook_claim(integer, integer),
  public.engage_webhook_record(uuid, integer, boolean, integer, integer, text, integer),
  public.engage_webhook_purge(integer)
from public, anon, authenticated;

grant execute on function public.engage_api_key_authenticate(text) to engage_app;

grant execute on function
  public.engage_consume_webhooks(uuid),
  public.engage_webhook_claim(integer, integer),
  public.engage_webhook_record(uuid, integer, boolean, integer, integer, text, integer),
  public.engage_webhook_purge(integer)
to engage_worker;
