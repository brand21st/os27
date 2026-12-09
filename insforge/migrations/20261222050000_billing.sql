-- Billing: subscriptions through InsForge's managed Razorpay integration.
--
-- InsForge owns the Razorpay side: its payments.* tables mirror the Razorpay catalog and
-- subscriptions, and payments.webhook_events records every verified Razorpay webhook. Engage OS
-- keeps its own read model here and never stores card details:
--
--   billing_plans / billing_plan_prices  What each plan includes, and which Razorpay plan bills
--                                        it per environment and interval. Prices are read from
--                                        the Razorpay plan itself, never typed in here. Both are
--                                        filled in by the Engage OS operator; until a plan has a
--                                        Razorpay plan, nobody can buy it.
--   billing_details                      Legal name, invoice email, GSTIN and address.
--   billing_subscriptions                One row per Razorpay subscription an organisation
--                                        started. The API inserts it at checkout; webhooks keep
--                                        it current.
--   billing_invoices                     Razorpay invoices, from invoice.* webhooks.
--
-- New permissions: billing.read (owners and admins) and billing.manage (owners only). The same
-- rules guard InsForge's payments.razorpay_subscriptions, which InsForge checks with the
-- caller's own token before it creates, cancels, pauses or resumes a subscription.
--
-- Adds tables, functions, permissions, a trigger on payments.webhook_events and row-level
-- security on payments.razorpay_subscriptions. Nothing is dropped and no data is rewritten.

insert into public.role_permissions (role, permission) values
  ('org_owner', 'billing.read'),
  ('org_owner', 'billing.manage'),
  ('org_admin', 'billing.read')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.billing_plans (
  code         text primary key,
  name         text not null,
  summary      text not null default '',
  features     text[] not null default '{}',
  -- {"locations": 3, "team": 10, "campaigns": 3, "qrCodes": 25, "customers": 1000};
  -- a missing key or null means unlimited.
  limits       jsonb not null default '{}'::jsonb,
  sort_order   integer not null default 0,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint billing_plans_code check (code in ('starter', 'growth', 'scale')),
  constraint billing_plans_name check (char_length(name) between 1 and 60),
  constraint billing_plans_limits check (jsonb_typeof(limits) = 'object')
);

create table public.billing_plan_prices (
  plan_code         text not null references public.billing_plans (code) on delete cascade,
  environment       text not null,
  interval          text not null,
  razorpay_plan_id  text not null,
  created_at        timestamptz not null default now(),
  primary key (plan_code, environment, interval),
  constraint billing_plan_prices_razorpay_key unique (environment, razorpay_plan_id),
  constraint billing_plan_prices_environment check (environment in ('test', 'live')),
  constraint billing_plan_prices_interval check (interval in ('month', 'year'))
);

create table public.billing_details (
  organization_id  uuid primary key references public.organizations (id) on delete cascade,
  legal_name       text not null,
  email            text not null,
  tax_id           text,
  address          text not null,
  updated_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint billing_details_legal_name check (char_length(legal_name) between 2 and 200),
  constraint billing_details_email check (char_length(email) between 3 and 320),
  constraint billing_details_tax_id check (tax_id is null or tax_id ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  constraint billing_details_address check (char_length(address) between 10 and 400)
);

create table public.billing_subscriptions (
  id                        uuid primary key default gen_random_uuid(),
  organization_id           uuid not null references public.organizations (id) on delete cascade,
  environment               text not null,
  subscription_id           text not null,
  razorpay_plan_id          text not null,
  plan_code                 text references public.billing_plans (code) on delete set null,
  interval                  text,
  status                    text not null,
  start_at                  timestamptz,
  current_start             timestamptz,
  current_end               timestamptz,
  ended_at                  timestamptz,
  -- Set when Engage OS asked Razorpay to stop it at the end of the paid period.
  cancel_at_period_end      boolean not null default false,
  -- A plan change: this subscription takes over when the one it replaces ends.
  replaces_subscription_id  text,
  -- "Visa •••• 4242", "UPI"; from the last charge. Never the card number or expiry.
  payment_method            text,
  last_event_at             timestamptz,
  created_by                uuid references auth.users (id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  constraint billing_subscriptions_razorpay_key unique (environment, subscription_id),
  constraint billing_subscriptions_environment check (environment in ('test', 'live')),
  constraint billing_subscriptions_interval check (interval is null or interval in ('month', 'year')),
  constraint billing_subscriptions_status check (status in
    ('created', 'authenticated', 'active', 'pending', 'halted', 'paused', 'cancelled',
     'completed', 'expired'))
);
create index billing_subscriptions_org_idx
  on public.billing_subscriptions (organization_id, environment, created_at desc);

create table public.billing_invoices (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  environment      text not null,
  invoice_id       text not null,
  subscription_id  text,
  number           text not null,
  status           text not null,
  description      text not null default '',
  issued_at        timestamptz not null,
  period_start     timestamptz,
  period_end       timestamptz,
  -- Minor units (paise), as Razorpay reports them.
  subtotal         bigint not null default 0,
  tax              bigint not null default 0,
  total            bigint not null default 0,
  currency         text not null default 'INR',
  url              text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint billing_invoices_razorpay_key unique (environment, invoice_id),
  constraint billing_invoices_environment check (environment in ('test', 'live')),
  constraint billing_invoices_status check (status in ('paid', 'open', 'void'))
);
create index billing_invoices_org_idx
  on public.billing_invoices (organization_id, environment, issued_at desc);

create trigger billing_plans_touch before update on public.billing_plans
  for each row execute function public.engage_touch_updated_at();
create trigger billing_details_touch before update on public.billing_details
  for each row execute function public.engage_touch_updated_at();
create trigger billing_subscriptions_touch before update on public.billing_subscriptions
  for each row execute function public.engage_touch_updated_at();
create trigger billing_invoices_touch before update on public.billing_invoices
  for each row execute function public.engage_touch_updated_at();

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

-- Whether the caller holds a permission in the organisation named by an InsForge billing
-- subject. The caller is the API's tenant user, or the InsForge token's subject when InsForge
-- checks payments.razorpay_subscriptions itself.
create or replace function public.engage_billing_subject_allowed(
  p_subject_type text, p_subject_id text, p_permission text
) returns boolean
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_user uuid;
begin
  if p_subject_type is distinct from 'organization'
     or p_subject_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  v_user := coalesce(
    public.engage_current_user_id(),
    nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid
  );
  if v_user is null then
    return false;
  end if;
  return exists (
    select 1
    from public.org_members m
    join public.role_permissions rp on rp.role = m.role
    where m.organization_id = p_subject_id::uuid
      and m.user_id = v_user
      and m.status = 'active'
      and rp.permission = p_permission
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Catalog and usage
-- ---------------------------------------------------------------------------

-- Active plans with their Razorpay price per interval in this environment. A price is null
-- when no Razorpay plan is linked, or the linked plan isn't in InsForge's catalog mirror or is
-- inactive.
create or replace function public.engage_billing_catalog(p_environment text)
returns table (
  code text, name text, summary text, features text[], limits jsonb, sort_order integer,
  month_plan_id text, month_amount bigint, month_currency text,
  year_plan_id text, year_amount bigint, year_currency text
)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  return query
  select p.code, p.name, p.summary, p.features, p.limits, p.sort_order,
         m.razorpay_plan_id, rm.amount, upper(rm.currency),
         y.razorpay_plan_id, ry.amount, upper(ry.currency)
  from public.billing_plans p
  left join public.billing_plan_prices m
    on m.plan_code = p.code and m.environment = p_environment and m.interval = 'month'
  left join payments.razorpay_plans rm
    on rm.environment = p_environment and rm.plan_id = m.razorpay_plan_id and rm.active
  left join public.billing_plan_prices y
    on y.plan_code = p.code and y.environment = p_environment and y.interval = 'year'
  left join payments.razorpay_plans ry
    on ry.environment = p_environment and ry.plan_id = y.razorpay_plan_id and ry.active
  where p.active
  order by p.sort_order, p.code;
end;
$$;

-- What the organisation uses now, counted the way plan limits are written.
create or replace function public.engage_billing_usage(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if not public.engage_has_org_permission(p_org, 'billing.read') then
    raise exception 'FORBIDDEN: You can''t see billing for this organisation.';
  end if;
  return jsonb_build_object(
    'locations', (select count(*) from public.locations
                  where organization_id = p_org and status = 'active'),
    'team', (select count(*) from public.org_members
             where organization_id = p_org and status = 'active'),
    'campaigns', (select count(*) from public.campaigns
                  where organization_id = p_org and lifecycle = 'published'
                    and (starts_at is null or starts_at <= now())
                    and (ends_at is null or ends_at >= now())),
    'qrCodes', (select count(*) from public.qr_codes where organization_id = p_org),
    'customers', (select count(distinct customer_id) from (
        select customer_id from public.participations
        where organization_id = p_org and joined_at >= now() - interval '30 days'
        union all
        select customer_id from public.visits
        where organization_id = p_org and verified_at >= now() - interval '30 days'
      ) active)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Webhook projection
-- ---------------------------------------------------------------------------

-- The organisation a Razorpay subscription bills: the subject InsForge stamped into its
-- notes, else the row Engage OS made at checkout, else InsForge's own subscription mirror.
create or replace function public.engage_billing_subscription_org(
  p_environment text, p_subscription_id text, p_notes jsonb
) returns uuid
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_type text := p_notes ->> 'insforge_subject_type';
  v_id text := p_notes ->> 'insforge_subject_id';
  v_org uuid;
begin
  if v_type = 'organization'
     and v_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select id into v_org from public.organizations where id = v_id::uuid;
    if v_org is not null then
      return v_org;
    end if;
  end if;
  select organization_id into v_org from public.billing_subscriptions
  where environment = p_environment and subscription_id = p_subscription_id;
  if v_org is not null then
    return v_org;
  end if;
  select o.id into v_org
  from payments.razorpay_subscriptions s
  join public.organizations o on o.id::text = s.subject_id
  where s.environment = p_environment and s.subscription_id = p_subscription_id
    and s.subject_type = 'organization';
  return v_org;
end;
$$;

create or replace function public.engage_billing_ts(p_value jsonb) returns timestamptz
language sql immutable
as $$
  select case when jsonb_typeof(p_value) = 'number' and (p_value #>> '{}')::bigint > 0
              then to_timestamp((p_value #>> '{}')::bigint) end
$$;

-- Applies one processed Razorpay webhook to the read model. Idempotent: replays and
-- out-of-order deliveries never move a subscription back to an older state.
create or replace function public.engage_billing_apply_event(
  p_environment text, p_event jsonb, p_received_at timestamptz
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_at timestamptz := coalesce(public.engage_billing_ts(p_event -> 'created_at'), p_received_at);
  v_sub jsonb := p_event #> '{payload,subscription,entity}';
  v_pay jsonb := p_event #> '{payload,payment,entity}';
  v_inv jsonb := p_event #> '{payload,invoice,entity}';
  v_org uuid;
  v_price public.billing_plan_prices;
  v_method text;
  v_status text;
  v_line jsonb;
begin
  if v_pay is not null and v_pay ->> 'status' in ('captured', 'authorized') then
    v_method := case v_pay ->> 'method'
      when 'card' then nullif(trim(coalesce(initcap(v_pay #>> '{card,network}'), 'Card')
                       || coalesce(' •••• ' || (v_pay #>> '{card,last4}'), '')), '')
      when 'upi' then 'UPI'
      when 'emandate' then 'Bank mandate'
      when 'nach' then 'Bank mandate'
      when 'netbanking' then 'Net banking'
      when 'wallet' then 'Wallet'
      else nullif(v_pay ->> 'method', '')
    end;
  end if;

  if v_sub is not null and v_sub ->> 'id' is not null
     and v_sub ->> 'status' in ('created', 'authenticated', 'active', 'pending', 'halted',
                                 'paused', 'cancelled', 'completed', 'expired') then
    v_org := public.engage_billing_subscription_org(
      p_environment, v_sub ->> 'id', coalesce(v_sub -> 'notes', '{}'::jsonb));
    if v_org is not null then
      select * into v_price from public.billing_plan_prices
      where environment = p_environment and razorpay_plan_id = v_sub ->> 'plan_id';
      insert into public.billing_subscriptions as b (
        organization_id, environment, subscription_id, razorpay_plan_id, plan_code, interval,
        status, start_at, current_start, current_end, ended_at, payment_method, last_event_at)
      values (
        v_org, p_environment, v_sub ->> 'id', v_sub ->> 'plan_id', v_price.plan_code,
        v_price.interval, v_sub ->> 'status', public.engage_billing_ts(v_sub -> 'start_at'),
        public.engage_billing_ts(v_sub -> 'current_start'),
        public.engage_billing_ts(v_sub -> 'current_end'),
        public.engage_billing_ts(v_sub -> 'ended_at'), v_method, v_at)
      on conflict (environment, subscription_id) do update set
        razorpay_plan_id = excluded.razorpay_plan_id,
        plan_code = coalesce(excluded.plan_code, b.plan_code),
        interval = coalesce(excluded.interval, b.interval),
        status = excluded.status,
        start_at = coalesce(excluded.start_at, b.start_at),
        current_start = coalesce(excluded.current_start, b.current_start),
        current_end = coalesce(excluded.current_end, b.current_end),
        ended_at = coalesce(excluded.ended_at, b.ended_at),
        payment_method = coalesce(excluded.payment_method, b.payment_method),
        last_event_at = excluded.last_event_at
      where b.last_event_at is null or b.last_event_at <= excluded.last_event_at;
    end if;
  end if;

  if v_inv is not null and v_inv ->> 'id' is not null then
    v_status := case v_inv ->> 'status'
      when 'paid' then 'paid'
      when 'issued' then 'open'
      when 'partially_paid' then 'open'
      when 'cancelled' then 'void'
      when 'expired' then 'void'
    end;
    if v_status is not null then
      v_org := case when v_inv ->> 'subscription_id' is not null then
        public.engage_billing_subscription_org(
          p_environment, v_inv ->> 'subscription_id', coalesce(v_sub -> 'notes', '{}'::jsonb))
      end;
      if v_org is not null then
        v_line := v_inv #> '{line_items,0}';
        insert into public.billing_invoices as i (
          organization_id, environment, invoice_id, subscription_id, number, status,
          description, issued_at, period_start, period_end, subtotal, tax, total, currency, url)
        values (
          v_org, p_environment, v_inv ->> 'id', v_inv ->> 'subscription_id',
          coalesce(nullif(v_inv ->> 'invoice_number', ''), v_inv ->> 'id'), v_status,
          left(coalesce(v_line ->> 'name', v_line ->> 'description', 'Subscription'), 200),
          coalesce(public.engage_billing_ts(v_inv -> 'issued_at'),
                   public.engage_billing_ts(v_inv -> 'created_at'), v_at),
          public.engage_billing_ts(v_inv -> 'billing_start'),
          public.engage_billing_ts(v_inv -> 'billing_end'),
          greatest(coalesce((v_inv ->> 'amount')::bigint, 0)
                   - coalesce((v_inv ->> 'tax_amount')::bigint, 0), 0),
          coalesce((v_inv ->> 'tax_amount')::bigint, 0),
          coalesce((v_inv ->> 'amount')::bigint, 0),
          upper(coalesce(v_inv ->> 'currency', 'INR')),
          nullif(v_inv ->> 'short_url', ''))
        on conflict (environment, invoice_id) do update set
          status = case when i.status = 'paid' then 'paid' else excluded.status end,
          number = excluded.number,
          description = excluded.description,
          period_start = coalesce(excluded.period_start, i.period_start),
          period_end = coalesce(excluded.period_end, i.period_end),
          subtotal = excluded.subtotal,
          tax = excluded.tax,
          total = excluded.total,
          url = coalesce(excluded.url, i.url);
      end if;
    end if;
  end if;
end;
$$;

create or replace function public.engage_billing_from_webhook() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.provider = 'razorpay' and new.processing_status = 'processed' then
    begin
      perform public.engage_billing_apply_event(new.environment, new.payload, new.received_at);
    exception when others then
      -- Never fail InsForge's webhook processing because of the read model.
      raise warning 'Engage billing could not apply Razorpay event %: %',
        new.provider_event_id, sqlerrm;
    end;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants and row-level security
-- ---------------------------------------------------------------------------

revoke all on public.billing_plans, public.billing_plan_prices, public.billing_details,
  public.billing_subscriptions, public.billing_invoices from public, anon, authenticated;

grant select on public.billing_plans, public.billing_plan_prices to engage_app;
grant select, insert on public.billing_details to engage_app;
grant update (legal_name, email, tax_id, address, updated_by) on public.billing_details
  to engage_app;
grant select, insert on public.billing_subscriptions to engage_app;
grant update (status, start_at, current_start, current_end, ended_at, cancel_at_period_end)
  on public.billing_subscriptions to engage_app;
grant select on public.billing_invoices to engage_app;

alter table public.billing_plans enable row level security;
alter table public.billing_plan_prices enable row level security;
alter table public.billing_details enable row level security;
alter table public.billing_subscriptions enable row level security;
alter table public.billing_invoices enable row level security;

-- The plan catalog is public to every signed-in organiser.
create policy billing_plans_select on public.billing_plans for select to engage_app
  using (true);
create policy billing_plan_prices_select on public.billing_plan_prices for select to engage_app
  using (true);

create policy billing_details_select on public.billing_details for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'billing.read'));
create policy billing_details_insert on public.billing_details for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'billing.manage'));
create policy billing_details_update on public.billing_details for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'billing.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'billing.manage'));

create policy billing_subscriptions_select on public.billing_subscriptions for select
  to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'billing.read'));
create policy billing_subscriptions_insert on public.billing_subscriptions for insert
  to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'billing.manage')
    and created_by = public.engage_current_user_id());
create policy billing_subscriptions_update on public.billing_subscriptions for update
  to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'billing.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'billing.manage'));

create policy billing_invoices_select on public.billing_invoices for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'billing.read'));

revoke all on function public.engage_billing_subject_allowed(text, text, text) from public;
revoke all on function public.engage_billing_catalog(text) from public;
revoke all on function public.engage_billing_usage(uuid) from public;
revoke all on function public.engage_billing_subscription_org(text, text, jsonb) from public;
revoke all on function public.engage_billing_apply_event(text, jsonb, timestamptz) from public;
revoke all on function public.engage_billing_from_webhook() from public;
grant execute on function public.engage_billing_subject_allowed(text, text, text)
  to engage_app, authenticated;
grant execute on function public.engage_billing_catalog(text) to engage_app;
grant execute on function public.engage_billing_usage(uuid) to engage_app;

-- InsForge's Razorpay routes check this table with the caller's token before they create,
-- cancel, pause or resume a subscription. Only billing managers of the organisation named as
-- the subject pass; billing readers may see their organisation's rows. InsForge itself writes
-- the mirror as the table owner, which row-level security doesn't restrict.
alter table payments.razorpay_subscriptions enable row level security;
grant usage on schema payments to authenticated;
grant select, insert, update on payments.razorpay_subscriptions to authenticated;

create policy engage_billing_subscriptions_select on payments.razorpay_subscriptions
  for select to authenticated
  using (public.engage_billing_subject_allowed(subject_type, subject_id, 'billing.read'));
create policy engage_billing_subscriptions_insert on payments.razorpay_subscriptions
  for insert to authenticated
  with check (public.engage_billing_subject_allowed(subject_type, subject_id, 'billing.manage'));
create policy engage_billing_subscriptions_update on payments.razorpay_subscriptions
  for update to authenticated
  using (public.engage_billing_subject_allowed(subject_type, subject_id, 'billing.manage'))
  with check (public.engage_billing_subject_allowed(subject_type, subject_id, 'billing.manage'));

create trigger engage_billing_from_webhook
  after insert or update of processing_status on payments.webhook_events
  for each row execute function public.engage_billing_from_webhook();
