-- Waitlist / demo / sales requests from the Engage OS landing page.
-- Written only by the Next.js server (admin API key); never readable or
-- writable from the browser.

create table if not exists public.waitlist (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  email text not null check (char_length(email) between 3 and 254),
  business_name text check (char_length(business_name) <= 160),
  business_type text check (char_length(business_type) <= 60),
  intent text not null default 'early-access'
    check (intent in ('early-access', 'demo', 'sales')),
  message text check (char_length(message) <= 1000),
  created_at timestamptz not null default now()
);

create unique index if not exists waitlist_email_intent_key
  on public.waitlist (lower(email), intent);

alter table public.waitlist enable row level security;

-- No policies: anon and authenticated roles get no row access.
revoke all on public.waitlist from anon, authenticated;
