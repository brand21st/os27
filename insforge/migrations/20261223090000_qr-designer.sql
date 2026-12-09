-- Smart QR codes: custom short links, visual designs and old-link aliases.
--
-- * A code can now be a custom short link (e.g. DIWALI24): 3–32 letters, digits or hyphens,
--   stored upper case. Random codes still use the unambiguous 6–10 character alphabet.
-- * When a code's short link changes, the old link is kept in qr_code_aliases, so copies that
--   were already printed keep opening the same code. Codes win over aliases on lookup.
-- * design holds the visual studio settings (no image); design_image holds the downscaled
--   picture as a data URL, read only on the detail endpoint.
-- * ecc may be 'H' (visual designs need the highest error correction).
--
-- Additive: the running API keeps working before and after this migration.

alter table public.qr_codes drop constraint qr_codes_code_format;
alter table public.qr_codes add constraint qr_codes_code_format
  check (code ~ '^[A-Z0-9][A-Z0-9-]{2,31}$');

alter table public.qr_codes drop constraint qr_codes_ecc_check;
alter table public.qr_codes add constraint qr_codes_ecc_check check (ecc in ('M', 'Q', 'H'));

alter table public.qr_codes add column design jsonb;
alter table public.qr_codes add column design_image text;
alter table public.qr_codes add constraint qr_codes_design_shape
  check (design is null or (jsonb_typeof(design) = 'object' and pg_column_size(design) <= 8192));
alter table public.qr_codes add constraint qr_codes_design_image_format
  check (design_image is null or (
    design_image ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$'
    and char_length(design_image) <= 700000));

create table public.qr_code_aliases (
  code             text primary key,
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  qr_code_id       uuid not null,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  constraint qr_code_aliases_code_format check (code ~ '^[A-Z0-9][A-Z0-9-]{2,31}$'),
  constraint qr_code_aliases_qr_fk foreign key (organization_id, qr_code_id)
    references public.qr_codes (organization_id, id) on delete cascade
);
create index qr_code_aliases_qr_idx on public.qr_code_aliases (organization_id, qr_code_id);

grant select, insert, delete on public.qr_code_aliases to engage_app;
alter table public.qr_code_aliases enable row level security;

create policy qr_code_aliases_select on public.qr_code_aliases for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_is_org_member(organization_id) or public.engage_is_business_member_of_org(organization_id)));
create policy qr_code_aliases_insert on public.qr_code_aliases for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'qr.manage'));
create policy qr_code_aliases_delete on public.qr_code_aliases for delete to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'qr.manage'));

-- Is a short link free anywhere (any organisation)? Codes are global, RLS would hide others'.
create or replace function public.engage_qr_code_taken(p_code text, p_except uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select exists (select 1 from public.qr_codes q where q.code = upper(p_code)
                   and q.id is distinct from p_except)
      or exists (select 1 from public.qr_code_aliases a where a.code = upper(p_code)
                   and a.qr_code_id is distinct from p_except);
$$;
grant execute on function public.engage_qr_code_taken(text, uuid) to engage_app;

create or replace function public.engage_resolve_qr(p_code text, p_visitor_hash text)
returns table (
  qr_code_id uuid, organization_id uuid, type text, status text, code text,
  campaign_id uuid, business_id uuid, location_id uuid, checkpoint_id uuid, custom_url text
)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_qr public.qr_codes%rowtype;
  v_code text := upper(p_code);
begin
  if v_code is null or v_code !~ '^[A-Z0-9][A-Z0-9-]{2,31}$' then
    return;
  end if;
  select * into v_qr from public.qr_codes q where q.code = v_code;
  if not found then
    select q.* into v_qr from public.qr_code_aliases a
      join public.qr_codes q on q.organization_id = a.organization_id and q.id = a.qr_code_id
      where a.code = v_code;
    if not found then
      return;
    end if;
  end if;
  if v_qr.status = 'active' and p_visitor_hash ~ '^[0-9a-f]{64}$' then
    insert into public.qr_scans (organization_id, qr_code_id, visitor_hash)
    values (v_qr.organization_id, v_qr.id, p_visitor_hash);
  end if;
  return query select v_qr.id, v_qr.organization_id, v_qr.type, v_qr.status, v_qr.code,
    v_qr.campaign_id, v_qr.business_id, v_qr.location_id, v_qr.checkpoint_id, v_qr.custom_url;
end
$$;
