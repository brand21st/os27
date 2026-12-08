-- Leaderboards: ranked lists of customers for a period, with optional prize bands.
--
-- Only loyalty boards for now: they rank loyalty points *earned* in the period (visits,
-- campaign rules, points rewards, loyalty rules and tier bonuses; not manual adjustments,
-- spending or expiry). Treasure-hunt and challenge boards come with those modules.
--
-- Weeks (from Monday) and months follow the organisation's time zone. Blocked and erased
-- customers aren't ranked. Equal scores: whoever reached the score first ranks higher.
--
-- Closing a board ranks it one last time and stores the standings and prize winners in
-- leaderboard_results, in the same transaction that marks it closed, so the published
-- result never changes afterwards. Prizes are recorded, not handed out automatically.
--
-- Uses existing permissions: campaigns.read to see boards and standings, campaigns.manage
-- to change them. Players get nicknames ("Asha M.") or anonymous names ("Player 4821");
-- the API adds the customer only for staff with customers.read.
--
-- Adds tables and functions. Nothing is dropped and no data is rewritten.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.leaderboards (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  name             text not null,
  description      text not null default '',
  status           text not null default 'draft',
  source           text not null default 'loyalty',
  period           text not null default 'this_month',
  starts_at        date,
  ends_at          date,
  size             integer not null default 10,
  visibility       text not null default 'participants',
  display          text not null default 'nickname',
  -- Players ranked when the board closed; null until then.
  players          integer,
  published_at     timestamptz,
  closed_at        timestamptz,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint leaderboards_org_id_key unique (organization_id, id),
  constraint leaderboards_name_length check (char_length(name) between 3 and 80),
  constraint leaderboards_description_length check (char_length(description) <= 300),
  constraint leaderboards_status_check check (status in ('draft', 'live', 'closed')),
  constraint leaderboards_source_check check (source in ('loyalty')),
  constraint leaderboards_period_check check (
    period in ('all_time', 'this_month', 'this_week', 'custom')
  ),
  constraint leaderboards_custom_dates check (
    (period = 'custom' and starts_at is not null and ends_at is not null and ends_at >= starts_at)
    or (period <> 'custom' and starts_at is null and ends_at is null)
  ),
  constraint leaderboards_size_check check (size in (10, 25, 50)),
  constraint leaderboards_visibility_check check (
    visibility in ('public', 'participants', 'staff')
  ),
  constraint leaderboards_display_check check (display in ('nickname', 'anonymous')),
  constraint leaderboards_closed_shape check (
    (status = 'closed') = (closed_at is not null and players is not null)
  )
);

create index leaderboards_org_idx on public.leaderboards (organization_id, created_at desc);

create trigger leaderboards_touch before update on public.leaderboards
  for each row execute function public.engage_touch_updated_at();

create table public.leaderboard_prizes (
  organization_id  uuid not null,
  leaderboard_id   uuid not null,
  from_rank        integer not null,
  to_rank          integer not null,
  reward_id        uuid not null,
  primary key (leaderboard_id, from_rank),
  constraint leaderboard_prizes_board_fk foreign key (organization_id, leaderboard_id)
    references public.leaderboards (organization_id, id) on delete cascade,
  constraint leaderboard_prizes_reward_fk foreign key (organization_id, reward_id)
    references public.rewards (organization_id, id) on delete restrict,
  constraint leaderboard_prizes_ranks check (from_rank between 1 and 50 and to_rank between from_rank and 50)
);

create table public.leaderboard_results (
  organization_id  uuid not null,
  leaderboard_id   uuid not null,
  rank             integer not null,
  customer_id      uuid,
  player           text not null,
  score            integer not null,
  detail           text not null default '',
  prize_reward_id  uuid,
  primary key (leaderboard_id, rank),
  constraint leaderboard_results_board_fk foreign key (organization_id, leaderboard_id)
    references public.leaderboards (organization_id, id) on delete cascade,
  constraint leaderboard_results_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete set null (customer_id),
  constraint leaderboard_results_prize_fk foreign key (organization_id, prize_reward_id)
    references public.rewards (organization_id, id) on delete set null (prize_reward_id)
);

create index leaderboard_results_customer_idx
  on public.leaderboard_results (organization_id, customer_id) where customer_id is not null;

-- ---------------------------------------------------------------------------
-- Ranking
-- ---------------------------------------------------------------------------

-- Every ranked player of a live or draft board, best first. Private: the guarded functions
-- below call it.
create or replace function public.engage_leaderboard_rank_internal(p_board public.leaderboards)
returns table (rank integer, customer_id uuid, player text, score integer, detail text,
               prize_reward_id uuid, players integer)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  with o as (
    select (now() at time zone org.timezone) as local_now, org.timezone
    from public.organizations org where org.id = p_board.organization_id
  ),
  win as (
    select case p_board.period
             when 'this_week' then date_trunc('week', o.local_now)
             when 'this_month' then date_trunc('month', o.local_now)
             when 'custom' then p_board.starts_at::timestamp
           end at time zone o.timezone as from_at,
           case p_board.period
             when 'custom' then (p_board.ends_at + 1)::timestamp at time zone o.timezone
           end as to_at
    from o
  ),
  earned as (
    select l.customer_id, sum(l.delta)::integer as score, max(l.created_at) as reached_at
    from public.point_ledger l, win
    where l.organization_id = p_board.organization_id
      and l.delta > 0
      and l.reason in ('checkpoint_verified', 'campaign_rule', 'points_reward', 'loyalty_rule',
                       'tier_bonus')
      and (win.from_at is null or l.created_at >= win.from_at)
      and (win.to_at is null or l.created_at < win.to_at)
    group by l.customer_id
  ),
  ranked as (
    select e.customer_id, e.score, c.display_name,
           row_number() over (order by e.score desc, e.reached_at, e.customer_id)::integer as rank,
           count(*) over ()::integer as players
    from earned e
    join public.customers c
      on c.organization_id = p_board.organization_id and c.id = e.customer_id
    where c.status = 'active'
  )
  select r.rank, r.customer_id,
         case p_board.display
           when 'anonymous' then
             'Player ' || (1000 + ((hashtext(p_board.id::text || r.customer_id::text)::bigint % 9000) + 9000) % 9000)
           else public.engage_mask_name(r.display_name)
         end,
         r.score,
         coalesce(
           (public.engage_loyalty_tier_internal(p_board.organization_id, r.customer_id) ->> 'name')
             || ' tier',
           ''),
         (select p.reward_id from public.leaderboard_prizes p
          where p.leaderboard_id = p_board.id and r.rank between p.from_rank and p.to_rank),
         r.players
  from ranked r
  where r.rank <= p_board.size
  order by r.rank
$$;

-- Standings for the dashboard: frozen results for a closed board, otherwise ranked now.
-- Anyone with campaigns.read in the current organisation; customer ids are returned so the
-- API can link them for staff with customers.read, and dropped for everyone else.
create or replace function public.engage_leaderboard_standings(p_board uuid)
returns table (rank integer, customer_id uuid, player text, score integer, detail text,
               prize_reward_id uuid, players integer)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_board public.leaderboards%rowtype;
begin
  select * into v_board from public.leaderboards b
  where b.id = p_board and public.engage_is_current_org(b.organization_id);
  if not found or not public.engage_has_org_permission(v_board.organization_id, 'campaigns.read') then
    raise exception 'LEADERBOARD_NOT_FOUND: Leaderboard not found.' using errcode = 'P0001';
  end if;
  if v_board.status = 'closed' then
    return query
      select r.rank, r.customer_id, r.player, r.score, r.detail, r.prize_reward_id,
             v_board.players
      from public.leaderboard_results r
      where r.leaderboard_id = v_board.id
      order by r.rank;
  else
    return query select * from public.engage_leaderboard_rank_internal(v_board);
  end if;
end
$$;

-- Ranked players on each live board of the current organisation, for the list's stats.
create or replace function public.engage_leaderboard_players(p_board uuid)
returns integer
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select case
    when b.status = 'closed' then b.players
    when b.status = 'live' then coalesce(
      (select max(x.players) from public.engage_leaderboard_rank_internal(b) x), 0)
  end
  from public.leaderboards b
  where b.id = p_board and public.engage_is_current_org(b.organization_id)
    and public.engage_has_org_permission(b.organization_id, 'campaigns.read')
$$;

-- Closes a live board: freezes its standings and prize winners, in one transaction.
create or replace function public.engage_close_leaderboard(p_board uuid)
returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_board   public.leaderboards%rowtype;
  v_players integer;
begin
  select * into v_board from public.leaderboards b
  where b.id = p_board and public.engage_is_current_org(b.organization_id)
  for update;
  if not found or not public.engage_has_org_permission(v_board.organization_id, 'campaigns.manage') then
    raise exception 'LEADERBOARD_NOT_FOUND: Leaderboard not found.' using errcode = 'P0001';
  end if;
  if v_board.status <> 'live' then
    raise exception 'LEADERBOARD_NOT_LIVE: Only a live board can be closed.' using errcode = 'P0001';
  end if;

  insert into public.leaderboard_results (
    organization_id, leaderboard_id, rank, customer_id, player, score, detail, prize_reward_id
  )
  select v_board.organization_id, v_board.id, x.rank, x.customer_id, x.player, x.score,
         x.detail, x.prize_reward_id
  from public.engage_leaderboard_rank_internal(v_board) x;
  select coalesce(max(x.players), 0) into v_players
  from public.engage_leaderboard_rank_internal(v_board) x;

  update public.leaderboards b
  set status = 'closed', closed_at = now(), players = v_players
  where b.id = v_board.id;
end
$$;

-- ---------------------------------------------------------------------------
-- Grants and row-level security
-- ---------------------------------------------------------------------------

revoke all on public.leaderboards, public.leaderboard_prizes, public.leaderboard_results
  from public, anon, authenticated;

grant select, insert, delete on public.leaderboards to engage_app;
-- players and closed_at change only through engage_close_leaderboard; the update policy
-- below lets the API move a board between draft and live but never into or out of closed.
grant update (name, description, period, starts_at, ends_at, size, visibility, display,
              status, published_at)
  on public.leaderboards to engage_app;
grant select, insert, delete on public.leaderboard_prizes to engage_app;
grant select on public.leaderboard_results to engage_app;

alter table public.leaderboards enable row level security;
alter table public.leaderboard_prizes enable row level security;
alter table public.leaderboard_results enable row level security;

create policy leaderboards_select on public.leaderboards for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy leaderboards_insert on public.leaderboards for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and status = 'draft');
-- Closed boards are final; the API role can't publish into or out of 'closed'.
create policy leaderboards_update on public.leaderboards for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and status <> 'closed')
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and status in ('draft', 'live'));
-- Only drafts can be deleted.
create policy leaderboards_delete on public.leaderboards for delete to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and status = 'draft');

create policy leaderboard_prizes_select on public.leaderboard_prizes for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy leaderboard_prizes_insert on public.leaderboard_prizes for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and exists (select 1 from public.leaderboards b
                where b.id = leaderboard_id and b.status <> 'closed'));
create policy leaderboard_prizes_delete on public.leaderboard_prizes for delete to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and exists (select 1 from public.leaderboards b
                where b.id = leaderboard_id and b.status <> 'closed'));

create policy leaderboard_results_select on public.leaderboard_results for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));

revoke execute on function
  public.engage_leaderboard_rank_internal(public.leaderboards),
  public.engage_leaderboard_standings(uuid),
  public.engage_leaderboard_players(uuid),
  public.engage_close_leaderboard(uuid)
from public, anon, authenticated;

grant execute on function
  public.engage_leaderboard_standings(uuid),
  public.engage_leaderboard_players(uuid),
  public.engage_close_leaderboard(uuid)
to engage_app;
