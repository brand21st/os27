-- Sponsors: the organisation's sponsor records, the packages it sells, where each sponsor's
-- brand appears and what it gave to which campaign.
--
-- New permissions sponsors.read and sponsors.manage go to owners, admins and festival
-- admins. Contract values and contacts are commercial data, so business staff and the
-- Sponsor role don't get them; the Sponsor role keeps the aggregate
-- GET /analytics/sponsor-report.
--
-- A package's slots cap how many *active* sponsors it has. A trigger locks the package row
-- while it counts, so two people can't both take the last slot, and a package can't be cut
-- below the sponsors already on it. Only prospects can be deleted (row-level security);
-- a package in use can't be deleted (foreign key).
--
-- Adds tables, functions and permissions. Nothing is dropped and no data is rewritten.

insert into public.role_permissions (role, permission) values
  ('org_owner', 'sponsors.read'), ('org_owner', 'sponsors.manage'),
  ('org_admin', 'sponsors.read'), ('org_admin', 'sponsors.manage'),
  ('festival_admin', 'sponsors.read'), ('festival_admin', 'sponsors.manage')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.sponsor_packages (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  name             text not null,
  -- Whole rupees.
  price            integer not null,
  benefits         text[] not null default '{}',
  placements       text[] not null,
  -- null = no limit on active sponsors.
  slots            integer,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint sponsor_packages_org_id_key unique (organization_id, id),
  constraint sponsor_packages_name_length check (char_length(name) between 2 and 40),
  constraint sponsor_packages_price_range check (price between 0 and 100000000),
  constraint sponsor_packages_benefits_size check (
    cardinality(benefits) <= 20 and char_length(array_to_string(benefits, '')) <= 600
  ),
  constraint sponsor_packages_placements_check check (
    cardinality(placements) between 1 and 7
    and placements <@ array['app_logo', 'reward_card', 'push_message', 'hunt_checkpoint',
                            'qr_poster', 'big_screen', 'venue_banner']
  ),
  constraint sponsor_packages_slots_range check (slots is null or slots between 1 and 100)
);

create unique index sponsor_packages_name_key
  on public.sponsor_packages (organization_id, lower(name));

create trigger sponsor_packages_touch before update on public.sponsor_packages
  for each row execute function public.engage_touch_updated_at();

create table public.sponsors (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  name             text not null,
  website          text not null default '',
  contact_name     text not null default '',
  contact_email    text not null default '',
  contact_phone    text not null default '',
  status           text not null default 'prospect',
  package_id       uuid,
  -- Whole rupees; null until agreed.
  contract_value   integer,
  starts_at        date,
  ends_at          date,
  notes            text not null default '',
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint sponsors_org_id_key unique (organization_id, id),
  constraint sponsors_package_fk foreign key (organization_id, package_id)
    references public.sponsor_packages (organization_id, id) on delete restrict,
  constraint sponsors_name_length check (char_length(name) between 2 and 80),
  constraint sponsors_website_format check (
    website = '' or (char_length(website) <= 200 and website ~ '^https://[^\s]+\.[^\s]+$')
  ),
  constraint sponsors_contact_name_length check (char_length(contact_name) <= 80),
  constraint sponsors_contact_email_format check (
    contact_email = ''
    or (char_length(contact_email) <= 120 and contact_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')
  ),
  constraint sponsors_contact_phone_format check (
    contact_phone = '' or contact_phone ~ '^\+?[0-9 -]{7,20}$'
  ),
  constraint sponsors_status_check check (status in ('prospect', 'active', 'ended')),
  constraint sponsors_contract_value_range check (
    contract_value is null or contract_value between 0 and 100000000
  ),
  constraint sponsors_dates_check check (
    starts_at is null or ends_at is null or ends_at >= starts_at
  ),
  constraint sponsors_active_needs check (
    status <> 'active' or (starts_at is not null and contact_name <> '')
  ),
  constraint sponsors_notes_length check (char_length(notes) <= 500)
);

create unique index sponsors_name_key on public.sponsors (organization_id, lower(name));
create index sponsors_package_idx on public.sponsors (organization_id, package_id)
  where package_id is not null;

create trigger sponsors_touch before update on public.sponsors
  for each row execute function public.engage_touch_updated_at();

create table public.sponsor_placements (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  sponsor_id       uuid not null,
  kind             text not null,
  label            text not null,
  position         integer not null default 0,
  constraint sponsor_placements_sponsor_fk foreign key (organization_id, sponsor_id)
    references public.sponsors (organization_id, id) on delete cascade,
  constraint sponsor_placements_kind_check check (
    kind in ('app_logo', 'reward_card', 'push_message', 'hunt_checkpoint', 'qr_poster',
             'big_screen', 'venue_banner')
  ),
  constraint sponsor_placements_label_length check (char_length(label) between 2 and 80)
);

create index sponsor_placements_sponsor_idx on public.sponsor_placements (sponsor_id, position);

create table public.sponsor_contributions (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  sponsor_id       uuid not null,
  campaign_id      uuid not null,
  kind             text not null,
  -- Whole rupees; for in-kind support, the agreed value.
  amount           integer not null,
  note             text not null default '',
  position         integer not null default 0,
  constraint sponsor_contributions_sponsor_fk foreign key (organization_id, sponsor_id)
    references public.sponsors (organization_id, id) on delete cascade,
  constraint sponsor_contributions_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint sponsor_contributions_kind_check check (kind in ('cash', 'in_kind')),
  constraint sponsor_contributions_amount_range check (amount between 1 and 100000000),
  constraint sponsor_contributions_note_length check (char_length(note) <= 120)
);

create index sponsor_contributions_sponsor_idx
  on public.sponsor_contributions (sponsor_id, position);
create index sponsor_contributions_campaign_idx
  on public.sponsor_contributions (organization_id, campaign_id);

-- ---------------------------------------------------------------------------
-- Package slots
-- ---------------------------------------------------------------------------

-- A sponsor becoming active on a package (new, reactivated or moved) takes a slot.
create or replace function public.engage_sponsor_take_slot() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_pkg  public.sponsor_packages%rowtype;
  v_used integer;
begin
  if new.status <> 'active' or new.package_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'active' and old.package_id is not distinct from new.package_id then
    return new;
  end if;
  select * into v_pkg from public.sponsor_packages p
  where p.organization_id = new.organization_id and p.id = new.package_id
  for update;
  if not found or v_pkg.slots is null then
    return new;
  end if;
  select count(*) into v_used from public.sponsors s
  where s.organization_id = new.organization_id and s.package_id = new.package_id
    and s.status = 'active' and s.id <> new.id;
  if v_used >= v_pkg.slots then
    raise exception 'PACKAGE_FULL: All % % slots are taken.', v_pkg.slots, v_pkg.name
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

create trigger sponsors_take_slot before insert or update of status, package_id
  on public.sponsors for each row execute function public.engage_sponsor_take_slot();

-- A package can't have fewer slots than the active sponsors already on it.
create or replace function public.engage_sponsor_package_slots() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_used integer;
begin
  if new.slots is null or new.slots >= coalesce(old.slots, 2147483647) then
    return new;
  end if;
  select count(*) into v_used from public.sponsors s
  where s.organization_id = new.organization_id and s.package_id = new.id
    and s.status = 'active';
  if new.slots < v_used then
    raise exception 'PACKAGE_SLOTS_IN_USE: % active sponsors are on this package, so it needs at least % slots.',
      v_used, v_used using errcode = 'P0001';
  end if;
  return new;
end
$$;

create trigger sponsor_packages_slots before update of slots on public.sponsor_packages
  for each row execute function public.engage_sponsor_package_slots();

revoke execute on function
  public.engage_sponsor_take_slot(),
  public.engage_sponsor_package_slots()
from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Grants and row-level security
-- ---------------------------------------------------------------------------

revoke all on public.sponsor_packages, public.sponsors, public.sponsor_placements,
  public.sponsor_contributions from public, anon, authenticated;

grant select, insert, update, delete on public.sponsor_packages to engage_app;
grant select, insert, update, delete on public.sponsors to engage_app;
grant select, insert, delete on public.sponsor_placements to engage_app;
grant select, insert, delete on public.sponsor_contributions to engage_app;

alter table public.sponsor_packages enable row level security;
alter table public.sponsors enable row level security;
alter table public.sponsor_placements enable row level security;
alter table public.sponsor_contributions enable row level security;

create policy sponsor_packages_select on public.sponsor_packages for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.read'));
create policy sponsor_packages_insert on public.sponsor_packages for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.manage'));
create policy sponsor_packages_update on public.sponsor_packages for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.manage'));
create policy sponsor_packages_delete on public.sponsor_packages for delete to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.manage'));

create policy sponsors_select on public.sponsors for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.read'));
create policy sponsors_insert on public.sponsors for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.manage'));
create policy sponsors_update on public.sponsors for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.manage'));
-- Only prospects can be deleted; others are marked ended to keep the record.
create policy sponsors_delete on public.sponsors for delete to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.manage')
    and status = 'prospect');

create policy sponsor_placements_select on public.sponsor_placements for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.read'));
create policy sponsor_placements_insert on public.sponsor_placements for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.manage'));
create policy sponsor_placements_delete on public.sponsor_placements for delete to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.manage'));

create policy sponsor_contributions_select on public.sponsor_contributions for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.read'));
create policy sponsor_contributions_insert on public.sponsor_contributions for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.manage'));
create policy sponsor_contributions_delete on public.sponsor_contributions for delete to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'sponsors.manage'));
