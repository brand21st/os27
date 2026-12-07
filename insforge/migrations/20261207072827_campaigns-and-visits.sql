-- Engage OS M4: campaigns, checkpoints, smart QR codes and verified visits.
--
-- Additive only.
--
-- Campaigns keep every configuration as an immutable version. Publishing pins the version
-- that participants join under; later edits create new versions that go live on the next
-- publish.
--
-- A scan is never a visit. A visit is verified in one of two ways, both implemented as
-- SECURITY DEFINER functions so the checks and the write happen atomically:
--   * rotating_qr: staff at the location show a short-lived, single-use token (30-300 s);
--     the customer scans it (engage_verify_visit_with_token).
--   * merchant_confirm: the customer scans the checkpoint's QR code, which opens a pending
--     claim with a 4-digit code; staff confirm it on their screen (engage_decide_visit_claim).
-- Limits: one verified visit per participant, checkpoint and local day, and at most
-- rules.maxParticipationsPerCustomer visits per checkpoint.
--
-- Errors raised for users use errcode P0001 and the message format "CODE: text", which the
-- API turns into stable error codes.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'engage_app') then
    raise exception 'Role engage_app is missing. Run pnpm db:provision before this migration.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

insert into public.role_permissions (role, permission) values
  ('org_owner', 'qr.manage'), ('org_admin', 'qr.manage'), ('festival_admin', 'qr.manage'),
  ('org_owner', 'visits.verify'), ('org_admin', 'visits.verify'),
  ('festival_admin', 'visits.verify'), ('business_owner', 'visits.verify'),
  ('business_staff', 'visits.verify')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Campaigns and versions
-- ---------------------------------------------------------------------------

create table public.campaigns (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations (id) on delete cascade,
  name               text not null,
  type               text not null,
  lifecycle          text not null default 'draft',
  current_version    integer not null default 1,
  published_version  integer,
  starts_at          timestamptz,
  ends_at            timestamptz,
  budget_amount      numeric(14, 2),
  budget_currency    text,
  created_by         uuid references auth.users (id) on delete set null,
  published_at       timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint campaigns_name_length check (char_length(name) between 3 and 80),
  constraint campaigns_type_check check (type in (
    'treasure_hunt', 'scan_and_win', 'digital_passport', 'spin_and_win', 'loyalty', 'referral',
    'photo_challenge', 'creative_contest', 'quiz', 'feedback', 'coupon'
  )),
  constraint campaigns_lifecycle_check check (lifecycle in ('draft', 'published', 'paused', 'archived')),
  constraint campaigns_versions_positive check (current_version > 0),
  constraint campaigns_published_version_range
    check (published_version between 1 and current_version),
  constraint campaigns_published_has_version
    check (lifecycle in ('draft', 'archived') or published_version is not null),
  constraint campaigns_window check (ends_at >= starts_at),
  constraint campaigns_budget_positive check (budget_amount >= 0),
  constraint campaigns_budget_currency check (budget_currency ~ '^[A-Z]{3}$'),
  constraint campaigns_org_id_key unique (organization_id, id)
);

create index campaigns_org_updated_idx on public.campaigns (organization_id, updated_at desc);

create table public.campaign_versions (
  organization_id  uuid not null,
  campaign_id      uuid not null,
  version          integer not null,
  config           jsonb not null,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  primary key (campaign_id, version),
  constraint campaign_versions_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint campaign_versions_positive check (version > 0),
  constraint campaign_versions_config_object check (jsonb_typeof(config) = 'object')
);

create table public.campaign_locations (
  organization_id  uuid not null,
  campaign_id      uuid not null,
  location_id      uuid not null,
  created_at       timestamptz not null default now(),
  primary key (campaign_id, location_id),
  constraint campaign_locations_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint campaign_locations_location_fk foreign key (organization_id, location_id)
    references public.locations (organization_id, id) on delete cascade
);

create table public.checkpoints (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  campaign_id      uuid not null,
  location_id      uuid not null,
  name             text not null,
  points           integer not null default 0,
  status           text not null default 'active',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint checkpoints_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint checkpoints_location_fk foreign key (organization_id, location_id)
    references public.locations (organization_id, id) on delete cascade,
  constraint checkpoints_name_length check (char_length(name) between 1 and 60),
  constraint checkpoints_points_range check (points between 0 and 10000),
  constraint checkpoints_status_check check (status in ('active', 'inactive')),
  constraint checkpoints_org_id_key unique (organization_id, id)
);

create index checkpoints_campaign_idx on public.checkpoints (organization_id, campaign_id);

-- ---------------------------------------------------------------------------
-- Smart QR codes
-- ---------------------------------------------------------------------------

create table public.qr_codes (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  code             text not null,
  type             text not null,
  label            text not null,
  status           text not null default 'active',
  campaign_id      uuid,
  business_id      uuid,
  location_id      uuid,
  checkpoint_id    uuid,
  coupon_code      text,
  custom_url       text,
  color            text not null default '#000000',
  ecc              text not null default 'M',
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint qr_codes_code_key unique (code),
  constraint qr_codes_code_format check (code ~ '^[A-HJ-NP-Z2-9]{6,10}$'),
  constraint qr_codes_type_check
    check (type in ('campaign', 'business', 'location', 'checkpoint', 'coupon')),
  constraint qr_codes_label_length check (char_length(label) between 1 and 80),
  constraint qr_codes_status_check check (status in ('active', 'disabled')),
  constraint qr_codes_coupon_format check (coupon_code ~ '^[A-Z0-9-]{3,24}$'),
  constraint qr_codes_custom_url_format
    check (char_length(custom_url) <= 2000 and custom_url ~ '^https://'),
  constraint qr_codes_color_check
    check (color in ('#000000', '#1e1b4b', '#4c1d95', '#14532d', '#7f1d1d')),
  constraint qr_codes_ecc_check check (ecc in ('M', 'Q')),
  constraint qr_codes_type_refs check (
    (type = 'campaign' and campaign_id is not null)
    or (type = 'business' and business_id is not null)
    or (type = 'location' and location_id is not null)
    or (type = 'checkpoint' and checkpoint_id is not null and campaign_id is not null
        and location_id is not null and custom_url is null)
    or (type = 'coupon' and campaign_id is not null and coupon_code is not null)
  ),
  constraint qr_codes_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint qr_codes_business_fk foreign key (organization_id, business_id)
    references public.businesses (organization_id, id) on delete cascade,
  constraint qr_codes_location_fk foreign key (organization_id, location_id)
    references public.locations (organization_id, id) on delete cascade,
  constraint qr_codes_checkpoint_fk foreign key (organization_id, checkpoint_id)
    references public.checkpoints (organization_id, id) on delete cascade,
  constraint qr_codes_org_id_key unique (organization_id, id)
);

create index qr_codes_org_created_idx on public.qr_codes (organization_id, created_at desc);

-- One row per scan. No IP address or user agent is stored: visitor_hash is a daily-salted
-- SHA-256 computed by the API, enough to count unique visitors per day.
create table public.qr_scans (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null,
  qr_code_id       uuid not null,
  visitor_hash     text not null,
  scanned_at       timestamptz not null default now(),
  constraint qr_scans_code_fk foreign key (organization_id, qr_code_id)
    references public.qr_codes (organization_id, id) on delete cascade,
  constraint qr_scans_visitor_hash_format check (visitor_hash ~ '^[0-9a-f]{64}$')
);

create index qr_scans_code_time_idx on public.qr_scans (qr_code_id, scanned_at);

-- ---------------------------------------------------------------------------
-- Participation and visits
-- ---------------------------------------------------------------------------

create table public.participations (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  campaign_id      uuid not null,
  customer_id      uuid not null,
  config_version   integer not null,
  status           text not null default 'active',
  joined_at        timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint participations_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint participations_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint participations_status_check check (status in ('active', 'completed', 'withdrawn')),
  constraint participations_campaign_customer_key unique (campaign_id, customer_id),
  constraint participations_org_id_key unique (organization_id, id)
);

create table public.visit_tokens (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  checkpoint_id    uuid not null,
  token_hash       text not null,
  issued_by        uuid not null references auth.users (id) on delete cascade,
  expires_at       timestamptz not null,
  consumed_at      timestamptz,
  created_at       timestamptz not null default now(),
  constraint visit_tokens_checkpoint_fk foreign key (organization_id, checkpoint_id)
    references public.checkpoints (organization_id, id) on delete cascade,
  constraint visit_tokens_hash_format check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint visit_tokens_hash_key unique (token_hash),
  constraint visit_tokens_lifetime
    check (expires_at > created_at and expires_at <= created_at + interval '5 minutes')
);

create table public.visit_claims (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  checkpoint_id     uuid not null,
  participation_id  uuid not null,
  short_code        text not null,
  status            text not null default 'pending',
  expires_at        timestamptz not null,
  decided_by        uuid references auth.users (id) on delete set null,
  decided_at        timestamptz,
  created_at        timestamptz not null default now(),
  constraint visit_claims_checkpoint_fk foreign key (organization_id, checkpoint_id)
    references public.checkpoints (organization_id, id) on delete cascade,
  constraint visit_claims_participation_fk foreign key (organization_id, participation_id)
    references public.participations (organization_id, id) on delete cascade,
  constraint visit_claims_short_code_format check (short_code ~ '^[0-9]{4}$'),
  constraint visit_claims_status_check
    check (status in ('pending', 'confirmed', 'rejected', 'expired')),
  constraint visit_claims_org_id_key unique (organization_id, id)
);

create unique index visit_claims_one_pending_key
  on public.visit_claims (participation_id, checkpoint_id) where status = 'pending';
create index visit_claims_checkpoint_pending_idx
  on public.visit_claims (checkpoint_id, created_at) where status = 'pending';

create table public.visits (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  campaign_id       uuid not null,
  checkpoint_id     uuid not null,
  location_id       uuid not null,
  participation_id  uuid not null,
  customer_id       uuid not null,
  method            text not null,
  visit_token_id    uuid references public.visit_tokens (id) on delete set null,
  visit_claim_id    uuid references public.visit_claims (id) on delete set null,
  verified_by       uuid references auth.users (id) on delete set null,
  config_version    integer not null,
  points            integer not null,
  visit_date        date not null,
  verified_at       timestamptz not null default now(),
  constraint visits_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns (organization_id, id) on delete cascade,
  constraint visits_checkpoint_fk foreign key (organization_id, checkpoint_id)
    references public.checkpoints (organization_id, id) on delete cascade,
  constraint visits_location_fk foreign key (organization_id, location_id)
    references public.locations (organization_id, id) on delete cascade,
  constraint visits_participation_fk foreign key (organization_id, participation_id)
    references public.participations (organization_id, id) on delete cascade,
  constraint visits_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint visits_method_check check (method in ('rotating_qr', 'merchant_confirm')),
  constraint visits_method_proof check (
    (method = 'rotating_qr' and visit_token_id is not null and visit_claim_id is null)
    or (method = 'merchant_confirm' and visit_claim_id is not null and visit_token_id is null)
  ),
  constraint visits_token_key unique (visit_token_id),
  constraint visits_claim_key unique (visit_claim_id),
  constraint visits_once_per_day_key unique (participation_id, checkpoint_id, visit_date),
  constraint visits_org_id_key unique (organization_id, id)
);

create index visits_campaign_time_idx on public.visits (organization_id, campaign_id, verified_at desc);
create index visits_location_time_idx on public.visits (organization_id, location_id, verified_at desc);

create trigger campaigns_touch before update on public.campaigns
  for each row execute function public.engage_touch_updated_at();
create trigger checkpoints_touch before update on public.checkpoints
  for each row execute function public.engage_touch_updated_at();
create trigger qr_codes_touch before update on public.qr_codes
  for each row execute function public.engage_touch_updated_at();
create trigger participations_touch before update on public.participations
  for each row execute function public.engage_touch_updated_at();

-- ---------------------------------------------------------------------------
-- Access helpers
-- ---------------------------------------------------------------------------

-- Org staff with campaigns.read, or anyone who works at a business in the org (they need
-- campaign and checkpoint names on their verification screen).
create or replace function public.engage_can_see_campaigns(p_org uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select public.engage_has_org_permission(p_org, 'campaigns.read')
      or public.engage_is_business_member_of_org(p_org)
$$;

-- Staff allowed to verify visits at a location: visits.verify org-wide, or any active role at
-- the business that owns the location.
create or replace function public.engage_can_verify_at_location(p_org uuid, p_location uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select public.engage_has_org_permission(p_org, 'visits.verify')
      or exists (
        select 1
        from public.locations l
        join public.business_members bm
          on bm.organization_id = l.organization_id and bm.business_id = l.business_id
        where l.organization_id = p_org
          and l.id = p_location
          and bm.user_id = public.engage_current_user_id()
          and bm.status = 'active'
      )
$$;

create or replace function public.engage_is_own_customer(p_org uuid, p_customer uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.customers c
    where c.organization_id = p_org
      and c.id = p_customer
      and c.user_id = public.engage_current_user_id()
  )
$$;

-- ---------------------------------------------------------------------------
-- Domain events
-- ---------------------------------------------------------------------------

-- Domain event + outbox message for changes made inside definer functions (customer joins,
-- verified visits), where the API's own recordChange can't write under RLS. Private.
create or replace function public.engage_emit_event(
  p_org uuid, p_type text, p_target_type text, p_target_id uuid,
  p_customer uuid, p_campaign uuid, p_location uuid, p_metadata jsonb
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_id    uuid := gen_random_uuid();
  v_meta  jsonb := jsonb_build_object(
    'targetType', p_target_type, 'targetId', p_target_id,
    'actorUserId', public.engage_current_user_id()
  ) || coalesce(p_metadata, '{}'::jsonb);
begin
  insert into public.domain_events (
    id, organization_id, type, customer_id, campaign_id, location_id, source, metadata, idempotency_key
  ) values (
    v_id, p_org, p_type, p_customer, p_campaign, p_location, 'database', v_meta,
    p_type || ':' || p_target_id::text
  );
  insert into public.outbox (event_id, organization_id, topic, payload)
  values (v_id, p_org, p_type, jsonb_build_object(
    'id', v_id, 'type', p_type, 'organizationId', p_org, 'occurredAt', now(), 'metadata', v_meta
  ));
end
$$;

-- ---------------------------------------------------------------------------
-- QR scans (public, unauthenticated)
-- ---------------------------------------------------------------------------

-- Resolves a short code for the redirect and records the scan when the code is active.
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
begin
  if p_code is null or p_code !~ '^[A-HJ-NP-Z2-9]{6,10}$' then
    return;
  end if;
  select * into v_qr from public.qr_codes q where q.code = p_code;
  if not found then
    return;
  end if;
  if v_qr.status = 'active' and p_visitor_hash ~ '^[0-9a-f]{64}$' then
    insert into public.qr_scans (organization_id, qr_code_id, visitor_hash)
    values (v_qr.organization_id, v_qr.id, p_visitor_hash);
  end if;
  return query select v_qr.id, v_qr.organization_id, v_qr.type, v_qr.status, v_qr.code,
    v_qr.campaign_id, v_qr.business_id, v_qr.location_id, v_qr.checkpoint_id, v_qr.custom_url;
end
$$;

-- ---------------------------------------------------------------------------
-- Joining a campaign (customer)
-- ---------------------------------------------------------------------------

create or replace function public.engage_join_campaign(p_campaign uuid, p_consents text[])
returns table (participation_id uuid, organization_id uuid, customer_id uuid, config_version integer, joined boolean)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_user      uuid := public.engage_current_user_id();
  v_campaign  public.campaigns%rowtype;
  v_config    jsonb;
  v_customer  uuid;
  v_email     text;
  v_name      text;
  v_existing  uuid;
  v_new       uuid;
  v_purpose   text;
begin
  if v_user is null then
    raise exception 'No authenticated user in the request context' using errcode = '42501';
  end if;

  select * into v_campaign from public.campaigns c where c.id = p_campaign;
  if not found or v_campaign.lifecycle <> 'published' then
    raise exception 'CAMPAIGN_NOT_FOUND: This campaign is not available.' using errcode = 'P0001';
  end if;
  if v_campaign.ends_at < now() then
    raise exception 'CAMPAIGN_ENDED: This campaign has ended.' using errcode = 'P0001';
  end if;

  select cv.config into v_config from public.campaign_versions cv
  where cv.campaign_id = v_campaign.id and cv.version = v_campaign.published_version;

  if coalesce((v_config -> 'audience' ->> 'requireMarketingConsent')::boolean, false)
     and not (coalesce(p_consents, '{}') && array['marketing_email', 'marketing_sms', 'marketing_whatsapp']) then
    raise exception 'CONSENT_REQUIRED: This campaign needs your consent to receive offers.'
      using errcode = 'P0001';
  end if;

  select lower(u.email), nullif(u.profile ->> 'name', '') into v_email, v_name
  from auth.users u where u.id = v_user;

  -- One customer record per user and organization.
  insert into public.customers (organization_id, user_id, display_name, email)
  values (v_campaign.organization_id, v_user, v_name, v_email)
  on conflict do nothing;
  select c.id into v_customer from public.customers c
  where c.organization_id = v_campaign.organization_id and c.user_id = v_user
  for update;
  if (select c.status from public.customers c where c.id = v_customer) <> 'active' then
    raise exception 'CUSTOMER_BLOCKED: You can''t join campaigns from this organizer.'
      using errcode = 'P0001';
  end if;

  select p.id into v_existing from public.participations p
  where p.campaign_id = v_campaign.id and p.customer_id = v_customer;

  if v_existing is null then
    insert into public.participations (organization_id, campaign_id, customer_id, config_version)
    values (v_campaign.organization_id, v_campaign.id, v_customer, v_campaign.published_version)
    returning id into v_new;

    insert into public.consents (organization_id, customer_id, purpose, status, source, recorded_by)
    values (v_campaign.organization_id, v_customer, 'terms', 'granted', 'campaign_join', v_user);

    perform public.engage_emit_event(
      v_campaign.organization_id, 'participation.created', 'participation', v_new,
      v_customer, v_campaign.id, null,
      jsonb_build_object('configVersion', v_campaign.published_version)
    );
  end if;

  foreach v_purpose in array coalesce(p_consents, '{}') loop
    -- Consents are an append-only log: record a grant only when it isn't already current.
    if v_purpose in ('marketing_email', 'marketing_sms', 'marketing_whatsapp', 'analytics')
       and not exists (
         select 1 from public.consent_current cc
         where cc.organization_id = v_campaign.organization_id and cc.customer_id = v_customer
           and cc.purpose = v_purpose and cc.status = 'granted'
       ) then
      insert into public.consents (organization_id, customer_id, purpose, status, source, recorded_by)
      values (v_campaign.organization_id, v_customer, v_purpose, 'granted', 'campaign_join', v_user);
    end if;
  end loop;

  return query
    select coalesce(v_new, v_existing), v_campaign.organization_id, v_customer,
           (select p.config_version from public.participations p where p.id = coalesce(v_new, v_existing)),
           v_new is not null;
end
$$;

-- ---------------------------------------------------------------------------
-- Verified visits
-- ---------------------------------------------------------------------------

-- Shared by both verification methods. Not callable by the API directly.
create or replace function public.engage_record_visit(
  p_participation uuid, p_checkpoint uuid, p_method text,
  p_token uuid, p_claim uuid, p_verified_by uuid
) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_part      public.participations%rowtype;
  v_cp        public.checkpoints%rowtype;
  v_campaign  public.campaigns%rowtype;
  v_location  public.locations%rowtype;
  v_config    jsonb;
  v_max       integer;
  v_count     integer;
  v_day       date;
  v_visit     uuid;
begin
  -- Serializes concurrent verifications for the same participant.
  select * into v_part from public.participations p where p.id = p_participation for update;
  if not found or v_part.status <> 'active' then
    raise exception 'NOT_JOINED: Join the campaign before verifying a visit.' using errcode = 'P0001';
  end if;

  select * into v_cp from public.checkpoints c where c.id = p_checkpoint;
  if not found or v_cp.campaign_id <> v_part.campaign_id then
    raise exception 'CHECKPOINT_NOT_FOUND: This checkpoint is not part of the campaign.'
      using errcode = 'P0001';
  end if;
  if v_cp.status <> 'active' then
    raise exception 'CHECKPOINT_INACTIVE: This checkpoint is closed.' using errcode = 'P0001';
  end if;

  select * into v_campaign from public.campaigns c where c.id = v_cp.campaign_id;
  if v_campaign.lifecycle <> 'published'
     or now() < v_campaign.starts_at or now() > v_campaign.ends_at then
    raise exception 'CAMPAIGN_NOT_LIVE: This campaign is not running right now.' using errcode = 'P0001';
  end if;

  select * into v_location from public.locations l
  where l.organization_id = v_cp.organization_id and l.id = v_cp.location_id;
  if v_location.status <> 'active' or not exists (
    select 1 from public.businesses b
    where b.organization_id = v_location.organization_id
      and b.id = v_location.business_id and b.status = 'active'
  ) then
    raise exception 'CHECKPOINT_INACTIVE: This location is not taking part right now.'
      using errcode = 'P0001';
  end if;

  select cv.config into v_config from public.campaign_versions cv
  where cv.campaign_id = v_campaign.id and cv.version = v_campaign.published_version;
  v_max := coalesce((v_config -> 'rules' ->> 'maxParticipationsPerCustomer')::integer, 1);

  v_day := (now() at time zone v_location.timezone)::date;
  if exists (
    select 1 from public.visits v
    where v.participation_id = v_part.id and v.checkpoint_id = v_cp.id and v.visit_date = v_day
  ) then
    raise exception 'ALREADY_VERIFIED_TODAY: This visit is already verified today. Come back tomorrow.'
      using errcode = 'P0001';
  end if;

  select count(*) into v_count from public.visits v
  where v.participation_id = v_part.id and v.checkpoint_id = v_cp.id;
  if v_count >= v_max then
    raise exception 'VISIT_LIMIT: You have already collected every visit allowed at this checkpoint.'
      using errcode = 'P0001';
  end if;

  begin
    insert into public.visits (
      organization_id, campaign_id, checkpoint_id, location_id, participation_id, customer_id,
      method, visit_token_id, visit_claim_id, verified_by, config_version, points, visit_date
    ) values (
      v_part.organization_id, v_campaign.id, v_cp.id, v_cp.location_id, v_part.id, v_part.customer_id,
      p_method, p_token, p_claim, p_verified_by, v_campaign.published_version, v_cp.points, v_day
    ) returning id into v_visit;
  exception when unique_violation then
    raise exception 'ALREADY_VERIFIED_TODAY: This visit is already verified today. Come back tomorrow.'
      using errcode = 'P0001';
  end;

  perform public.engage_emit_event(
    v_part.organization_id, 'visit.verified', 'visit', v_visit,
    v_part.customer_id, v_campaign.id, v_cp.location_id,
    jsonb_build_object(
      'checkpointId', v_cp.id, 'method', p_method, 'points', v_cp.points,
      'verifiedBy', p_verified_by, 'visitDate', v_day
    )
  );
  return v_visit;
end
$$;

-- Staff: issue a single-use token for the rotating code on the verification screen.
create or replace function public.engage_issue_visit_token(
  p_checkpoint uuid, p_token_hash text, p_ttl_seconds integer
) returns timestamptz
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_user     uuid := public.engage_current_user_id();
  v_cp       public.checkpoints%rowtype;
  v_method   text;
  v_expires  timestamptz;
begin
  select * into v_cp from public.checkpoints c
  where c.id = p_checkpoint and public.engage_is_current_org(c.organization_id);
  if not found or v_user is null
     or not public.engage_can_verify_at_location(v_cp.organization_id, v_cp.location_id) then
    raise exception 'CHECKPOINT_NOT_FOUND: Checkpoint not found.' using errcode = 'P0001';
  end if;
  if v_cp.status <> 'active' then
    raise exception 'CHECKPOINT_INACTIVE: This checkpoint is closed.' using errcode = 'P0001';
  end if;
  select cv.config -> 'rules' ->> 'verification' into v_method
  from public.campaigns c
  join public.campaign_versions cv on cv.campaign_id = c.id and cv.version = c.published_version
  where c.id = v_cp.campaign_id and c.lifecycle = 'published'
    and now() between c.starts_at and c.ends_at;
  if v_method is null then
    raise exception 'CAMPAIGN_NOT_LIVE: This campaign is not running right now.' using errcode = 'P0001';
  end if;
  if v_method <> 'rotating_qr' then
    raise exception 'WRONG_VERIFICATION_METHOD: This campaign verifies visits by staff confirmation.'
      using errcode = 'P0001';
  end if;
  v_expires := now() + make_interval(secs => least(greatest(coalesce(p_ttl_seconds, 90), 30), 300));
  insert into public.visit_tokens (organization_id, checkpoint_id, token_hash, issued_by, expires_at)
  values (v_cp.organization_id, v_cp.id, p_token_hash, v_user, v_expires);
  return v_expires;
end
$$;

-- Customer: scan the staff screen's token.
create or replace function public.engage_verify_visit_with_token(p_token text)
returns table (visit_id uuid, organization_id uuid, campaign_id uuid, checkpoint_id uuid, points integer)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_user   uuid := public.engage_current_user_id();
  v_token  public.visit_tokens%rowtype;
  v_cp     public.checkpoints%rowtype;
  v_part   uuid;
  v_visit  uuid;
begin
  if v_user is null then
    raise exception 'No authenticated user in the request context' using errcode = '42501';
  end if;
  if p_token is null or char_length(p_token) not between 32 and 128 then
    raise exception 'TOKEN_INVALID: This code has expired. Ask staff to show a new one.'
      using errcode = 'P0001';
  end if;

  -- Locks the token: of two simultaneous scans, the second sees it consumed.
  select * into v_token from public.visit_tokens t
  where t.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  for update;
  if not found or v_token.consumed_at is not null or v_token.expires_at <= now() then
    raise exception 'TOKEN_INVALID: This code has expired. Ask staff to show a new one.'
      using errcode = 'P0001';
  end if;

  select * into v_cp from public.checkpoints c where c.id = v_token.checkpoint_id;
  select p.id into v_part
  from public.participations p
  join public.customers cu on cu.organization_id = p.organization_id and cu.id = p.customer_id
  where p.campaign_id = v_cp.campaign_id and cu.user_id = v_user and cu.status = 'active';
  if v_part is null then
    raise exception 'NOT_JOINED: Join the campaign before verifying a visit.' using errcode = 'P0001';
  end if;

  v_visit := public.engage_record_visit(v_part, v_cp.id, 'rotating_qr', v_token.id, null, v_token.issued_by);
  update public.visit_tokens t set consumed_at = now() where t.id = v_token.id;

  return query select v_visit, v_cp.organization_id, v_cp.campaign_id, v_cp.id, v_cp.points;
end
$$;

-- Customer: open a claim by scanning the checkpoint's QR code (merchant_confirm campaigns).
create or replace function public.engage_create_visit_claim(p_qr_code text)
returns table (
  claim_id uuid, organization_id uuid, campaign_id uuid, checkpoint_id uuid,
  short_code text, expires_at timestamptz, created boolean
)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_user     uuid := public.engage_current_user_id();
  v_cp       public.checkpoints%rowtype;
  v_method   text;
  v_part     uuid;
  v_claim    public.visit_claims%rowtype;
begin
  if v_user is null then
    raise exception 'No authenticated user in the request context' using errcode = '42501';
  end if;

  select c.* into v_cp
  from public.qr_codes q
  join public.checkpoints c on c.organization_id = q.organization_id and c.id = q.checkpoint_id
  where q.code = p_qr_code and q.type = 'checkpoint' and q.status = 'active';
  if not found then
    raise exception 'CHECKPOINT_NOT_FOUND: This code isn''t a checkpoint.' using errcode = 'P0001';
  end if;
  if v_cp.status <> 'active' then
    raise exception 'CHECKPOINT_INACTIVE: This checkpoint is closed.' using errcode = 'P0001';
  end if;

  select cv.config -> 'rules' ->> 'verification' into v_method
  from public.campaigns c
  join public.campaign_versions cv on cv.campaign_id = c.id and cv.version = c.published_version
  where c.id = v_cp.campaign_id and c.lifecycle = 'published'
    and now() between c.starts_at and c.ends_at;
  if v_method is null then
    raise exception 'CAMPAIGN_NOT_LIVE: This campaign is not running right now.' using errcode = 'P0001';
  end if;
  if v_method <> 'merchant_confirm' then
    raise exception 'WRONG_VERIFICATION_METHOD: Scan the code on the staff screen instead.'
      using errcode = 'P0001';
  end if;

  select p.id into v_part
  from public.participations p
  join public.customers cu on cu.organization_id = p.organization_id and cu.id = p.customer_id
  where p.campaign_id = v_cp.campaign_id and cu.user_id = v_user
    and cu.status = 'active' and p.status = 'active'
  for update of p;
  if v_part is null then
    raise exception 'NOT_JOINED: Join the campaign before verifying a visit.' using errcode = 'P0001';
  end if;

  update public.visit_claims vc set status = 'expired'
  where vc.participation_id = v_part and vc.checkpoint_id = v_cp.id
    and vc.status = 'pending' and vc.expires_at <= now();

  -- Scanning again while a claim is pending shows the same claim.
  select * into v_claim from public.visit_claims vc
  where vc.participation_id = v_part and vc.checkpoint_id = v_cp.id and vc.status = 'pending';
  if found then
    return query select v_claim.id, v_cp.organization_id, v_cp.campaign_id, v_cp.id,
      v_claim.short_code, v_claim.expires_at, false;
    return;
  end if;

  insert into public.visit_claims (organization_id, checkpoint_id, participation_id, short_code, expires_at)
  values (v_cp.organization_id, v_cp.id, v_part, lpad((floor(random() * 10000))::int::text, 4, '0'),
          now() + interval '10 minutes')
  returning * into v_claim;
  return query select v_claim.id, v_cp.organization_id, v_cp.campaign_id, v_cp.id,
    v_claim.short_code, v_claim.expires_at, true;
end
$$;

-- Customer: the status of their own claim.
create or replace function public.engage_get_visit_claim(p_claim uuid)
returns table (claim_id uuid, status text, short_code text, expires_at timestamptz, visit_id uuid)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select vc.id,
         case when vc.status = 'pending' and vc.expires_at <= now() then 'expired' else vc.status end,
         vc.short_code, vc.expires_at, v.id
  from public.visit_claims vc
  join public.participations p on p.organization_id = vc.organization_id and p.id = vc.participation_id
  join public.customers cu on cu.organization_id = p.organization_id and cu.id = p.customer_id
  left join public.visits v on v.visit_claim_id = vc.id
  where vc.id = p_claim and cu.user_id = public.engage_current_user_id()
$$;

-- Staff: pending claims at a checkpoint, with a masked customer label ("Priya S.").
create or replace function public.engage_pending_visit_claims(p_checkpoint uuid)
returns table (claim_id uuid, short_code text, customer_label text, created_at timestamptz, expires_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select vc.id, vc.short_code,
         coalesce(
           nullif(trim(split_part(cu.display_name, ' ', 1) || ' ' ||
             coalesce(left(nullif(split_part(cu.display_name, ' ', 2), ''), 1) || '.', '')), ''),
           'Guest'
         ),
         vc.created_at, vc.expires_at
  from public.visit_claims vc
  join public.checkpoints c on c.organization_id = vc.organization_id and c.id = vc.checkpoint_id
  join public.participations p on p.organization_id = vc.organization_id and p.id = vc.participation_id
  join public.customers cu on cu.organization_id = p.organization_id and cu.id = p.customer_id
  where vc.checkpoint_id = p_checkpoint
    and vc.status = 'pending' and vc.expires_at > now()
    and public.engage_is_current_org(vc.organization_id)
    and public.engage_can_verify_at_location(c.organization_id, c.location_id)
  order by vc.created_at
$$;

-- Staff: confirm or reject a claim.
create or replace function public.engage_decide_visit_claim(p_claim uuid, p_confirm boolean)
returns table (claim_id uuid, status text, visit_id uuid, campaign_id uuid, checkpoint_id uuid, points integer)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict use_column
declare
  v_user   uuid := public.engage_current_user_id();
  v_claim  public.visit_claims%rowtype;
  v_cp     public.checkpoints%rowtype;
  v_visit  uuid;
  v_status text;
begin
  select * into v_claim from public.visit_claims vc
  where vc.id = p_claim and public.engage_is_current_org(vc.organization_id)
  for update;
  if found then
    select * into v_cp from public.checkpoints c where c.id = v_claim.checkpoint_id;
  end if;
  if not found or v_user is null
     or not public.engage_can_verify_at_location(v_cp.organization_id, v_cp.location_id) then
    raise exception 'CLAIM_NOT_FOUND: Visit request not found.' using errcode = 'P0001';
  end if;
  if v_claim.status <> 'pending' or v_claim.expires_at <= now() then
    raise exception 'CLAIM_NOT_PENDING: This visit request was already handled or has expired.'
      using errcode = 'P0001';
  end if;

  if p_confirm then
    v_visit := public.engage_record_visit(
      v_claim.participation_id, v_claim.checkpoint_id, 'merchant_confirm', null, v_claim.id, v_user
    );
    v_status := 'confirmed';
  else
    v_status := 'rejected';
  end if;
  update public.visit_claims vc
  set status = v_status, decided_by = v_user, decided_at = now()
  where vc.id = v_claim.id;

  insert into public.audit_logs (organization_id, actor_user_id, action, target_type, target_id, metadata)
  values (v_claim.organization_id, v_user, 'visit_claim.' || v_status, 'visit_claim', v_claim.id,
          jsonb_build_object('checkpointId', v_cp.id, 'visitId', v_visit));

  return query select v_claim.id, v_status, v_visit, v_cp.campaign_id, v_cp.id, v_cp.points;
end
$$;

-- ---------------------------------------------------------------------------
-- Read models
-- ---------------------------------------------------------------------------

-- Aggregate counts for campaign lists. Anyone who can see the campaigns may see totals (sponsors
-- included); row-level participation data stays behind the table policies.
create or replace function public.engage_campaign_counts(p_campaigns uuid[])
returns table (campaign_id uuid, participants integer, engagements integer, verified_visits integer)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select c.id,
    (select count(*)::int from public.participations p where p.campaign_id = c.id),
    (select count(*)::int from public.qr_scans s
       join public.qr_codes q on q.organization_id = s.organization_id and q.id = s.qr_code_id
      where q.campaign_id = c.id),
    (select count(*)::int from public.visits v where v.campaign_id = c.id)
  from public.campaigns c
  where c.id = any (p_campaigns)
    and public.engage_is_current_org(c.organization_id)
    and public.engage_can_see_campaigns(c.organization_id)
$$;

-- The customer-facing view of a published or paused campaign, plus the caller's progress when
-- signed in. Returns null for drafts, archived and unknown campaigns.
create or replace function public.engage_public_campaign(p_campaign uuid)
returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'id', c.id,
    'name', c.name,
    'type', c.type,
    'status', case
      when c.lifecycle = 'paused' then 'paused'
      when now() < c.starts_at then 'scheduled'
      when now() > c.ends_at then 'completed'
      else 'active' end,
    'startsAt', c.starts_at,
    'endsAt', c.ends_at,
    'headline', cv.config -> 'branding' ->> 'headline',
    'accentColor', cv.config -> 'branding' ->> 'accentColor',
    'verification', cv.config -> 'rules' ->> 'verification',
    'requireMarketingConsent',
      coalesce((cv.config -> 'audience' ->> 'requireMarketingConsent')::boolean, false),
    'maxVisitsPerCheckpoint',
      coalesce((cv.config -> 'rules' ->> 'maxParticipationsPerCustomer')::integer, 1),
    'checkpoints', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', cp.id, 'name', cp.name, 'points', cp.points,
        'location', jsonb_build_object('id', l.id, 'name', l.name, 'address', l.address),
        'business', jsonb_build_object('id', b.id, 'name', b.name)
      ) order by b.name, l.name, cp.name)
      from public.checkpoints cp
      join public.locations l on l.organization_id = cp.organization_id and l.id = cp.location_id
      join public.businesses b on b.organization_id = l.organization_id and b.id = l.business_id
      where cp.campaign_id = c.id and cp.status = 'active'
        and l.status = 'active' and b.status = 'active'
    ), '[]'::jsonb),
    'me', case when public.engage_current_user_id() is null then null else (
      select jsonb_build_object(
        'joined', p.id is not null,
        'visits', coalesce((
          select jsonb_agg(jsonb_build_object(
            'checkpointId', v.checkpoint_id, 'verifiedAt', v.verified_at, 'points', v.points
          ) order by v.verified_at)
          from public.visits v where v.participation_id = p.id
        ), '[]'::jsonb)
      )
      from (select 1) as one
      left join public.customers cu
        on cu.organization_id = c.organization_id and cu.user_id = public.engage_current_user_id()
      left join public.participations p on p.campaign_id = c.id and p.customer_id = cu.id
    ) end
  )
  from public.campaigns c
  join public.campaign_versions cv on cv.campaign_id = c.id and cv.version = c.published_version
  where c.id = p_campaign and c.lifecycle in ('published', 'paused')
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on
  public.campaigns, public.campaign_versions, public.campaign_locations, public.checkpoints,
  public.qr_codes, public.qr_scans, public.participations, public.visit_tokens,
  public.visit_claims, public.visits
from public, anon, authenticated;
revoke all on sequence public.qr_scans_id_seq from public, anon, authenticated;

grant select, insert, update on public.campaigns          to engage_app;
grant select, insert         on public.campaign_versions  to engage_app;
grant select, insert, delete on public.campaign_locations to engage_app;
grant select, insert, update on public.checkpoints        to engage_app;
grant select, insert, update on public.qr_codes           to engage_app;
grant select                 on public.qr_scans           to engage_app;
grant select                 on public.participations     to engage_app;
grant select                 on public.visits             to engage_app;
-- visit_tokens and visit_claims: only through the functions above.

alter table public.campaigns          enable row level security;
alter table public.campaign_versions  enable row level security;
alter table public.campaign_locations enable row level security;
alter table public.checkpoints        enable row level security;
alter table public.qr_codes           enable row level security;
alter table public.qr_scans           enable row level security;
alter table public.participations     enable row level security;
alter table public.visit_tokens       enable row level security;
alter table public.visit_claims       enable row level security;
alter table public.visits             enable row level security;

create policy campaigns_select on public.campaigns for select to engage_app
  using (public.engage_is_current_org(organization_id) and public.engage_can_see_campaigns(organization_id));
create policy campaigns_insert on public.campaigns for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));
create policy campaigns_update on public.campaigns for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));

create policy campaign_versions_select on public.campaign_versions for select to engage_app
  using (public.engage_is_current_org(organization_id) and public.engage_can_see_campaigns(organization_id));
create policy campaign_versions_insert on public.campaign_versions for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and created_by = public.engage_current_user_id());

create policy campaign_locations_select on public.campaign_locations for select to engage_app
  using (public.engage_is_current_org(organization_id) and public.engage_can_see_campaigns(organization_id));
create policy campaign_locations_write on public.campaign_locations for all to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));

create policy checkpoints_select on public.checkpoints for select to engage_app
  using (public.engage_is_current_org(organization_id) and public.engage_can_see_campaigns(organization_id));
create policy checkpoints_insert on public.checkpoints for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'campaigns.manage')
      or public.engage_has_org_permission(organization_id, 'qr.manage')));
create policy checkpoints_update on public.checkpoints for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'));

create policy qr_codes_select on public.qr_codes for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_is_org_member(organization_id) or public.engage_is_business_member_of_org(organization_id)));
create policy qr_codes_insert on public.qr_codes for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'qr.manage'));
create policy qr_codes_update on public.qr_codes for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'qr.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'qr.manage'));

create policy qr_scans_select on public.qr_scans for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'analytics.read')
      or public.engage_has_org_permission(organization_id, 'qr.manage')));

-- Row-level participation and visit data is for campaign managers, analysts, staff at the
-- location and the customer. Roles with campaigns.read only (sponsors) get aggregates via the API.
create policy participations_select on public.participations for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'campaigns.manage')
      or public.engage_has_org_permission(organization_id, 'analytics.read')
      or public.engage_is_own_customer(organization_id, customer_id)));

create policy visits_select on public.visits for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and (public.engage_has_org_permission(organization_id, 'campaigns.manage')
      or public.engage_has_org_permission(organization_id, 'analytics.read')
      or public.engage_can_verify_at_location(organization_id, location_id)
      or public.engage_is_own_customer(organization_id, customer_id)));

revoke execute on function
  public.engage_can_see_campaigns(uuid), public.engage_can_verify_at_location(uuid, uuid),
  public.engage_is_own_customer(uuid, uuid), public.engage_resolve_qr(text, text),
  public.engage_join_campaign(uuid, text[]),
  public.engage_record_visit(uuid, uuid, text, uuid, uuid, uuid),
  public.engage_issue_visit_token(uuid, text, integer),
  public.engage_verify_visit_with_token(text), public.engage_create_visit_claim(text),
  public.engage_get_visit_claim(uuid), public.engage_pending_visit_claims(uuid),
  public.engage_decide_visit_claim(uuid, boolean),
  public.engage_emit_event(uuid, text, text, uuid, uuid, uuid, uuid, jsonb),
  public.engage_campaign_counts(uuid[]), public.engage_public_campaign(uuid)
from public, anon, authenticated;

-- engage_record_visit and engage_emit_event stay private: only the functions above call them.
grant execute on function
  public.engage_can_see_campaigns(uuid), public.engage_can_verify_at_location(uuid, uuid),
  public.engage_is_own_customer(uuid, uuid), public.engage_resolve_qr(text, text),
  public.engage_join_campaign(uuid, text[]),
  public.engage_issue_visit_token(uuid, text, integer),
  public.engage_verify_visit_with_token(text), public.engage_create_visit_claim(text),
  public.engage_get_visit_claim(uuid), public.engage_pending_visit_claims(uuid),
  public.engage_decide_visit_claim(uuid, boolean),
  public.engage_campaign_counts(uuid[]), public.engage_public_campaign(uuid)
to engage_app;
