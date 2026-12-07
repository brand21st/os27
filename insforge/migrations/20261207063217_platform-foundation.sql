-- Engage OS platform foundation (M2)
--
-- Tenancy model
--   * Every tenant row carries organization_id. Child rows reference parents through
--     composite (organization_id, id) foreign keys, so a row can never point at a
--     row that belongs to another organization.
--   * The API connects as a LOGIN role that is a member of `engage_app` (NOLOGIN,
--     NOBYPASSRLS). All grants and policies below target `engage_app` only.
--   * Each API transaction sets these transaction-local settings (see withTenant):
--       app.user_id  - the authenticated InsForge user id
--       app.org_id   - the organization the request acts on (may be empty)
--   * `anon` and `authenticated` (InsForge's PostgREST roles) get NO access to these
--     tables, so business data can only be changed through NestJS.
--
-- Prerequisite: `pnpm db:provision` (creates engage_app / engage_api as superuser).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'engage_app') then
    raise exception 'Role engage_app is missing. Run "pnpm db:provision" before applying this migration.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Request context
-- ---------------------------------------------------------------------------

create or replace function public.engage_current_user_id() returns uuid
language sql stable
as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create or replace function public.engage_current_org_id() returns uuid
language sql stable
as $$ select nullif(current_setting('app.org_id', true), '')::uuid $$;

create or replace function public.engage_touch_updated_at() returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- Organizations, members, roles and permissions
-- ---------------------------------------------------------------------------

create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null,
  name        text not null,
  status      text not null default 'active',
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint organizations_slug_format check (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$'),
  constraint organizations_name_length check (char_length(name) between 1 and 200),
  constraint organizations_status_check check (status in ('active', 'suspended', 'archived'))
);
create unique index organizations_slug_key on public.organizations (slug);

create table public.org_members (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  user_id          uuid not null references auth.users (id) on delete cascade,
  role             text not null,
  status           text not null default 'active',
  invited_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint org_members_role_check
    check (role in ('org_owner', 'org_admin', 'festival_admin', 'sponsor', 'contest_judge')),
  constraint org_members_status_check check (status in ('active', 'suspended')),
  constraint org_members_org_user_key unique (organization_id, user_id),
  constraint org_members_org_id_key unique (organization_id, id)
);
create index org_members_user_idx on public.org_members (user_id);

-- Global reference data: which permissions each role grants.
create table public.role_permissions (
  role        text not null,
  permission  text not null,
  primary key (role, permission)
);

create table public.platform_admins (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);

insert into public.role_permissions (role, permission)
select r.role, p.permission
from (values
  ('org_owner',      array['org.read','org.update','members.read','members.manage','businesses.read','businesses.manage','locations.manage','customers.read','customers.manage','campaigns.read','campaigns.manage','rewards.manage','redemptions.verify','analytics.read','audit.read']),
  ('org_admin',      array['org.read','org.update','members.read','members.manage','businesses.read','businesses.manage','locations.manage','customers.read','customers.manage','campaigns.read','campaigns.manage','rewards.manage','redemptions.verify','analytics.read','audit.read']),
  ('festival_admin', array['org.read','members.read','businesses.read','businesses.manage','locations.manage','customers.read','campaigns.read','campaigns.manage','rewards.manage','redemptions.verify','analytics.read']),
  ('sponsor',        array['org.read','campaigns.read','analytics.aggregate.read']),
  ('contest_judge',  array['org.read','campaigns.read','contests.judge']),
  ('business_owner', array['business.read','business.update','business.members.manage','locations.manage','redemptions.verify','business.analytics.read']),
  ('business_staff', array['business.read','redemptions.verify'])
) as r(role, permissions)
cross join lateral unnest(r.permissions) as p(permission);

-- ---------------------------------------------------------------------------
-- Businesses and locations
-- ---------------------------------------------------------------------------

create table public.businesses (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  slug             text not null,
  name             text not null,
  category         text,
  description      text,
  status           text not null default 'active',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint businesses_slug_format check (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$'),
  constraint businesses_name_length check (char_length(name) between 1 and 200),
  constraint businesses_status_check check (status in ('pending', 'active', 'suspended', 'archived')),
  constraint businesses_org_slug_key unique (organization_id, slug),
  constraint businesses_org_id_key unique (organization_id, id)
);

create table public.business_members (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  business_id      uuid not null,
  user_id          uuid not null references auth.users (id) on delete cascade,
  role             text not null,
  status           text not null default 'active',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint business_members_business_fk foreign key (organization_id, business_id)
    references public.businesses (organization_id, id) on delete cascade,
  constraint business_members_role_check check (role in ('business_owner', 'business_staff')),
  constraint business_members_status_check check (status in ('active', 'suspended')),
  constraint business_members_business_user_key unique (business_id, user_id),
  constraint business_members_org_id_key unique (organization_id, id)
);
create index business_members_user_idx on public.business_members (user_id);
create index business_members_org_business_idx on public.business_members (organization_id, business_id);

create table public.locations (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  business_id      uuid not null,
  name             text not null,
  address          text,
  latitude         numeric(9, 6),
  longitude        numeric(9, 6),
  timezone         text not null default 'Asia/Kolkata',
  status           text not null default 'active',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint locations_business_fk foreign key (organization_id, business_id)
    references public.businesses (organization_id, id) on delete cascade,
  constraint locations_name_length check (char_length(name) between 1 and 200),
  constraint locations_latitude_range check (latitude between -90 and 90),
  constraint locations_longitude_range check (longitude between -180 and 180),
  constraint locations_status_check check (status in ('active', 'inactive')),
  constraint locations_org_id_key unique (organization_id, id)
);
create index locations_org_business_idx on public.locations (organization_id, business_id);

-- ---------------------------------------------------------------------------
-- Customers and consent
-- ---------------------------------------------------------------------------

create table public.customers (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  user_id          uuid references auth.users (id) on delete set null,
  display_name     text,
  email            text,
  phone            text,
  status           text not null default 'active',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint customers_status_check check (status in ('active', 'blocked', 'erased')),
  constraint customers_org_id_key unique (organization_id, id)
);
create unique index customers_org_user_key on public.customers (organization_id, user_id)
  where user_id is not null;

-- Append-only consent history; the latest row per (customer, purpose) is the current state.
create table public.consents (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  customer_id      uuid not null,
  purpose          text not null,
  status           text not null,
  source           text not null,
  policy_version   text,
  recorded_by      uuid,
  recorded_at      timestamptz not null default now(),
  constraint consents_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint consents_purpose_check
    check (purpose in ('terms', 'marketing_email', 'marketing_sms', 'marketing_whatsapp', 'analytics')),
  constraint consents_status_check check (status in ('granted', 'withdrawn'))
);
create index consents_customer_purpose_idx
  on public.consents (organization_id, customer_id, purpose, recorded_at desc);

create view public.consent_current
with (security_invoker = true) as
select distinct on (organization_id, customer_id, purpose)
  organization_id, customer_id, purpose, status, source, policy_version, recorded_at
from public.consents
order by organization_id, customer_id, purpose, recorded_at desc, id desc;

-- ---------------------------------------------------------------------------
-- Audit, events, outbox, idempotency
-- ---------------------------------------------------------------------------

create table public.audit_logs (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid references public.organizations (id) on delete cascade,
  actor_user_id    uuid,
  action           text not null,
  target_type      text,
  target_id        uuid,
  metadata         jsonb not null default '{}'::jsonb,
  request_id       text,
  ip_address       inet,
  created_at       timestamptz not null default now()
);
create index audit_logs_org_created_idx on public.audit_logs (organization_id, created_at desc);

create table public.domain_events (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  type             text not null,
  version          integer not null default 1,
  customer_id      uuid,
  campaign_id      uuid,
  location_id      uuid,
  source           text not null,
  metadata         jsonb not null default '{}'::jsonb,
  correlation_id   text,
  idempotency_key  text not null,
  occurred_at      timestamptz not null default now(),
  recorded_at      timestamptz not null default now(),
  constraint domain_events_type_format check (type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  constraint domain_events_version_positive check (version > 0),
  constraint domain_events_idempotency_key unique (organization_id, idempotency_key)
);
create index domain_events_org_type_time_idx on public.domain_events (organization_id, type, occurred_at desc);
create index domain_events_org_customer_idx on public.domain_events (organization_id, customer_id, occurred_at desc)
  where customer_id is not null;

create table public.outbox (
  id               bigint generated always as identity primary key,
  event_id         uuid not null references public.domain_events (id) on delete cascade,
  organization_id  uuid not null,
  topic            text not null,
  payload          jsonb not null,
  status           text not null default 'pending',
  attempts         integer not null default 0,
  available_at     timestamptz not null default now(),
  last_error       text,
  created_at       timestamptz not null default now(),
  published_at     timestamptz,
  constraint outbox_status_check check (status in ('pending', 'published', 'dead')),
  constraint outbox_event_topic_key unique (event_id, topic)
);
create index outbox_pending_idx on public.outbox (available_at, id) where status = 'pending';

create table public.idempotency_keys (
  user_id          uuid not null,
  scope            text not null,
  key              text not null,
  organization_id  uuid,
  request_hash     text not null,
  status           text not null default 'in_progress',
  response_status  integer,
  response_body    jsonb,
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null default now() + interval '24 hours',
  primary key (user_id, scope, key),
  constraint idempotency_keys_status_check check (status in ('in_progress', 'completed')),
  constraint idempotency_keys_key_length check (char_length(key) between 8 and 128)
);
create index idempotency_keys_expiry_idx on public.idempotency_keys (expires_at);

-- ---------------------------------------------------------------------------
-- Access helpers (SECURITY DEFINER so policies can check membership without
-- recursing through other policies). search_path is pinned for safety.
-- ---------------------------------------------------------------------------

create or replace function public.engage_is_platform_admin() returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.platform_admins where user_id = public.engage_current_user_id()
  )
$$;

create or replace function public.engage_is_org_member(p_org uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.org_members m
    where m.organization_id = p_org
      and m.user_id = public.engage_current_user_id()
      and m.status = 'active'
  )
$$;

create or replace function public.engage_has_org_permission(p_org uuid, p_permission text) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1
    from public.org_members m
    join public.role_permissions rp on rp.role = m.role
    where m.organization_id = p_org
      and m.user_id = public.engage_current_user_id()
      and m.status = 'active'
      and rp.permission = p_permission
  )
$$;

create or replace function public.engage_business_role(p_org uuid, p_business uuid) returns text
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select bm.role from public.business_members bm
  where bm.organization_id = p_org
    and bm.business_id = p_business
    and bm.user_id = public.engage_current_user_id()
    and bm.status = 'active'
$$;

create or replace function public.engage_is_business_member_of_org(p_org uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.business_members bm
    where bm.organization_id = p_org
      and bm.user_id = public.engage_current_user_id()
      and bm.status = 'active'
  )
$$;

create or replace function public.engage_is_customer_of_org(p_org uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.customers c
    where c.organization_id = p_org
      and c.user_id = public.engage_current_user_id()
      and c.status = 'active'
  )
$$;

-- True when the row belongs to the organization the request acts on.
create or replace function public.engage_is_current_org(p_org uuid) returns boolean
language sql stable
as $$ select p_org is not null and p_org = public.engage_current_org_id() $$;

-- Creates an organization and makes the current user its owner in one step.
create or replace function public.engage_create_organization(p_slug text, p_name text) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_user uuid := public.engage_current_user_id();
  v_org  uuid;
begin
  if v_user is null then
    raise exception 'No authenticated user in the request context' using errcode = '42501';
  end if;
  insert into public.organizations (slug, name, created_by)
  values (p_slug, p_name, v_user)
  returning id into v_org;
  insert into public.org_members (organization_id, user_id, role)
  values (v_org, v_user, 'org_owner');
  return v_org;
end
$$;

-- An organization must always keep at least one active owner.
create or replace function public.engage_guard_last_owner() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if old.role = 'org_owner' and old.status = 'active'
     and (tg_op = 'DELETE' or new.role <> 'org_owner' or new.status <> 'active') then
    -- Serialize concurrent owner changes for this organization. When the organization
    -- itself is being deleted (cascade) the row is gone and the check is skipped.
    perform 1 from public.organizations where id = old.organization_id for update;
    if found and not exists (
      select 1 from public.org_members
      where organization_id = old.organization_id
        and role = 'org_owner' and status = 'active' and id <> old.id
    ) then
      raise exception 'An organization must keep at least one active owner' using errcode = 'P0001';
    end if;
  end if;
  return coalesce(new, old);
end
$$;

create trigger org_members_guard_last_owner
  before update or delete on public.org_members
  for each row execute function public.engage_guard_last_owner();

create trigger organizations_touch before update on public.organizations
  for each row execute function public.engage_touch_updated_at();
create trigger org_members_touch before update on public.org_members
  for each row execute function public.engage_touch_updated_at();
create trigger businesses_touch before update on public.businesses
  for each row execute function public.engage_touch_updated_at();
create trigger business_members_touch before update on public.business_members
  for each row execute function public.engage_touch_updated_at();
create trigger locations_touch before update on public.locations
  for each row execute function public.engage_touch_updated_at();
create trigger customers_touch before update on public.customers
  for each row execute function public.engage_touch_updated_at();

-- ---------------------------------------------------------------------------
-- Privileges: nothing for InsForge's public roles; exact grants for engage_app.
-- ---------------------------------------------------------------------------

revoke all on
  public.organizations, public.org_members, public.role_permissions, public.platform_admins,
  public.businesses, public.business_members, public.locations, public.customers,
  public.consents, public.consent_current, public.audit_logs, public.domain_events,
  public.outbox, public.idempotency_keys
from public, anon, authenticated;

revoke all on sequence public.outbox_id_seq from public, anon, authenticated;

revoke execute on function
  public.engage_current_user_id(), public.engage_current_org_id(), public.engage_touch_updated_at(),
  public.engage_is_platform_admin(), public.engage_is_org_member(uuid),
  public.engage_has_org_permission(uuid, text), public.engage_business_role(uuid, uuid),
  public.engage_is_business_member_of_org(uuid), public.engage_is_customer_of_org(uuid),
  public.engage_is_current_org(uuid), public.engage_create_organization(text, text),
  public.engage_guard_last_owner()
from public, anon, authenticated;

grant execute on function
  public.engage_current_user_id(), public.engage_current_org_id(),
  public.engage_is_platform_admin(), public.engage_is_org_member(uuid),
  public.engage_has_org_permission(uuid, text), public.engage_business_role(uuid, uuid),
  public.engage_is_business_member_of_org(uuid), public.engage_is_customer_of_org(uuid),
  public.engage_is_current_org(uuid), public.engage_create_organization(text, text)
to engage_app;

grant select, update                 on public.organizations     to engage_app;
grant select, insert, update, delete on public.org_members       to engage_app;
grant select                         on public.role_permissions  to engage_app;
grant select, insert, update         on public.businesses        to engage_app;
grant select, insert, update, delete on public.business_members  to engage_app;
grant select, insert, update         on public.locations         to engage_app;
grant select, insert, update         on public.customers         to engage_app;
grant select, insert                 on public.consents          to engage_app;
grant select                         on public.consent_current   to engage_app;
grant select, insert                 on public.audit_logs        to engage_app;
grant select, insert                 on public.domain_events     to engage_app;
grant insert                         on public.outbox            to engage_app;
grant select, insert, update, delete on public.idempotency_keys  to engage_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.organizations    enable row level security;
alter table public.org_members      enable row level security;
alter table public.role_permissions enable row level security;
alter table public.platform_admins  enable row level security;
alter table public.businesses       enable row level security;
alter table public.business_members enable row level security;
alter table public.locations        enable row level security;
alter table public.customers        enable row level security;
alter table public.consents         enable row level security;
alter table public.audit_logs       enable row level security;
alter table public.domain_events    enable row level security;
alter table public.outbox           enable row level security;
alter table public.idempotency_keys enable row level security;

-- organizations: visible to anyone with a relationship to the org; updates need org.update.
create policy organizations_select on public.organizations for select to engage_app
  using (
    public.engage_is_org_member(id)
    or public.engage_is_business_member_of_org(id)
    or public.engage_is_platform_admin()
  );
create policy organizations_update on public.organizations for update to engage_app
  using (public.engage_is_current_org(id) and public.engage_has_org_permission(id, 'org.update'))
  with check (public.engage_is_current_org(id) and public.engage_has_org_permission(id, 'org.update'));

-- org_members: a user sees their own memberships; members see the current org's roster.
create policy org_members_select on public.org_members for select to engage_app
  using (
    user_id = public.engage_current_user_id()
    or (public.engage_is_current_org(organization_id) and public.engage_is_org_member(organization_id))
  );
create policy org_members_insert on public.org_members for insert to engage_app
  with check (
    public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'members.manage')
  );
create policy org_members_update on public.org_members for update to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'members.manage')
  )
  with check (
    public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'members.manage')
  );
create policy org_members_delete on public.org_members for delete to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'members.manage')
  );

-- role_permissions: read-only reference data.
create policy role_permissions_select on public.role_permissions for select to engage_app
  using (true);

-- platform_admins: no policies for engage_app (only reachable through engage_is_platform_admin()).

-- businesses: org members see all businesses in the current org; business members see their own.
create policy businesses_select on public.businesses for select to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_is_org_member(organization_id)
      or public.engage_business_role(organization_id, id) is not null
    )
  );
create policy businesses_insert on public.businesses for insert to engage_app
  with check (
    public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'businesses.manage')
  );
create policy businesses_update on public.businesses for update to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'businesses.manage')
      or public.engage_business_role(organization_id, id) = 'business_owner'
    )
  )
  with check (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'businesses.manage')
      or public.engage_business_role(organization_id, id) = 'business_owner'
    )
  );

-- business_members
create policy business_members_select on public.business_members for select to engage_app
  using (
    user_id = public.engage_current_user_id()
    or (
      public.engage_is_current_org(organization_id)
      and (
        public.engage_is_org_member(organization_id)
        or public.engage_business_role(organization_id, business_id) is not null
      )
    )
  );
create policy business_members_write on public.business_members for all to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'businesses.manage')
      or public.engage_business_role(organization_id, business_id) = 'business_owner'
    )
  )
  with check (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'businesses.manage')
      or public.engage_business_role(organization_id, business_id) = 'business_owner'
    )
  );

-- locations
create policy locations_select on public.locations for select to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_is_org_member(organization_id)
      or public.engage_business_role(organization_id, business_id) is not null
    )
  );
create policy locations_insert on public.locations for insert to engage_app
  with check (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'locations.manage')
      or public.engage_business_role(organization_id, business_id) = 'business_owner'
    )
  );
create policy locations_update on public.locations for update to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'locations.manage')
      or public.engage_business_role(organization_id, business_id) = 'business_owner'
    )
  )
  with check (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'locations.manage')
      or public.engage_business_role(organization_id, business_id) = 'business_owner'
    )
  );

-- customers: staff with customers.read see the org's customers; a customer sees their own row.
create policy customers_select on public.customers for select to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'customers.read')
      or user_id = public.engage_current_user_id()
    )
  );
create policy customers_insert on public.customers for insert to engage_app
  with check (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'customers.manage')
      or user_id = public.engage_current_user_id()
    )
  );
create policy customers_update on public.customers for update to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'customers.manage')
      or user_id = public.engage_current_user_id()
    )
  )
  with check (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'customers.manage')
      or user_id = public.engage_current_user_id()
    )
  );

-- consents: append-only; readable by staff with customers.read and by the customer.
create policy consents_select on public.consents for select to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'customers.read')
      or exists (
        select 1 from public.customers c
        where c.organization_id = consents.organization_id
          and c.id = consents.customer_id
          and c.user_id = public.engage_current_user_id()
      )
    )
  );
create policy consents_insert on public.consents for insert to engage_app
  with check (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_has_org_permission(organization_id, 'customers.manage')
      or exists (
        select 1 from public.customers c
        where c.organization_id = consents.organization_id
          and c.id = consents.customer_id
          and c.user_id = public.engage_current_user_id()
      )
    )
  );

-- audit_logs: append-only.
create policy audit_logs_select on public.audit_logs for select to engage_app
  using (
    (public.engage_is_current_org(organization_id)
      and public.engage_has_org_permission(organization_id, 'audit.read'))
    or public.engage_is_platform_admin()
  );
create policy audit_logs_insert on public.audit_logs for insert to engage_app
  with check (
    (organization_id is null or public.engage_is_current_org(organization_id))
    and (actor_user_id is null or actor_user_id = public.engage_current_user_id())
  );

-- domain_events: append-only; written by anyone acting within the org, read by analytics staff.
create policy domain_events_select on public.domain_events for select to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'analytics.read')
  );
create policy domain_events_insert on public.domain_events for insert to engage_app
  with check (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_is_org_member(organization_id)
      or public.engage_is_business_member_of_org(organization_id)
      or public.engage_is_customer_of_org(organization_id)
    )
  );

-- outbox: the API only appends; the worker role (M6) publishes.
create policy outbox_insert on public.outbox for insert to engage_app
  with check (
    public.engage_is_current_org(organization_id)
    and (
      public.engage_is_org_member(organization_id)
      or public.engage_is_business_member_of_org(organization_id)
      or public.engage_is_customer_of_org(organization_id)
    )
  );

-- idempotency_keys: private to the user who sent the request.
create policy idempotency_keys_owner on public.idempotency_keys for all to engage_app
  using (user_id = public.engage_current_user_id())
  with check (user_id = public.engage_current_user_id());
