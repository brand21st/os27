-- Engage OS: campaign flows (visual journey builder) and the flow execution engine.
--
-- Additive only.
--
-- A campaign has one editable flow draft (campaign_flows) and immutable published snapshots
-- (campaign_flow_versions). Each participation gets one journey (flow_runs) pinned to the flow
-- version that was live when it started, so editing or republishing never moves anyone.
--
-- The decisions are made by the pure TypeScript interpreter in packages/flows, running in the
-- worker. The worker role has no table access: it reads context and writes results only through
-- the SECURITY DEFINER functions below. engage_flow_apply writes the new state, the execution log
-- and the side effects in one transaction, refuses stale revisions and never applies the same
-- event to a run twice. Side effects come from a closed list; configuration never runs code.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'engage_app') then
    raise exception 'Role engage_app is missing. Run pnpm db:provision before this migration.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Flow drafts and published versions
-- ---------------------------------------------------------------------------

create table public.campaign_flows (
  organization_id    uuid not null,
  campaign_id        uuid not null primary key,
  graph              jsonb not null,
  revision           integer not null default 1,
  published_version  integer,
  updated_by         uuid references auth.users (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint campaign_flows_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint campaign_flows_graph_object check (jsonb_typeof(graph) = 'object'),
  constraint campaign_flows_graph_size check (pg_column_size(graph) <= 524288),
  constraint campaign_flows_revision_positive check (revision > 0),
  constraint campaign_flows_published_positive check (published_version > 0)
);

create table public.campaign_flow_versions (
  organization_id  uuid not null,
  campaign_id      uuid not null,
  version          integer not null,
  graph            jsonb not null,
  draft_revision   integer not null,
  published_by     uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  primary key (campaign_id, version),
  constraint campaign_flow_versions_flow_fk foreign key (campaign_id)
    references public.campaign_flows (campaign_id) on delete cascade,
  constraint campaign_flow_versions_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint campaign_flow_versions_positive check (version > 0),
  constraint campaign_flow_versions_graph_object check (jsonb_typeof(graph) = 'object')
);

-- Published snapshots never change. (Deletes still cascade from the campaign.)
create or replace function public.engage_flow_versions_immutable() returns trigger
language plpgsql set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception 'FLOW_VERSION_IMMUTABLE: Published flow versions can''t be changed.'
    using errcode = 'P0001';
end
$$;

create trigger campaign_flow_versions_no_update before update on public.campaign_flow_versions
  for each row execute function public.engage_flow_versions_immutable();

-- published_version only moves forward, to a version that exists.
create or replace function public.engage_flow_check_published() returns trigger
language plpgsql set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.published_version is distinct from old.published_version then
    if new.published_version is null
       or (old.published_version is not null and new.published_version < old.published_version)
       or not exists (
         select 1 from public.campaign_flow_versions v
         where v.campaign_id = new.campaign_id and v.version = new.published_version
       ) then
      raise exception 'FLOW_VERSION_INVALID: Publish a saved flow version.' using errcode = 'P0001';
    end if;
  end if;
  if new.organization_id <> old.organization_id or new.campaign_id <> old.campaign_id then
    raise exception 'FLOW_MOVE_DENIED: A flow can''t move to another campaign.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

create trigger campaign_flows_check_published before update on public.campaign_flows
  for each row execute function public.engage_flow_check_published();
create trigger campaign_flows_touch before update on public.campaign_flows
  for each row execute function public.engage_touch_updated_at();

-- ---------------------------------------------------------------------------
-- Journeys (runs), their log, and applied events
-- ---------------------------------------------------------------------------

create table public.flow_runs (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  campaign_id       uuid not null,
  flow_version      integer not null,
  participation_id  uuid not null,
  customer_id       uuid not null,
  status            text not null default 'active',
  state             jsonb not null,
  revision          integer not null default 1,
  waiting_for       text[] not null default '{}',
  wait_until        timestamptz,
  lease_until       timestamptz,
  last_error        text,
  started_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  ended_at          timestamptz,
  constraint flow_runs_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint flow_runs_version_fk foreign key (campaign_id, flow_version)
    references public.campaign_flow_versions (campaign_id, version) on delete cascade,
  constraint flow_runs_participation_fk foreign key (organization_id, participation_id)
    references public.participations (organization_id, id) on delete cascade,
  constraint flow_runs_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint flow_runs_status_check
    check (status in ('active', 'waiting', 'completed', 'failed', 'cancelled')),
  constraint flow_runs_state_object check (jsonb_typeof(state) = 'object'),
  constraint flow_runs_revision_positive check (revision > 0),
  constraint flow_runs_last_error_length check (char_length(last_error) <= 500),
  constraint flow_runs_participation_key unique (participation_id),
  constraint flow_runs_org_id_key unique (organization_id, id)
);

create index flow_runs_due_idx on public.flow_runs (wait_until)
  where status = 'waiting' and wait_until is not null;
create index flow_runs_waiting_idx on public.flow_runs (customer_id, campaign_id)
  where status = 'waiting';
create index flow_runs_campaign_idx on public.flow_runs (organization_id, campaign_id, status);

create trigger flow_runs_touch before update on public.flow_runs
  for each row execute function public.engage_touch_updated_at();

create table public.flow_run_steps (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null,
  run_id           uuid not null,
  seq              integer not null,
  node_id          text not null,
  node_type        text not null,
  outcome          text not null,
  port             text,
  detail           jsonb,
  event_id         uuid,
  created_at       timestamptz not null default now(),
  constraint flow_run_steps_run_fk foreign key (organization_id, run_id)
    references public.flow_runs (organization_id, id) on delete cascade,
  constraint flow_run_steps_outcome_check
    check (outcome in ('entered', 'passed', 'waiting', 'resumed', 'completed', 'failed')),
  constraint flow_run_steps_node_id_format check (node_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint flow_run_steps_node_type_format check (node_type ~ '^[a-z]+\.[a-z0-9_]+$' or node_type = 'unknown'),
  constraint flow_run_steps_seq_key unique (run_id, seq)
);

create index flow_run_steps_node_idx on public.flow_run_steps (organization_id, node_id, outcome);

create table public.flow_run_events (
  run_id           uuid not null,
  event_id         uuid not null,
  organization_id  uuid not null,
  applied_at       timestamptz not null default now(),
  primary key (run_id, event_id),
  constraint flow_run_events_run_fk foreign key (organization_id, run_id)
    references public.flow_runs (organization_id, id) on delete cascade
);

-- Tags added by flows (and later by segments). One row per customer and tag.
create table public.customer_tags (
  organization_id  uuid not null,
  customer_id      uuid not null,
  tag              text not null,
  source           text not null,
  created_at       timestamptz not null default now(),
  primary key (customer_id, tag),
  constraint customer_tags_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint customer_tags_tag_format check (tag ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  constraint customer_tags_source_length check (char_length(source) between 1 and 100)
);

create index customer_tags_org_tag_idx on public.customer_tags (organization_id, tag);

-- ---------------------------------------------------------------------------
-- Worker functions
-- ---------------------------------------------------------------------------

-- The run as the interpreter needs it: state, the pinned graph and fresh participant facts.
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
        where t.organization_id = r.organization_id and t.customer_id = r.customer_id), '[]'::jsonb)
    )
  )
  from public.flow_runs r
  join public.campaign_flow_versions v on v.campaign_id = r.campaign_id and v.version = r.flow_version
  join public.campaigns c on c.id = r.campaign_id
  where r.id = p_run
$$;

-- For one domain event: the event and every run it can move. A participation.created event on a
-- campaign with a published flow starts that participant's run (once).
create or replace function public.engage_flow_event_context(p_event uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_event  public.domain_events%rowtype;
  v_part   public.participations%rowtype;
  v_flow   public.campaign_flows%rowtype;
  v_runs   jsonb;
begin
  select * into v_event from public.domain_events e where e.id = p_event;
  if not found then
    return null;
  end if;
  if exists (select 1 from public.processed_events pe where pe.consumer = 'flows' and pe.event_id = p_event) then
    return jsonb_build_object('processed', true);
  end if;

  if v_event.type = 'participation.created' then
    select * into v_part from public.participations p
    where p.organization_id = v_event.organization_id
      and p.id = (v_event.metadata ->> 'targetId')::uuid;
    select f.* into v_flow from public.campaign_flows f
    join public.campaigns c on c.id = f.campaign_id
    where f.campaign_id = v_part.campaign_id and f.published_version is not null
      and c.lifecycle = 'published';
    if v_part.id is not null and v_flow.campaign_id is not null then
      insert into public.flow_runs (
        organization_id, campaign_id, flow_version, participation_id, customer_id, status, state
      ) values (
        v_part.organization_id, v_part.campaign_id, v_flow.published_version, v_part.id,
        v_part.customer_id, 'active',
        '{"status":"active","nodeId":null,"wait":null,"memory":{},"stepCount":0}'::jsonb
      )
      on conflict (participation_id) do nothing;
    end if;
  end if;

  select coalesce(jsonb_agg(public.engage_flow_run_json(r.id) order by r.started_at), '[]'::jsonb)
  into v_runs
  from public.flow_runs r
  where r.organization_id = v_event.organization_id
    and r.customer_id = v_event.customer_id
    and r.campaign_id = v_event.campaign_id
    and (
      (r.status = 'waiting' and v_event.type = any (r.waiting_for))
      or (r.status = 'active' and v_event.type = 'participation.created'
          and r.participation_id = (v_event.metadata ->> 'targetId')::uuid
          and r.state ->> 'nodeId' is null)
    );

  return jsonb_build_object(
    'processed', false,
    'event', jsonb_build_object(
      'id', v_event.id, 'type', v_event.type, 'occurredAt', v_event.occurred_at,
      'campaignId', v_event.campaign_id, 'customerId', v_event.customer_id,
      'locationId', v_event.location_id, 'metadata', v_event.metadata
    ),
    'runs', v_runs
  );
end
$$;

-- Runs whose wait has expired (delay finished or timeout reached), leased so two workers never
-- process the same timer. Paused campaigns keep their timers until they resume.
create or replace function public.engage_flow_claim_due(p_limit integer, p_lease_seconds integer)
returns setof jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  return query
    with due as (
      select r.id from public.flow_runs r
      join public.campaigns c on c.id = r.campaign_id
      where r.status = 'waiting' and r.wait_until <= now()
        and (r.lease_until is null or r.lease_until < now())
        and c.lifecycle = 'published'
      order by r.wait_until
      limit least(greatest(coalesce(p_limit, 50), 1), 500)
      for update of r skip locked
    ), leased as (
      update public.flow_runs r
      set lease_until = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 60), 5), 900))
      from due where r.id = due.id
      returning r.id
    )
    select public.engage_flow_run_json(leased.id) from leased;
end
$$;

-- Writes one interpreter result atomically. Returns 'applied', 'stale' (someone else moved the
-- run first; reload and retry), 'duplicate' (this event was already applied) or 'missing'.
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

-- Marks a domain event as handled by the flow engine. Returns false if it already was.
create or replace function public.engage_flow_mark_processed(p_event uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  insert into public.processed_events (consumer, event_id, organization_id)
  select 'flows', e.id, e.organization_id from public.domain_events e where e.id = p_event
  on conflict do nothing;
  return found;
end
$$;

-- Records an error on a run (after the job's last retry) and releases its lease.
create or replace function public.engage_flow_record_error(p_run uuid, p_error text) returns void
language sql security definer set search_path = pg_catalog, public, pg_temp
as $$
  update public.flow_runs r set last_error = left(p_error, 500), lease_until = null where r.id = p_run
$$;

-- ---------------------------------------------------------------------------
-- Grants and row-level security
-- ---------------------------------------------------------------------------

revoke all on
  public.campaign_flows, public.campaign_flow_versions, public.flow_runs, public.flow_run_steps,
  public.flow_run_events, public.customer_tags
from public, anon, authenticated;
revoke all on sequence public.flow_run_steps_id_seq from public, anon, authenticated;

grant select, insert, update on public.campaign_flows         to engage_app;
grant select, insert         on public.campaign_flow_versions to engage_app;
grant select                 on public.flow_runs              to engage_app;
grant select                 on public.flow_run_steps         to engage_app;
grant select                 on public.customer_tags          to engage_app;
-- The API can't change who published or which organization a flow belongs to by accident.
revoke update on public.campaign_flows from engage_app;
grant update (graph, revision, published_version, updated_by) on public.campaign_flows to engage_app;

alter table public.campaign_flows         enable row level security;
alter table public.campaign_flow_versions enable row level security;
alter table public.flow_runs              enable row level security;
alter table public.flow_run_steps         enable row level security;
alter table public.flow_run_events        enable row level security;
alter table public.customer_tags          enable row level security;

create policy campaign_flows_select on public.campaign_flows for select to engage_app
  using (public.engage_is_current_org(organization_id) and public.engage_can_see_campaigns(organization_id));
create policy campaign_flows_insert on public.campaign_flows for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));
create policy campaign_flows_update on public.campaign_flows for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));

create policy campaign_flow_versions_select on public.campaign_flow_versions for select to engage_app
  using (public.engage_is_current_org(organization_id) and public.engage_can_see_campaigns(organization_id));
create policy campaign_flow_versions_insert on public.campaign_flow_versions for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and published_by = public.engage_current_user_id());

-- Journeys are row-level customer data: campaign managers and analysts only.
create policy flow_runs_select on public.flow_runs for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'campaigns.manage')
      or public.engage_has_org_permission(organization_id, 'analytics.read')));
create policy flow_run_steps_select on public.flow_run_steps for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'campaigns.manage')
      or public.engage_has_org_permission(organization_id, 'analytics.read')));
create policy customer_tags_select on public.customer_tags for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'campaigns.manage')
      or public.engage_has_org_permission(organization_id, 'analytics.read')
      or public.engage_is_own_customer(organization_id, customer_id)));

revoke execute on function
  public.engage_flow_versions_immutable(), public.engage_flow_check_published(),
  public.engage_flow_run_json(uuid), public.engage_flow_event_context(uuid),
  public.engage_flow_claim_due(integer, integer),
  public.engage_flow_apply(uuid, integer, uuid, jsonb, jsonb, jsonb),
  public.engage_flow_mark_processed(uuid), public.engage_flow_record_error(uuid, text)
from public, anon, authenticated;

grant execute on function
  public.engage_flow_event_context(uuid), public.engage_flow_run_json(uuid),
  public.engage_flow_claim_due(integer, integer),
  public.engage_flow_apply(uuid, integer, uuid, jsonb, jsonb, jsonb),
  public.engage_flow_mark_processed(uuid), public.engage_flow_record_error(uuid, text)
to engage_worker;
