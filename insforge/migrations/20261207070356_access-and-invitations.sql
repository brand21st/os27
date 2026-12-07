-- Engage OS M3: access control hardening, invitations and business profile fields.
--
-- Additive only. Adds:
--   * Guards that stop privilege escalation through the API role:
--       - only an organization owner can grant, change or remove the owner role;
--       - only staff with businesses.manage can change a business status
--         (a business owner cannot approve or reactivate their own business);
--       - membership and business rows cannot be moved to another organization or user.
--   * invitations: email invitations to an organization role or a business role. Only a
--     SHA-256 hash of the token is stored; the API returns the token once.
--   * engage_accept_invitation(token): the only way an invitee joins. It checks that the
--     signed-in user's verified email matches the invitation.
--   * Member directory functions, so the API can show names and emails without being
--     able to read auth.users itself.
--   * Business contact, logo and opening hours columns used by the dashboard.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'engage_app') then
    raise exception 'Role engage_app is missing. Run pnpm db:provision before this migration.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Business profile fields
-- ---------------------------------------------------------------------------

alter table public.businesses
  add column contact_phone text,
  add column contact_email text,
  add column website       text,
  add column logo_url      text,
  add column opening_hours jsonb,
  add constraint businesses_category_length check (char_length(category) <= 100),
  add constraint businesses_description_length check (char_length(description) <= 500),
  add constraint businesses_contact_phone_format check (contact_phone ~ '^\+?[0-9 ()-]{7,20}$'),
  add constraint businesses_contact_email_format
    check (char_length(contact_email) <= 254 and contact_email like '%_@_%'),
  add constraint businesses_website_format
    check (char_length(website) <= 500 and website ~ '^https?://'),
  add constraint businesses_logo_url_format
    check (char_length(logo_url) <= 1000 and logo_url ~ '^https://'),
  add constraint businesses_opening_hours_array check (jsonb_typeof(opening_hours) = 'array');

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.engage_is_org_owner(p_org uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.org_members m
    where m.organization_id = p_org
      and m.user_id = public.engage_current_user_id()
      and m.status = 'active'
      and m.role = 'org_owner'
  )
$$;

-- True when the current statement runs as the API role. Trusted SECURITY DEFINER
-- functions (such as engage_accept_invitation) run as the migration owner instead, and
-- superusers doing manual repairs are not restricted.
create or replace function public.engage_is_api_caller() returns boolean
language sql stable set search_path = pg_catalog, public, pg_temp
as $$
  select pg_has_role(current_user, 'engage_app', 'MEMBER')
     and not coalesce((select r.rolsuper from pg_roles r where r.rolname = current_user), false)
$$;

-- ---------------------------------------------------------------------------
-- Escalation guards (security invoker, so current_user is the real caller)
-- ---------------------------------------------------------------------------

create or replace function public.engage_guard_org_member_change() returns trigger
language plpgsql set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid := coalesce(new.organization_id, old.organization_id);
begin
  if not public.engage_is_api_caller() then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE'
     and (new.organization_id <> old.organization_id or new.user_id <> old.user_id) then
    raise exception 'A membership cannot be moved to another organization or user'
      using errcode = '42501';
  end if;
  if ((tg_op <> 'DELETE' and new.role = 'org_owner') or (tg_op <> 'INSERT' and old.role = 'org_owner'))
     and not public.engage_is_org_owner(v_org) then
    raise exception 'Only an organization owner can grant, change or remove the owner role'
      using errcode = '42501';
  end if;
  return coalesce(new, old);
end
$$;

create trigger org_members_guard_change
  before insert or update or delete on public.org_members
  for each row execute function public.engage_guard_org_member_change();

create or replace function public.engage_guard_business_change() returns trigger
language plpgsql set search_path = pg_catalog, public, pg_temp
as $$
begin
  if not public.engage_is_api_caller() then
    return new;
  end if;
  if new.organization_id <> old.organization_id then
    raise exception 'A business cannot be moved to another organization' using errcode = '42501';
  end if;
  if new.status is distinct from old.status
     and not public.engage_has_org_permission(new.organization_id, 'businesses.manage') then
    raise exception 'Changing a business status needs the businesses.manage permission'
      using errcode = '42501';
  end if;
  return new;
end
$$;

create trigger businesses_guard_change
  before update on public.businesses
  for each row execute function public.engage_guard_business_change();

create or replace function public.engage_guard_business_member_change() returns trigger
language plpgsql set search_path = pg_catalog, public, pg_temp
as $$
begin
  if public.engage_is_api_caller()
     and (new.organization_id <> old.organization_id
          or new.business_id <> old.business_id
          or new.user_id <> old.user_id) then
    raise exception 'A business membership cannot be moved' using errcode = '42501';
  end if;
  return new;
end
$$;

create trigger business_members_guard_change
  before update on public.business_members
  for each row execute function public.engage_guard_business_member_change();

-- ---------------------------------------------------------------------------
-- Invitations
-- ---------------------------------------------------------------------------

create table public.invitations (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  business_id      uuid,
  email            text not null,
  role             text not null,
  token_hash       text not null,
  status           text not null default 'pending',
  invited_by       uuid references auth.users (id) on delete set null,
  accepted_by      uuid references auth.users (id) on delete set null,
  accepted_at      timestamptz,
  expires_at       timestamptz not null default now() + interval '7 days',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint invitations_business_fk foreign key (organization_id, business_id)
    references public.businesses (organization_id, id) on delete cascade,
  constraint invitations_email_format
    check (email = lower(email) and char_length(email) <= 254 and email like '%_@_%'),
  constraint invitations_role_scope check (
    (business_id is null
      and role in ('org_owner', 'org_admin', 'festival_admin', 'sponsor', 'contest_judge'))
    or (business_id is not null and role in ('business_owner', 'business_staff'))
  ),
  constraint invitations_status_check check (status in ('pending', 'accepted', 'revoked')),
  constraint invitations_token_hash_format check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint invitations_token_hash_key unique (token_hash),
  constraint invitations_org_id_key unique (organization_id, id)
);

-- One pending invitation per email and scope (organization, or one business).
create unique index invitations_pending_email_key on public.invitations (
  organization_id,
  coalesce(business_id, '00000000-0000-0000-0000-000000000000'::uuid),
  email
) where status = 'pending';

create trigger invitations_touch before update on public.invitations
  for each row execute function public.engage_touch_updated_at();

create or replace function public.engage_can_manage_invitation(
  p_org uuid, p_business uuid, p_role text
) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select case
    when p_business is null then
      public.engage_has_org_permission(p_org, 'members.manage')
      and (p_role <> 'org_owner' or public.engage_is_org_owner(p_org))
    else
      public.engage_has_org_permission(p_org, 'businesses.manage')
      or public.engage_business_role(p_org, p_business) = 'business_owner'
  end
$$;

-- Accepts an invitation for the signed-in user. Runs as the migration owner so it can
-- read the user's verified email and add the membership the invitation grants.
create or replace function public.engage_accept_invitation(p_token text)
returns table (organization_id uuid, business_id uuid, role text)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_user     uuid := public.engage_current_user_id();
  v_email    text;
  v_verified boolean;
  v_inv      public.invitations%rowtype;
begin
  if v_user is null then
    raise exception 'No authenticated user in the request context' using errcode = '42501';
  end if;
  if p_token is null or char_length(p_token) not between 32 and 128 then
    raise exception 'Invitation is invalid or has expired' using errcode = 'P0002';
  end if;

  select * into v_inv from public.invitations i
  where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  for update;
  if not found or v_inv.status <> 'pending' or v_inv.expires_at <= now() then
    raise exception 'Invitation is invalid or has expired' using errcode = 'P0002';
  end if;

  select lower(u.email), coalesce(u.email_verified, false) into v_email, v_verified
  from auth.users u where u.id = v_user;
  if v_email is distinct from v_inv.email then
    raise exception 'This invitation was sent to a different email address' using errcode = '42501';
  end if;
  if not v_verified then
    raise exception 'Verify your email address before accepting the invitation'
      using errcode = '42501';
  end if;

  if v_inv.business_id is null then
    insert into public.org_members (organization_id, user_id, role, invited_by)
    values (v_inv.organization_id, v_user, v_inv.role, v_inv.invited_by)
    on conflict (organization_id, user_id) do nothing;
  else
    if exists (
      select 1 from public.businesses b
      where b.organization_id = v_inv.organization_id
        and b.id = v_inv.business_id
        and b.status = 'archived'
    ) then
      raise exception 'Invitation is invalid or has expired' using errcode = 'P0002';
    end if;
    insert into public.business_members (organization_id, business_id, user_id, role)
    values (v_inv.organization_id, v_inv.business_id, v_user, v_inv.role)
    on conflict (business_id, user_id) do nothing;
  end if;

  update public.invitations i
  set status = 'accepted', accepted_by = v_user, accepted_at = now()
  where i.id = v_inv.id;

  return query select v_inv.organization_id, v_inv.business_id, v_inv.role;
end
$$;

-- ---------------------------------------------------------------------------
-- Member directories (names and emails come from auth.users)
-- ---------------------------------------------------------------------------

create or replace function public.engage_org_member_directory(p_org uuid)
returns table (
  member_id uuid, user_id uuid, role text, status text,
  email text, display_name text, created_at timestamptz
)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select m.id, m.user_id, m.role, m.status, u.email,
         nullif(u.profile ->> 'name', ''), m.created_at
  from public.org_members m
  join auth.users u on u.id = m.user_id
  where m.organization_id = p_org
    and public.engage_is_current_org(p_org)
    and public.engage_has_org_permission(p_org, 'members.read')
  order by m.created_at, m.id
$$;

create or replace function public.engage_business_member_directory(p_org uuid, p_business uuid)
returns table (
  member_id uuid, user_id uuid, role text, status text,
  email text, display_name text, created_at timestamptz
)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select bm.id, bm.user_id, bm.role, bm.status, u.email,
         nullif(u.profile ->> 'name', ''), bm.created_at
  from public.business_members bm
  join auth.users u on u.id = bm.user_id
  where bm.organization_id = p_org
    and bm.business_id = p_business
    and public.engage_is_current_org(p_org)
    and (
      public.engage_has_org_permission(p_org, 'businesses.read')
      or public.engage_business_role(p_org, p_business) is not null
    )
  order by bm.created_at, bm.id
$$;

-- ---------------------------------------------------------------------------
-- Privileges and policies
-- ---------------------------------------------------------------------------

revoke all on public.invitations from public, anon, authenticated;
grant select, insert, update on public.invitations to engage_app;

alter table public.invitations enable row level security;

create policy invitations_select on public.invitations for select to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and public.engage_can_manage_invitation(organization_id, business_id, role)
  );
create policy invitations_insert on public.invitations for insert to engage_app
  with check (
    public.engage_is_current_org(organization_id)
    and public.engage_can_manage_invitation(organization_id, business_id, role)
    and status = 'pending'
    and invited_by = public.engage_current_user_id()
  );
create policy invitations_update on public.invitations for update to engage_app
  using (
    public.engage_is_current_org(organization_id)
    and public.engage_can_manage_invitation(organization_id, business_id, role)
  )
  with check (
    public.engage_is_current_org(organization_id)
    and public.engage_can_manage_invitation(organization_id, business_id, role)
    and status in ('pending', 'revoked')
  );

revoke execute on function
  public.engage_is_org_owner(uuid), public.engage_is_api_caller(),
  public.engage_guard_org_member_change(), public.engage_guard_business_change(),
  public.engage_guard_business_member_change(),
  public.engage_can_manage_invitation(uuid, uuid, text), public.engage_accept_invitation(text),
  public.engage_org_member_directory(uuid), public.engage_business_member_directory(uuid, uuid)
from public, anon, authenticated;

grant execute on function
  public.engage_is_org_owner(uuid), public.engage_is_api_caller(),
  public.engage_can_manage_invitation(uuid, uuid, text), public.engage_accept_invitation(text),
  public.engage_org_member_directory(uuid), public.engage_business_member_directory(uuid, uuid)
to engage_app;
