-- Organisation settings, the team directory and the audit log reader (core loop, part 1).
-- Adds columns and functions only; nothing is dropped or rewritten.

-- ---------------------------------------------------------------------------
-- Organisation profile, regional defaults and the invite domain rule
-- ---------------------------------------------------------------------------

alter table public.organizations
  add column type                  text not null default 'business',
  add column contact_email         text,
  add column website               text,
  add column country               text not null default 'IN',
  add column timezone              text not null default 'Asia/Kolkata',
  add column currency              text not null default 'INR',
  add column allowed_email_domains text[] not null default '{}',
  add column updated_by            uuid references auth.users (id) on delete set null,
  add constraint organizations_type_check
    check (type in ('business', 'festival', 'agency', 'enterprise')),
  add constraint organizations_contact_email_format
    check (char_length(contact_email) <= 254 and contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add constraint organizations_website_format
    check (char_length(website) <= 500 and website ~ '^https?://'),
  add constraint organizations_country_format check (country ~ '^[A-Z]{2}$'),
  add constraint organizations_timezone_length check (char_length(timezone) between 1 and 64),
  add constraint organizations_currency_check
    check (currency in ('INR', 'AED', 'SGD', 'GBP', 'USD', 'EUR')),
  add constraint organizations_allowed_domains_max
    check (cardinality(allowed_email_domains) <= 10);

-- Invitations only go to the organisation's allowed email domains, when it has any. The API
-- checks this too; the trigger keeps the rule even for callers that skip the API's check.
create or replace function public.engage_guard_invitation_domain() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_domains text[];
begin
  select o.allowed_email_domains into v_domains
  from public.organizations o where o.id = new.organization_id;
  if cardinality(v_domains) > 0
     and lower(split_part(new.email, '@', 2)) <> all (v_domains) then
    raise exception 'DOMAIN_NOT_ALLOWED: Invitations can only go to %',
      array_to_string(v_domains, ', ')
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

create trigger invitations_guard_domain
  before insert on public.invitations
  for each row execute function public.engage_guard_invitation_domain();

-- ---------------------------------------------------------------------------
-- Team directory: one row per person, with their org role and business roles
-- ---------------------------------------------------------------------------

create or replace function public.engage_team_directory(p_org uuid)
returns table (
  user_id uuid, email text, display_name text,
  org_member_id uuid, org_role text, org_status text, invited_by_name text,
  businesses jsonb, joined_at timestamptz, last_active_at timestamptz
)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  with people as (
    select m.user_id from public.org_members m where m.organization_id = p_org
    union
    select bm.user_id from public.business_members bm where bm.organization_id = p_org
  )
  select
    p.user_id,
    u.email,
    nullif(u.profile ->> 'name', ''),
    m.id,
    m.role,
    m.status,
    coalesce(nullif(inv.profile ->> 'name', ''), inv.email),
    coalesce((
      select jsonb_agg(
               jsonb_build_object('id', b.id, 'name', b.name, 'role', bm.role, 'status', bm.status)
               order by b.name, b.id)
      from public.business_members bm
      join public.businesses b on b.organization_id = bm.organization_id and b.id = bm.business_id
      where bm.organization_id = p_org and bm.user_id = p.user_id
    ), '[]'::jsonb),
    least(m.created_at, (
      select min(bm.created_at) from public.business_members bm
      where bm.organization_id = p_org and bm.user_id = p.user_id
    )),
    (
      select max(a.created_at) from public.audit_logs a
      where a.organization_id = p_org and a.actor_user_id = p.user_id
    )
  from people p
  join auth.users u on u.id = p.user_id
  left join public.org_members m on m.organization_id = p_org and m.user_id = p.user_id
  left join auth.users inv on inv.id = m.invited_by
  where public.engage_is_current_org(p_org)
    and public.engage_has_org_permission(p_org, 'members.read')
  order by 9, 1
$$;

-- ---------------------------------------------------------------------------
-- Audit log reader: entries newest first, with the actor's name resolved
-- ---------------------------------------------------------------------------

create or replace function public.engage_audit_log(
  p_org uuid, p_limit integer, p_before timestamptz, p_prefixes text[]
)
returns table (
  id uuid, created_at timestamptz, actor_user_id uuid, actor_name text, action text,
  target_type text, target_id uuid, metadata jsonb, ip_address inet, request_id text
)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select a.id, a.created_at, a.actor_user_id,
         coalesce(nullif(u.profile ->> 'name', ''), u.email),
         a.action, a.target_type, a.target_id, a.metadata, a.ip_address, a.request_id
  from public.audit_logs a
  left join auth.users u on u.id = a.actor_user_id
  where a.organization_id = p_org
    and public.engage_is_current_org(p_org)
    and public.engage_has_org_permission(p_org, 'audit.read')
    and (p_before is null or a.created_at < p_before)
    and (p_prefixes is null or split_part(a.action, '.', 1) = any (p_prefixes))
  order by a.created_at desc, a.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

-- ---------------------------------------------------------------------------
-- Names of people connected to the organisation (team members, inviters), for
-- callers who belong to it. Only names and emails of people tied to this org.
-- ---------------------------------------------------------------------------

create or replace function public.engage_org_user_names(p_org uuid, p_ids uuid[])
returns table (user_id uuid, name text)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select u.id, coalesce(nullif(u.profile ->> 'name', ''), u.email)
  from auth.users u
  where u.id = any (p_ids)
    and public.engage_is_current_org(p_org)
    and (
      public.engage_is_org_member(p_org)
      or exists (
        select 1 from public.business_members bm
        where bm.organization_id = p_org
          and bm.user_id = public.engage_current_user_id()
          and bm.status = 'active'
      )
    )
    and (
      exists (select 1 from public.org_members m
              where m.organization_id = p_org and m.user_id = u.id)
      or exists (select 1 from public.business_members bm
                 where bm.organization_id = p_org and bm.user_id = u.id)
      or exists (select 1 from public.invitations i
                 where i.organization_id = p_org and i.invited_by = u.id)
    )
$$;

revoke execute on function
  public.engage_guard_invitation_domain(),
  public.engage_team_directory(uuid),
  public.engage_audit_log(uuid, integer, timestamptz, text[]),
  public.engage_org_user_names(uuid, uuid[])
from public, anon, authenticated;

grant execute on function
  public.engage_team_directory(uuid),
  public.engage_audit_log(uuid, integer, timestamptz, text[]),
  public.engage_org_user_names(uuid, uuid[])
to engage_app;
