-- Automations: a trigger followed by a tree of steps (conditions, waits, branches, actions),
-- run per customer by the database.
--
-- Organisers (campaigns.read to see, campaigns.manage to change) edit workflows while they're
-- drafts or paused, then switch them on. When a join, verified visit or reward claim is recorded,
-- matching active workflows start a run for that customer and advance it straight away, each in
-- its own subtransaction so a failing workflow never breaks the visit or join that triggered it.
-- Waits park the run; the worker's engage_automation_tick resumes due runs and starts runs for
-- people who became inactive. Each run keeps a snapshot of the steps it started with.
--
-- Actions that work: award points (ledger reason 'automation', once per run and step), assign
-- a tag and add to a segment (automation_customer_tags; the campaign flow builder keeps its own
-- customer_tags). WhatsApp messages, coupon codes, entering people in campaigns and purchase
-- triggers aren't available yet: the API won't switch on a workflow that uses them, and a run
-- that reaches one fails rather than pretending.
--
-- Adds tables, triggers and functions, and widens the point ledger's reasons with 'automation'.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.automation_workflows (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  name             text not null,
  description      text not null default '',
  status           text not null default 'draft',
  trigger          jsonb not null,
  steps            jsonb not null default '[]'::jsonb,
  version          integer not null default 1,
  activated_at     timestamptz,
  created_by       uuid references auth.users (id) on delete set null,
  updated_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint automation_workflows_org_id_key unique (organization_id, id),
  constraint automation_workflows_name check (char_length(name) between 1 and 80),
  constraint automation_workflows_description check (char_length(description) <= 240),
  constraint automation_workflows_status check (status in ('draft', 'active', 'paused')),
  constraint automation_workflows_trigger check (
    jsonb_typeof(trigger) = 'object' and trigger ->> 'kind' in (
      'joined_campaign', 'visit_verified', 'reward_claimed', 'purchase_completed',
      'became_inactive')
  ),
  constraint automation_workflows_steps check (jsonb_typeof(steps) = 'array'),
  constraint automation_workflows_version check (version >= 1),
  constraint automation_workflows_activated check ((status = 'draft') = (activated_at is null))
);
create unique index automation_workflows_name_key
  on public.automation_workflows (organization_id, lower(name));
create index automation_workflows_active
  on public.automation_workflows (organization_id, (trigger ->> 'kind')) where status = 'active';
create trigger automation_workflows_touch before update on public.automation_workflows
for each row execute function public.engage_touch_updated_at();

create table public.automation_runs (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  workflow_id       uuid not null,
  workflow_version  integer not null,
  customer_id       uuid not null,
  trigger_key       text not null,
  trigger_label     text not null,
  -- The workflow's steps when the run started, for labelling its log.
  steps             jsonb not null,
  -- The steps still to run, front first. Branches splice their chosen path in.
  pending           jsonb not null,
  status            text not null default 'running',
  resume_at         timestamptz,
  started_at        timestamptz not null default now(),
  finished_at       timestamptz,
  constraint automation_runs_workflow_fk foreign key (organization_id, workflow_id)
    references public.automation_workflows (organization_id, id) on delete cascade,
  constraint automation_runs_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint automation_runs_once unique (workflow_id, trigger_key),
  constraint automation_runs_status check (
    status in ('running', 'waiting', 'completed', 'stopped', 'failed')),
  constraint automation_runs_shape check (
    (status = 'waiting') = (resume_at is not null)
    and (status in ('completed', 'stopped', 'failed')) = (finished_at is not null)
  )
);
create index automation_runs_workflow on public.automation_runs (workflow_id, started_at desc);
create index automation_runs_due on public.automation_runs (resume_at) where status = 'waiting';

create table public.automation_run_steps (
  id               bigint generated always as identity primary key,
  run_id           uuid not null references public.automation_runs (id) on delete cascade,
  organization_id  uuid not null,
  step_id          text not null,
  outcome          text not null,
  detail           text not null,
  at               timestamptz not null default now(),
  constraint automation_run_steps_outcome check (
    outcome in ('done', 'skipped', 'failed', 'waiting', 'stopped'))
);
create index automation_run_steps_run on public.automation_run_steps (run_id, id);

-- Tags and segments set by automations, checked by "has tag" conditions.
create table public.automation_customer_tags (
  organization_id  uuid not null,
  customer_id      uuid not null,
  kind             text not null,
  name             text not null,
  created_at       timestamptz not null default now(),
  constraint automation_customer_tags_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint automation_customer_tags_kind check (kind in ('tag', 'segment')),
  constraint automation_customer_tags_name check (char_length(name) between 1 and 40)
);
create unique index automation_customer_tags_key
  on public.automation_customer_tags (organization_id, customer_id, kind, lower(name));

alter table public.point_ledger drop constraint point_ledger_reason_check;
alter table public.point_ledger add constraint point_ledger_reason_check check (reason in (
  'checkpoint_verified', 'campaign_rule', 'reward_claim', 'claim_refund', 'points_reward',
  'adjustment', 'expiry', 'loyalty_rule', 'tier_bonus', 'challenge', 'automation'
));

-- Workflows change only while they're off; switching on and off follows draft → active ⇄ paused.
create or replace function public.engage_automation_guard() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.organization_id <> old.organization_id then
    raise exception 'Workflows can''t move between organisations' using errcode = '42501';
  end if;
  if new.status <> old.status and not (
       (old.status in ('draft', 'paused') and new.status = 'active')
    or (old.status = 'active' and new.status = 'paused')
  ) then
    raise exception 'WORKFLOW_STATUS: The workflow is already %.', old.status
      using errcode = 'P0001';
  end if;
  if old.status = 'active' and new.status = 'active'
     and (new.trigger, new.steps, new.name, new.description)
         is distinct from (old.trigger, old.steps, old.name, old.description) then
    raise exception 'WORKFLOW_ACTIVE: Pause the workflow before editing it.' using errcode = 'P0001';
  end if;
  return new;
end
$$;
create trigger automation_workflows_guard before update on public.automation_workflows
for each row execute function public.engage_automation_guard();

-- ---------------------------------------------------------------------------
-- Engine (internal)
-- ---------------------------------------------------------------------------

-- Whether a rule { field, op, value } holds for the customer now.
create or replace function public.engage_automation_eval(p_org uuid, p_customer uuid, p_rule jsonb)
returns boolean
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_field text := p_rule ->> 'field';
  v_op    text := p_rule ->> 'op';
  v_value text := coalesce(p_rule ->> 'value', '');
  v_num   numeric;
  v_hit   boolean;
begin
  if v_field in ('points_balance', 'verified_visits', 'days_since_last_visit') then
    if v_value !~ '^\d+(\.\d+)?$' then
      return false;
    end if;
    v_num := case v_field
      when 'points_balance' then coalesce((
        select w.balance from public.point_wallets w
        where w.organization_id = p_org and w.customer_id = p_customer), 0)
      when 'verified_visits' then (
        select count(*) from public.visits v
        where v.organization_id = p_org and v.customer_id = p_customer)
      else (
        select floor(extract(epoch from now() - coalesce(max(v.verified_at), min(c.created_at)))
                     / 86400)
        from public.customers c
        left join public.visits v on v.organization_id = c.organization_id and v.customer_id = c.id
        where c.organization_id = p_org and c.id = p_customer)
    end;
    return case v_op when 'gte' then v_num >= v_value::numeric
                     when 'lte' then v_num <= v_value::numeric
                     else false end;
  end if;
  v_hit := case v_field
    when 'loyalty_tier' then (
      select lower(v_value) in (lower(t ->> 'name'), lower(t ->> 'id'))
      from (select public.engage_loyalty_tier_internal(p_org, p_customer) as t) x
      where t is not null)
    when 'has_tag' then exists (
      select 1 from public.automation_customer_tags g
      where g.organization_id = p_org and g.customer_id = p_customer and g.kind = 'tag'
        and lower(g.name) = lower(v_value))
    when 'whatsapp_consent' then (
      coalesce((select c.status = 'granted' from public.consents c
                where c.organization_id = p_org and c.customer_id = p_customer
                  and c.purpose = 'marketing_whatsapp'
                order by c.recorded_at desc limit 1), false) = (v_value = 'yes'))
    else null
  end;
  if v_hit is null then
    v_hit := false;
  end if;
  return case v_op when 'is' then v_hit when 'is_not' then not v_hit else false end;
end
$$;

create or replace function public.engage_automation_log(
  p_run public.automation_runs, p_step jsonb, p_outcome text, p_detail text
) returns void
language sql security definer set search_path = pg_catalog, public, pg_temp
as $$
  insert into public.automation_run_steps (run_id, organization_id, step_id, outcome, detail)
  values (p_run.id, p_run.organization_id, coalesce(p_step ->> 'id', ''), p_outcome, p_detail)
$$;

-- Runs the run's pending steps until it ends, waits or fails.
create or replace function public.engage_automation_advance(p_run uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_run     public.automation_runs%rowtype;
  v_name    text;
  v_step    jsonb;
  v_rest    jsonb;
  v_action  jsonb;
  v_until   timestamptz;
  v_yes     boolean;
  v_text    text;
  v_points  integer;
  v_guard   integer := 0;
begin
  select * into v_run from public.automation_runs r where r.id = p_run for update;
  if not found or v_run.status not in ('running', 'waiting') then
    return;
  end if;
  select w.name into v_name from public.automation_workflows w where w.id = v_run.workflow_id;
  if v_run.status = 'waiting' then
    update public.automation_run_steps s set outcome = 'done', detail = 'Waited.'
    where s.id = (select max(x.id) from public.automation_run_steps x
                  where x.run_id = v_run.id and x.outcome = 'waiting');
    v_run.status := 'running';
    v_run.resume_at := null;
  end if;

  loop
    v_guard := v_guard + 1;
    if v_guard > 200 then
      raise exception 'Workflow too long' using errcode = 'P0001';
    end if;
    if jsonb_array_length(v_run.pending) = 0 then
      v_run.status := 'completed';
      exit;
    end if;
    v_step := v_run.pending -> 0;
    v_rest := v_run.pending - 0;
    v_run.pending := v_rest;

    case v_step ->> 'type'
      when 'end' then
        perform public.engage_automation_log(v_run, v_step, 'done', 'The workflow ends here.');
        v_run.status := 'completed';
        exit;
      when 'wait' then
        v_until := now() + make_interval(
          mins  => case when v_step ->> 'unit' = 'minutes' then (v_step ->> 'amount')::int else 0 end,
          hours => case when v_step ->> 'unit' = 'hours' then (v_step ->> 'amount')::int else 0 end,
          days  => case when v_step ->> 'unit' = 'days' then (v_step ->> 'amount')::int else 0 end);
        perform public.engage_automation_log(v_run, v_step, 'waiting',
          'Waiting until ' || to_char(v_until at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC.');
        v_run.status := 'waiting';
        v_run.resume_at := v_until;
        exit;
      when 'condition' then
        if not public.engage_automation_eval(v_run.organization_id, v_run.customer_id, v_step -> 'rule') then
          perform public.engage_automation_log(v_run, v_step, 'stopped',
            'Condition not met, so the workflow stops for this customer.');
          v_run.status := 'stopped';
          exit;
        end if;
        perform public.engage_automation_log(v_run, v_step, 'done', 'Condition met.');
      when 'branch' then
        v_yes := public.engage_automation_eval(v_run.organization_id, v_run.customer_id, v_step -> 'rule');
        perform public.engage_automation_log(v_run, v_step, 'done',
          case when v_yes then 'Yes, so the yes path runs.' else 'No, so the no path runs.' end);
        v_run.pending := coalesce(v_step -> case when v_yes then 'yes' else 'no' end, '[]'::jsonb)
                         || v_run.pending;
      when 'action' then
        v_action := v_step -> 'action';
        case v_action ->> 'kind'
          when 'award_points' then
            v_points := (v_action ->> 'points')::int;
            perform public.engage_post_points(
              v_run.organization_id, v_run.customer_id, v_points, 'automation',
              left(coalesce(nullif(v_action ->> 'reason', ''), 'Automation: ' || v_name), 200),
              v_run.id, null, 'automation:' || v_run.id || ':' || (v_step ->> 'id'));
            perform public.engage_automation_log(v_run, v_step, 'done',
              'Added ' || v_points || ' points.');
          when 'assign_tag', 'add_to_segment' then
            v_text := trim(v_action ->> case when v_action ->> 'kind' = 'assign_tag'
                                             then 'tag' else 'segment' end);
            insert into public.automation_customer_tags (organization_id, customer_id, kind, name)
            values (v_run.organization_id, v_run.customer_id,
                    case when v_action ->> 'kind' = 'assign_tag' then 'tag' else 'segment' end,
                    v_text)
            on conflict do nothing;
            perform public.engage_automation_log(v_run, v_step, 'done',
              case when v_action ->> 'kind' = 'assign_tag' then 'Tagged “' || v_text || '”.'
                   else 'Added to “' || v_text || '”.' end);
          else
            perform public.engage_automation_log(v_run, v_step, 'failed',
              'This action isn’t available yet, so nothing was done.');
            v_run.status := 'failed';
            exit;
        end case;
      else
        perform public.engage_automation_log(v_run, v_step, 'failed', 'Unknown step.');
        v_run.status := 'failed';
        exit;
    end case;
  end loop;

  update public.automation_runs r
  set pending = v_run.pending, status = v_run.status, resume_at = v_run.resume_at,
      finished_at = case when v_run.status in ('completed', 'stopped', 'failed') then now() end
  where r.id = v_run.id;
end
$$;

-- Starts (once per workflow and trigger key) and advances a run. Never raises.
create or replace function public.engage_automation_launch(
  p_workflow public.automation_workflows, p_customer uuid, p_key text, p_label text
) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_id uuid;
begin
  insert into public.automation_runs (organization_id, workflow_id, workflow_version, customer_id,
                                      trigger_key, trigger_label, steps, pending)
  values (p_workflow.organization_id, p_workflow.id, p_workflow.version, p_customer, p_key,
          left(p_label, 200), p_workflow.steps, p_workflow.steps)
  on conflict on constraint automation_runs_once do nothing
  returning id into v_id;
  if v_id is null then
    return null;
  end if;
  begin
    perform public.engage_automation_advance(v_id);
  exception when others then
    insert into public.automation_run_steps (run_id, organization_id, step_id, outcome, detail)
    values (v_id, p_workflow.organization_id, '', 'failed', left('Error: ' || sqlerrm, 300));
    update public.automation_runs r set status = 'failed', resume_at = null, finished_at = now()
    where r.id = v_id;
  end;
  return v_id;
end
$$;

-- Starts runs of the organisation's active workflows for an event. p_match is the campaign,
-- location or reward the trigger may be narrowed to.
create or replace function public.engage_automation_start(
  p_org uuid, p_kind text, p_customer uuid, p_match uuid, p_key text, p_label text
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_w     public.automation_workflows%rowtype;
  v_field text := case p_kind when 'joined_campaign' then 'campaignId'
                              when 'visit_verified' then 'locationId'
                              when 'reward_claimed' then 'rewardId' end;
begin
  for v_w in
    select * from public.automation_workflows w
    where w.organization_id = p_org and w.status = 'active' and w.trigger ->> 'kind' = p_kind
      and (w.trigger ->> v_field is null or (w.trigger ->> v_field)::uuid = p_match)
    order by w.created_at
  loop
    perform public.engage_automation_launch(v_w, p_customer, p_key, p_label);
  end loop;
end
$$;

create or replace function public.engage_automation_on_join() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  perform public.engage_automation_start(new.organization_id, 'joined_campaign', new.customer_id,
    new.campaign_id, 'join:' || new.id,
    'Joined ' || coalesce((select c.name from public.campaigns c where c.id = new.campaign_id), 'a campaign'));
  return null;
end
$$;
create trigger participations_zzz_automation after insert on public.participations
for each row execute function public.engage_automation_on_join();

create or replace function public.engage_automation_on_visit() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  perform public.engage_automation_start(new.organization_id, 'visit_verified', new.customer_id,
    new.location_id, 'visit:' || new.id,
    'Visit verified at ' || coalesce((select l.name from public.locations l where l.id = new.location_id), 'a location'));
  return null;
end
$$;
create trigger visits_zzzz_automation after insert on public.visits
for each row execute function public.engage_automation_on_visit();

create or replace function public.engage_automation_on_claim() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.status <> 'cancelled' then
    perform public.engage_automation_start(new.organization_id, 'reward_claimed', new.customer_id,
      new.reward_id, 'claim:' || new.id,
      'Claimed ' || coalesce((select r.name from public.rewards r where r.id = new.reward_id), 'a reward'));
  end if;
  return null;
end
$$;
create trigger reward_claims_zzz_automation after insert on public.reward_claims
for each row execute function public.engage_automation_on_claim();

-- ---------------------------------------------------------------------------
-- Worker (engage_worker): resume due waits and start inactivity runs.
-- ---------------------------------------------------------------------------

create or replace function public.engage_automation_tick(p_limit integer default 500) returns integer
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_count integer := 0;
  v_run   record;
  v_w     public.automation_workflows%rowtype;
  v_c     record;
  v_days  integer;
begin
  for v_run in
    select r.id from public.automation_runs r
    join public.automation_workflows w on w.id = r.workflow_id and w.status = 'active'
    where r.status = 'waiting' and r.resume_at <= now()
    order by r.resume_at
    limit p_limit
  loop
    begin
      perform public.engage_automation_advance(v_run.id);
    exception when others then
      insert into public.automation_run_steps (run_id, organization_id, step_id, outcome, detail)
      select r.id, r.organization_id, '', 'failed', left('Error: ' || sqlerrm, 300)
      from public.automation_runs r where r.id = v_run.id;
      update public.automation_runs r set status = 'failed', resume_at = null, finished_at = now()
      where r.id = v_run.id;
    end;
    v_count := v_count + 1;
  end loop;

  for v_w in
    select * from public.automation_workflows w
    where w.status = 'active' and w.trigger ->> 'kind' = 'became_inactive'
  loop
    v_days := greatest(1, coalesce((v_w.trigger ->> 'days')::int, 30));
    for v_c in
      select cu.id, a.last_at
      from public.customers cu
      cross join lateral (
        select greatest(
          cu.created_at,
          (select max(v.verified_at) from public.visits v
           where v.organization_id = cu.organization_id and v.customer_id = cu.id),
          (select max(p.joined_at) from public.participations p
           where p.organization_id = cu.organization_id and p.customer_id = cu.id),
          (select max(rc.claimed_at) from public.reward_claims rc
           where rc.organization_id = cu.organization_id and rc.customer_id = cu.id)
        ) as last_at
      ) a
      where cu.organization_id = v_w.organization_id and cu.status = 'active'
        and a.last_at < now() - make_interval(days => v_days)
        and a.last_at >= v_w.activated_at - make_interval(days => v_days)
        and not exists (
          select 1 from public.automation_runs r
          where r.workflow_id = v_w.id
            and r.trigger_key = 'inactive:' || cu.id || ':' || to_char(a.last_at, 'YYYYMMDDHH24MISS'))
      limit greatest(0, p_limit - v_count)
    loop
      perform public.engage_automation_launch(v_w, v_c.id,
        'inactive:' || v_c.id || ':' || to_char(v_c.last_at, 'YYYYMMDDHH24MISS'),
        'No activity for ' || v_days || ' day' || case when v_days = 1 then '' else 's' end);
      v_count := v_count + 1;
    end loop;
  end loop;
  return v_count;
end
$$;

-- ---------------------------------------------------------------------------
-- Grants and row-level security
-- ---------------------------------------------------------------------------

revoke all on public.automation_workflows, public.automation_runs, public.automation_run_steps,
  public.automation_customer_tags from public, anon, authenticated;

grant select, insert on public.automation_workflows to engage_app;
grant update (name, description, status, trigger, steps, version, activated_at, updated_by)
  on public.automation_workflows to engage_app;
grant select on public.automation_runs, public.automation_run_steps, public.automation_customer_tags
  to engage_app;

alter table public.automation_workflows enable row level security;
alter table public.automation_runs enable row level security;
alter table public.automation_run_steps enable row level security;
alter table public.automation_customer_tags enable row level security;

create policy automation_workflows_select on public.automation_workflows for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy automation_workflows_insert on public.automation_workflows for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and status = 'draft');
create policy automation_workflows_update on public.automation_workflows for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));
create policy automation_runs_select on public.automation_runs for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy automation_run_steps_select on public.automation_run_steps for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy automation_customer_tags_select on public.automation_customer_tags for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'customers.read'));

revoke execute on function
  public.engage_automation_guard(),
  public.engage_automation_eval(uuid, uuid, jsonb),
  public.engage_automation_log(public.automation_runs, jsonb, text, text),
  public.engage_automation_advance(uuid),
  public.engage_automation_launch(public.automation_workflows, uuid, text, text),
  public.engage_automation_start(uuid, text, uuid, uuid, text, text),
  public.engage_automation_on_join(),
  public.engage_automation_on_visit(),
  public.engage_automation_on_claim(),
  public.engage_automation_tick(integer)
from public, anon, authenticated;

grant execute on function public.engage_automation_tick(integer) to engage_worker;
