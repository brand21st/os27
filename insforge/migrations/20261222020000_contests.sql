-- Contests: people submit entries, organisers moderate them, assigned judges score them against
-- weighted criteria, and publishing the results awards the prizes.
--
-- A contest is a draft until published. Published (stored 'live'), it shows as scheduled until
-- entries open and open after that; entries are accepted between the open and close dates.
-- Closing entries moves it to judging; publishing results ranks the approved entries by their
-- weighted average score (ties go to the earlier entry) and issues each prize's reward as a
-- free claim to the winner at that rank, in one transaction. Published is final.
--
-- Organisers (campaigns.read to see, campaigns.manage to change) can edit a contest while it is
-- a draft or scheduled. Entrants' names are shown only to staff with customers.read; judges see
-- entries without them. Only the contest's assigned judges can score, and only approved entries.
-- Approving an entry earns the organisation's 'contest_entry' XP, which gamification now allows.
--
-- Photo entries need file uploads, which aren't built yet, so entries to photo contests are
-- refused (PHOTO_UPLOADS_NOT_AVAILABLE) and entries are text: a title and a caption.
--
-- Adds tables and functions, and replaces engage_save_game_settings so contest entries may earn
-- XP. Nothing is dropped and no data is rewritten.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- [{ id, name, description, weight }], 1-6 criteria whose weights (5-100) add up to 100.
create or replace function public.engage_contest_criteria_valid(p_criteria jsonb) returns boolean
language sql immutable set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_typeof(p_criteria) = 'array'
    and jsonb_array_length(p_criteria) between 1 and 6
    and (select bool_and(
           jsonb_typeof(c) = 'object'
           and coalesce(char_length(c ->> 'id'), 0) between 1 and 40
           and coalesce(char_length(c ->> 'name'), 0) between 2 and 40
           and jsonb_typeof(c -> 'description') = 'string'
           and char_length(c ->> 'description') <= 160
           and jsonb_typeof(c -> 'weight') = 'number'
           and (c ->> 'weight') ~ '^\d+$'
           and (c ->> 'weight')::int between 5 and 100)
         from jsonb_array_elements(p_criteria) c)
    and (select sum((c ->> 'weight')::int) from jsonb_array_elements(p_criteria) c) = 100
    and (select count(distinct c ->> 'id') from jsonb_array_elements(p_criteria) c)
        = jsonb_array_length(p_criteria)
$$;

create table public.contests (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id) on delete cascade,
  name                  text not null,
  kind                  text not null,
  description           text not null default '',
  rules                 text not null default '',
  status                text not null default 'draft',
  entry_opens_at        date not null,
  entry_closes_at       date not null,
  judging_ends_at       date not null,
  max_entries           integer not null default 1,
  criteria              jsonb not null,
  published_at          timestamptz,
  entries_closed_at     timestamptz,
  results_published_at  timestamptz,
  created_by            uuid references auth.users (id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint contests_org_id_key unique (organization_id, id),
  constraint contests_name_length check (char_length(name) between 3 and 80),
  constraint contests_kind_check check (kind in ('photo', 'creative')),
  constraint contests_description_length check (char_length(description) <= 500),
  constraint contests_rules_length check (char_length(rules) <= 2000),
  constraint contests_status_check check (status in ('draft', 'live', 'judging', 'published')),
  constraint contests_dates check (entry_closes_at > entry_opens_at
                                   and judging_ends_at >= entry_closes_at),
  constraint contests_max_entries check (max_entries between 1 and 10),
  constraint contests_criteria_valid check (public.engage_contest_criteria_valid(criteria)),
  constraint contests_published_shape check (
    (status = 'draft') = (published_at is null)
    and (status in ('judging', 'published')) = (entries_closed_at is not null)
    and (status = 'published') = (results_published_at is not null)
  )
);
create index contests_org_idx on public.contests (organization_id, created_at desc);
create trigger contests_touch before update on public.contests
for each row execute function public.engage_touch_updated_at();

create table public.contest_judges (
  organization_id  uuid not null,
  contest_id       uuid not null,
  user_id          uuid not null references auth.users (id) on delete cascade,
  primary key (contest_id, user_id),
  constraint contest_judges_contest_fk foreign key (organization_id, contest_id)
    references public.contests (organization_id, id) on delete cascade
);

create table public.contest_prizes (
  organization_id  uuid not null,
  contest_id       uuid not null,
  rank             integer not null,
  reward_id        uuid,
  label            text not null default '',
  primary key (contest_id, rank),
  constraint contest_prizes_contest_fk foreign key (organization_id, contest_id)
    references public.contests (organization_id, id) on delete cascade,
  constraint contest_prizes_reward_fk foreign key (organization_id, reward_id)
    references public.rewards (organization_id, id),
  constraint contest_prizes_rank check (rank between 1 and 10),
  constraint contest_prizes_label check (char_length(label) <= 60),
  constraint contest_prizes_something check (reward_id is not null or char_length(label) > 0)
);

create table public.contest_entries (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  contest_id       uuid not null,
  customer_id      uuid not null,
  title            text not null,
  caption          text not null default '',
  submitted_at     timestamptz not null default now(),
  moderation       text not null default 'pending',
  reject_reason    text,
  moderated_by     uuid references auth.users (id) on delete set null,
  moderated_at     timestamptz,
  constraint contest_entries_org_id_key unique (organization_id, id),
  constraint contest_entries_contest_fk foreign key (organization_id, contest_id)
    references public.contests (organization_id, id) on delete cascade,
  constraint contest_entries_customer_fk foreign key (organization_id, customer_id)
    references public.customers (organization_id, id) on delete cascade,
  constraint contest_entries_title check (char_length(title) between 3 and 80),
  constraint contest_entries_caption check (char_length(caption) <= 500),
  constraint contest_entries_moderation check (moderation in ('pending', 'approved', 'rejected')),
  constraint contest_entries_reason check (
    (moderation = 'rejected') = (reject_reason is not null)
    and (reject_reason is null or char_length(reject_reason) between 5 and 200)
  )
);
create index contest_entries_contest on public.contest_entries (contest_id, submitted_at);
create index contest_entries_customer on public.contest_entries (contest_id, customer_id);

create table public.contest_scores (
  entry_id    uuid not null references public.contest_entries (id) on delete cascade,
  judge_id    uuid not null references auth.users (id) on delete cascade,
  organization_id uuid not null,
  contest_id  uuid not null,
  -- criterion id -> 0..10
  scores      jsonb not null,
  note        text not null default '',
  scored_at   timestamptz not null default now(),
  primary key (entry_id, judge_id),
  constraint contest_scores_note check (char_length(note) <= 300),
  constraint contest_scores_shape check (jsonb_typeof(scores) = 'object')
);
create index contest_scores_contest on public.contest_scores (contest_id);

-- Frozen when results are published.
create table public.contest_winners (
  contest_id       uuid not null,
  organization_id  uuid not null,
  rank             integer not null,
  entry_id         uuid not null references public.contest_entries (id) on delete cascade,
  customer_id      uuid not null,
  total            numeric(5, 1) not null,
  reward_claim_id  uuid references public.reward_claims (id) on delete set null,
  reward_note      text,
  primary key (contest_id, rank),
  constraint contest_winners_contest_fk foreign key (organization_id, contest_id)
    references public.contests (organization_id, id) on delete cascade,
  constraint contest_winners_reward_note check (
    reward_note is null or reward_note in ('unavailable', 'out_of_stock', 'limit_reached')
  )
);

-- ---------------------------------------------------------------------------
-- Lifecycle guard
-- ---------------------------------------------------------------------------

-- 'scheduled' or 'open' for live contests, by the organisation's date; otherwise the status.
create or replace function public.engage_contest_display_status(p_c public.contests) returns text
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select case
    when p_c.status <> 'live' then p_c.status
    when p_c.entry_opens_at > public.engage_challenge_today(p_c.organization_id) then 'scheduled'
    else 'open'
  end
$$;

-- draft → live → judging → published. Content changes only while a draft or scheduled.
create or replace function public.engage_contest_guard() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_editable boolean := old.status = 'draft'
    or (old.status = 'live' and old.entry_opens_at > public.engage_challenge_today(old.organization_id));
begin
  if new.organization_id <> old.organization_id then
    raise exception 'Contests can''t move between organisations' using errcode = '42501';
  end if;
  if old.status = 'published' then
    raise exception 'CONTEST_PUBLISHED: Results are already published.' using errcode = 'P0001';
  end if;
  if new.status <> old.status and not (
       (old.status = 'draft' and new.status = 'live')
    or (old.status = 'live' and new.status = 'judging')
    or (old.status = 'judging' and new.status = 'published')
  ) then
    raise exception 'CONTEST_STATUS: A contest can''t go from % to %.', old.status, new.status
      using errcode = 'P0001';
  end if;
  if old.status = 'draft' and new.status = 'live'
     and new.entry_closes_at < public.engage_challenge_today(new.organization_id) then
    raise exception 'CONTEST_ENDED: Entries would already be closed. Move the dates first.'
      using errcode = 'P0001';
  end if;
  if old.status = 'live' and new.status = 'judging'
     and old.entry_opens_at > public.engage_challenge_today(old.organization_id) then
    raise exception 'CONTEST_STATUS: Entries haven''t opened yet.' using errcode = 'P0001';
  end if;
  if not v_editable and (
       new.name, new.kind, new.description, new.rules, new.entry_opens_at, new.entry_closes_at,
       new.judging_ends_at, new.max_entries, new.criteria
     ) is distinct from (
       old.name, old.kind, old.description, old.rules, old.entry_opens_at, old.entry_closes_at,
       old.judging_ends_at, old.max_entries, old.criteria
     ) then
    raise exception 'CONTEST_LOCKED: Entries have opened, so the contest can''t be changed any more.'
      using errcode = 'P0001';
  end if;
  return new;
end
$$;
create trigger contests_guard before update on public.contests
for each row execute function public.engage_contest_guard();

-- Judges and prizes can change only while the contest itself can.
create or replace function public.engage_contest_editable(p_contest uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.contests c
    where c.id = p_contest
      and (c.status = 'draft'
           or (c.status = 'live'
               and c.entry_opens_at > public.engage_challenge_today(c.organization_id)))
  )
$$;

-- ---------------------------------------------------------------------------
-- Ranking (internal)
-- ---------------------------------------------------------------------------

-- Weighted totals (out of 100) for approved entries, averaged over the contest's current judges,
-- with ranks. Ties go to the earlier entry. Entries nobody has scored have no total or rank.
create or replace function public.engage_contest_totals(p_contest uuid)
returns table (entry_id uuid, total numeric, rank integer, judges_scored integer)
language sql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
  with c as (select * from public.contests where id = p_contest),
  per_judge as (
    select s.entry_id, s.judge_id,
      sum(((s.scores ->> (k ->> 'id'))::numeric / 10) * (k ->> 'weight')::int) as total
    from public.contest_scores s
    join public.contest_judges j on j.contest_id = s.contest_id and j.user_id = s.judge_id
    cross join c
    cross join lateral jsonb_array_elements(c.criteria) k
    where s.contest_id = p_contest
    group by s.entry_id, s.judge_id
  ),
  totals as (
    select e.id as entry_id, e.submitted_at,
      round(avg(pj.total), 1) as total, count(pj.judge_id)::int as judges_scored
    from public.contest_entries e
    left join per_judge pj on pj.entry_id = e.id
    where e.contest_id = p_contest and e.moderation = 'approved'
    group by e.id, e.submitted_at
  )
  select t.entry_id, t.total,
    case when t.total is null then null
         else (row_number() over (order by t.total desc nulls last, t.submitted_at, t.entry_id))::int end,
    t.judges_scored
  from totals t
$$;

-- ---------------------------------------------------------------------------
-- Staff functions (engage_app; current organisation)
-- ---------------------------------------------------------------------------

-- Totals and ranks for staff who can see the contest.
create or replace function public.engage_contest_results(p_contest uuid)
returns table (entry_id uuid, total numeric, rank integer, judges_scored integer)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid;
begin
  select c.organization_id into v_org from public.contests c where c.id = p_contest;
  if v_org is null or not public.engage_is_current_org(v_org)
     or not public.engage_has_org_permission(v_org, 'campaigns.read') then
    return;
  end if;
  return query select * from public.engage_contest_totals(p_contest);
end
$$;

-- Approves or rejects a pending entry. Approval earns the 'contest_entry' XP.
create or replace function public.engage_moderate_contest_entry(
  p_entry uuid, p_decision text, p_reason text
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_e public.contest_entries%rowtype;
  v_c public.contests%rowtype;
begin
  select * into v_e from public.contest_entries e where e.id = p_entry for update;
  if not found or not public.engage_is_current_org(v_e.organization_id) then
    raise exception 'ENTRY_NOT_FOUND: That entry no longer exists.' using errcode = 'P0001';
  end if;
  if not public.engage_has_org_permission(v_e.organization_id, 'campaigns.manage') then
    raise exception 'You don''t have permission to moderate entries' using errcode = '42501';
  end if;
  select * into v_c from public.contests c where c.id = v_e.contest_id;
  if v_c.status = 'published' then
    raise exception 'CONTEST_PUBLISHED: Results are already published.' using errcode = 'P0001';
  end if;
  if v_e.moderation <> 'pending' then
    raise exception 'ALREADY_MODERATED: Someone has already moderated this entry.'
      using errcode = 'P0001';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'INVALID_DECISION: Approve or reject the entry.' using errcode = 'P0001';
  end if;
  if p_decision = 'rejected' and coalesce(char_length(trim(p_reason)), 0) < 5 then
    raise exception 'REASON_REQUIRED: Tell the entrant why, in a few words.' using errcode = 'P0001';
  end if;
  update public.contest_entries e
  set moderation = p_decision,
      reject_reason = case when p_decision = 'rejected' then trim(p_reason) end,
      moderated_by = public.engage_current_user_id(), moderated_at = now()
  where e.id = p_entry;
  if p_decision = 'approved' then
    perform public.engage_game_grant(
      v_e.organization_id, v_e.customer_id, 'contest_entry', 'contest:' || v_e.id,
      public.engage_game_rate(v_e.organization_id, 'contest_entry')
    );
    perform public.engage_game_check(v_e.organization_id, v_e.customer_id);
  end if;
end
$$;

-- Saves (or replaces) the caller's score for an approved entry. Assigned judges only.
create or replace function public.engage_score_contest_entry(
  p_entry uuid, p_scores jsonb, p_note text
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_e     public.contest_entries%rowtype;
  v_c     public.contests%rowtype;
  v_user  uuid := public.engage_current_user_id();
  v_clean jsonb := '{}'::jsonb;
  v_k     jsonb;
  v_val   text;
begin
  select * into v_e from public.contest_entries e where e.id = p_entry;
  if not found or not public.engage_is_current_org(v_e.organization_id)
     or not public.engage_is_org_member(v_e.organization_id) then
    raise exception 'ENTRY_NOT_FOUND: That entry no longer exists.' using errcode = 'P0001';
  end if;
  select * into v_c from public.contests c where c.id = v_e.contest_id;
  if not exists (select 1 from public.contest_judges j
                 where j.contest_id = v_c.id and j.user_id = v_user) then
    raise exception 'NOT_A_JUDGE: You aren''t a judge for this contest.' using errcode = 'P0001';
  end if;
  if v_c.status = 'published' then
    raise exception 'CONTEST_PUBLISHED: Results are published.' using errcode = 'P0001';
  end if;
  if public.engage_contest_display_status(v_c) not in ('open', 'judging') then
    raise exception 'CONTEST_NOT_OPEN: Entries aren''t open yet.' using errcode = 'P0001';
  end if;
  if v_e.moderation <> 'approved' then
    raise exception 'ENTRY_NOT_APPROVED: Only approved entries can be scored.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_scores) <> 'object' then
    raise exception 'INVALID_SCORES: Give a score from 0 to 10 for each criterion.' using errcode = 'P0001';
  end if;
  for v_k in select value from jsonb_array_elements(v_c.criteria) loop
    v_val := p_scores ->> (v_k ->> 'id');
    if v_val is null or v_val !~ '^\d+$' or v_val::int > 10 then
      raise exception 'INVALID_SCORES: Give % a score from 0 to 10.', v_k ->> 'name'
        using errcode = 'P0001';
    end if;
    v_clean := v_clean || jsonb_build_object(v_k ->> 'id', v_val::int);
  end loop;
  if char_length(coalesce(p_note, '')) > 300 then
    raise exception 'INVALID_SCORES: Keep the note under 300 characters.' using errcode = 'P0001';
  end if;
  insert into public.contest_scores (entry_id, judge_id, organization_id, contest_id, scores, note)
  values (v_e.id, v_user, v_e.organization_id, v_c.id, v_clean, coalesce(trim(p_note), ''))
  on conflict (entry_id, judge_id) do update
  set scores = excluded.scores, note = excluded.note, scored_at = now();
end
$$;

-- Ranks the approved entries, records the winners and issues each prize's reward. One go.
create or replace function public.engage_publish_contest_results(p_contest uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_c        public.contests%rowtype;
  v_pending  integer;
  v_approved integer;
  v_judges   integer;
  v_short    integer;
  v_prize    public.contest_prizes%rowtype;
  v_winner   record;
  v_claim    uuid;
  v_note     text;
begin
  select * into v_c from public.contests c where c.id = p_contest for update;
  if not found or not public.engage_is_current_org(v_c.organization_id) then
    raise exception 'CONTEST_NOT_FOUND: That contest no longer exists.' using errcode = 'P0001';
  end if;
  if not public.engage_has_org_permission(v_c.organization_id, 'campaigns.manage') then
    raise exception 'You don''t have permission to publish results' using errcode = '42501';
  end if;
  if v_c.status <> 'judging' then
    raise exception 'CONTEST_STATUS: Results can be published once entries have closed.'
      using errcode = 'P0001';
  end if;
  select count(*) filter (where e.moderation = 'pending'),
         count(*) filter (where e.moderation = 'approved')
  into v_pending, v_approved
  from public.contest_entries e where e.contest_id = p_contest;
  if v_pending > 0 then
    raise exception 'ENTRIES_PENDING: % entries still need moderating.', v_pending
      using errcode = 'P0001';
  end if;
  if v_approved = 0 then
    raise exception 'NO_APPROVED_ENTRIES: There are no approved entries to award.'
      using errcode = 'P0001';
  end if;
  select count(*) into v_judges from public.contest_judges j where j.contest_id = p_contest;
  select count(*) into v_short from public.engage_contest_totals(p_contest) t
  where t.judges_scored < v_judges;
  if v_short > 0 then
    raise exception 'SCORING_INCOMPLETE: % entries haven''t been scored by every judge yet.', v_short
      using errcode = 'P0001';
  end if;

  update public.contests c set status = 'published', results_published_at = now()
  where c.id = p_contest;

  for v_prize in
    select * from public.contest_prizes p where p.contest_id = p_contest order by p.rank
  loop
    select t.entry_id, t.total, e.customer_id into v_winner
    from public.engage_contest_totals(p_contest) t
    join public.contest_entries e on e.id = t.entry_id
    where t.rank = v_prize.rank;
    exit when not found;
    v_claim := null;
    v_note := null;
    if v_prize.reward_id is not null then
      select r.claim_id, r.note into v_claim, v_note from public.engage_game_issue_reward(
        v_c.organization_id, v_prize.reward_id, v_winner.customer_id,
        jsonb_build_object('contestId', p_contest, 'rank', v_prize.rank)
      ) r;
    end if;
    insert into public.contest_winners
      (contest_id, organization_id, rank, entry_id, customer_id, total, reward_claim_id, reward_note)
    values (p_contest, v_c.organization_id, v_prize.rank, v_winner.entry_id,
            v_winner.customer_id, v_winner.total, v_claim, v_note);
  end loop;

  perform public.engage_emit_event(
    v_c.organization_id, 'contest.results_published', 'contest', p_contest, null, null, null,
    jsonb_build_object('name', v_c.name,
      'winners', (select count(*) from public.contest_winners w where w.contest_id = p_contest))
  );
end
$$;

-- ---------------------------------------------------------------------------
-- Player functions (engage_app; the caller is the signed-in customer)
-- ---------------------------------------------------------------------------

-- Submits a text entry while entries are open, within the per-person limit.
create or replace function public.engage_submit_contest_entry(
  p_contest uuid, p_title text, p_caption text
) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_c        public.contests%rowtype;
  v_customer uuid;
  v_today    date;
  v_count    integer;
  v_id       uuid;
begin
  select * into v_c from public.contests c where c.id = p_contest;
  if not found or v_c.status = 'draft' then
    raise exception 'CONTEST_NOT_FOUND: That contest no longer exists.' using errcode = 'P0001';
  end if;
  v_customer := public.engage_challenge_customer(v_c.organization_id);
  v_today := public.engage_challenge_today(v_c.organization_id);
  if v_c.status <> 'live' or v_today < v_c.entry_opens_at or v_today > v_c.entry_closes_at then
    raise exception 'ENTRIES_CLOSED: This contest isn''t taking entries right now.'
      using errcode = 'P0001';
  end if;
  if v_c.kind = 'photo' then
    raise exception 'PHOTO_UPLOADS_NOT_AVAILABLE: Photo entries need uploads, which aren''t available yet.'
      using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('contest-entry:' || p_contest || ':' || v_customer));
  select count(*) into v_count from public.contest_entries e
  where e.contest_id = p_contest and e.customer_id = v_customer;
  if v_count >= v_c.max_entries then
    raise exception 'ENTRY_LIMIT: You''ve already sent % %.', v_count,
      case when v_count = 1 then 'entry' else 'entries' end
      using errcode = 'P0001';
  end if;
  if coalesce(char_length(trim(p_title)), 0) not between 3 and 80 then
    raise exception 'INVALID_ENTRY: Give your entry a title of 3 to 80 characters.'
      using errcode = 'P0001';
  end if;
  if char_length(coalesce(p_caption, '')) > 500 then
    raise exception 'INVALID_ENTRY: Keep the caption under 500 characters.' using errcode = 'P0001';
  end if;
  insert into public.contest_entries (organization_id, contest_id, customer_id, title, caption)
  values (v_c.organization_id, p_contest, v_customer, trim(p_title), coalesce(trim(p_caption), ''))
  returning id into v_id;
  perform public.engage_emit_event(
    v_c.organization_id, 'contest.entry_submitted', 'contest_entry', v_id, v_customer, null, null,
    jsonb_build_object('contestId', p_contest)
  );
  return v_id;
end
$$;

-- Contests taking entries or with published results, with the caller's entries and the
-- winners (masked names). Drafts never appear.
create or replace function public.engage_my_contests(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer uuid := public.engage_challenge_customer(p_org);
  v_today    date := public.engage_challenge_today(p_org);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'kind', c.kind, 'description', c.description,
      'rules', c.rules, 'status', public.engage_contest_display_status(c),
      'entryOpensAt', c.entry_opens_at, 'entryClosesAt', c.entry_closes_at,
      'maxEntriesPerPerson', c.max_entries,
      'prizes', coalesce((select jsonb_agg(jsonb_build_object(
          'rank', p.rank, 'label', coalesce(nullif(p.label, ''), r.name)) order by p.rank)
        from public.contest_prizes p
        left join public.rewards r on r.organization_id = p.organization_id and r.id = p.reward_id
        where p.contest_id = c.id), '[]'::jsonb),
      'myEntries', coalesce((select jsonb_agg(jsonb_build_object(
          'id', e.id, 'title', e.title, 'caption', e.caption, 'submittedAt', e.submitted_at,
          'moderation', e.moderation, 'rejectReason', e.reject_reason) order by e.submitted_at)
        from public.contest_entries e
        where e.contest_id = c.id and e.customer_id = v_customer), '[]'::jsonb),
      'winners', case when c.status = 'published' then coalesce((
          select jsonb_agg(jsonb_build_object(
            'rank', w.rank, 'title', e.title, 'total', w.total,
            'name', public.engage_mask_name(cu.display_name),
            'isYou', w.customer_id = v_customer) order by w.rank)
          from public.contest_winners w
          join public.contest_entries e on e.id = w.entry_id
          join public.customers cu on cu.organization_id = w.organization_id and cu.id = w.customer_id
          where w.contest_id = c.id), '[]'::jsonb) else null end
    ) order by c.entry_closes_at desc)
    from public.contests c
    where c.organization_id = p_org and c.status <> 'draft'
      and (c.status = 'published' or c.entry_closes_at >= v_today - 30)
  ), '[]'::jsonb);
end
$$;

-- ---------------------------------------------------------------------------
-- Gamification: contest entries may now earn XP
-- ---------------------------------------------------------------------------

create or replace function public.engage_save_game_settings(
  p_levels jsonb, p_rules jsonb, p_daily_cap integer
) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org     uuid := public.engage_current_org_id();
  v_n       integer;
  v_item    jsonb;
  v_pos     integer := 0;
  v_id      uuid;
  v_prev    integer := -1;
  v_names   text[] := '{}';
  v_keep    uuid[] := '{}';
  v_perk    uuid;
  v_player  record;
begin
  if v_org is null or not public.engage_has_org_permission(v_org, 'campaigns.manage') then
    raise exception 'You don''t have permission to change the levels' using errcode = '42501';
  end if;
  if not public.engage_game_rules_valid(p_rules) then
    raise exception 'INVALID_XP_RULES: Each activity earns between 0 and 1000 XP.' using errcode = 'P0001';
  end if;
  if (p_rules ->> 'checkpoint')::int > 0 or (p_rules ->> 'hunt_completed')::int > 0 then
    raise exception 'XP_SOURCE_NOT_AVAILABLE: Treasure hunts aren''t recorded yet, so they can''t earn XP.'
      using errcode = 'P0001';
  end if;
  if (select bool_and((p_rules ->> k)::int = 0) from jsonb_object_keys(p_rules) k) then
    raise exception 'INVALID_XP_RULES: At least one activity must earn XP.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_levels) <> 'array' then
    raise exception 'INVALID_LEVELS: Levels must be a list.' using errcode = 'P0001';
  end if;
  v_n := jsonb_array_length(p_levels);
  if v_n < 2 or v_n > 10 then
    raise exception 'INVALID_LEVELS: Have between 2 and 10 levels.' using errcode = 'P0001';
  end if;

  insert into public.game_settings (organization_id, xp_rules, daily_cap, updated_by)
  values (v_org, p_rules, p_daily_cap, public.engage_current_user_id())
  on conflict (organization_id) do update
  set xp_rules = excluded.xp_rules, daily_cap = excluded.daily_cap,
      updated_by = excluded.updated_by;

  for v_item in select value from jsonb_array_elements(p_levels) loop
    if (v_item ->> 'xp') is null or (v_item ->> 'xp')::int <= v_prev then
      raise exception 'INVALID_LEVELS: Each level needs more XP than the one before.'
        using errcode = 'P0001';
    end if;
    if lower(v_item ->> 'name') = any (v_names) then
      raise exception 'INVALID_LEVELS: Two levels are called %.', v_item ->> 'name'
        using errcode = 'P0001';
    end if;
    v_names := v_names || lower(v_item ->> 'name');
    v_prev := (v_item ->> 'xp')::int;
    v_perk := nullif(v_item ->> 'perkRewardId', '')::uuid;
    if v_perk is not null and not exists (
      select 1 from public.rewards r where r.organization_id = v_org and r.id = v_perk
    ) then
      raise exception 'UNKNOWN_REWARD: The perk for % no longer exists.', v_item ->> 'name'
        using errcode = 'P0001';
    end if;
    v_id := nullif(v_item ->> 'id', '')::uuid;
    if v_id is not null then
      update public.game_levels l
      set position = v_pos, name = v_item ->> 'name', xp = (v_item ->> 'xp')::int,
          perk_reward_id = v_perk
      where l.organization_id = v_org and l.id = v_id;
      if not found then
        raise exception 'UNKNOWN_LEVEL: A level was removed by someone else. Reload and try again.'
          using errcode = 'P0001';
      end if;
    else
      insert into public.game_levels (organization_id, position, name, xp, perk_reward_id)
      values (v_org, v_pos, v_item ->> 'name', (v_item ->> 'xp')::int, v_perk)
      returning id into v_id;
    end if;
    v_keep := v_keep || v_id;
    v_pos := v_pos + 1;
  end loop;

  delete from public.game_levels l where l.organization_id = v_org and l.id <> all (v_keep);
  set constraints public.game_levels_position_key immediate;

  for v_player in
    select gp.customer_id, gp.xp from public.game_players gp
    where gp.organization_id = v_org and gp.xp > 0
    order by gp.customer_id
  loop
    perform public.engage_game_unlock_levels(v_org, v_player.customer_id, v_player.xp);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Grants and row-level security
-- ---------------------------------------------------------------------------

revoke all on public.contests, public.contest_judges, public.contest_prizes,
  public.contest_entries, public.contest_scores, public.contest_winners
  from public, anon, authenticated;

grant select, insert on public.contests to engage_app;
grant update (name, kind, description, rules, status, entry_opens_at, entry_closes_at,
              judging_ends_at, max_entries, criteria, published_at, entries_closed_at)
  on public.contests to engage_app;
grant select, insert, delete on public.contest_judges, public.contest_prizes to engage_app;
grant select on public.contest_entries, public.contest_scores, public.contest_winners to engage_app;

alter table public.contests enable row level security;
alter table public.contest_judges enable row level security;
alter table public.contest_prizes enable row level security;
alter table public.contest_entries enable row level security;
alter table public.contest_scores enable row level security;
alter table public.contest_winners enable row level security;

create policy contests_select on public.contests for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy contests_insert on public.contests for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and status = 'draft');
-- Publishing results goes through engage_publish_contest_results.
create policy contests_update on public.contests for update to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage'))
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and status <> 'published');

create policy contest_judges_select on public.contest_judges for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy contest_judges_insert on public.contest_judges for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and public.engage_contest_editable(contest_id)
    and exists (select 1 from public.org_members m
                where m.organization_id = contest_judges.organization_id
                  and m.user_id = contest_judges.user_id and m.status = 'active'));
create policy contest_judges_delete on public.contest_judges for delete to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and public.engage_contest_editable(contest_id));

create policy contest_prizes_select on public.contest_prizes for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy contest_prizes_insert on public.contest_prizes for insert to engage_app
  with check (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and public.engage_contest_editable(contest_id));
create policy contest_prizes_delete on public.contest_prizes for delete to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.manage')
    and public.engage_contest_editable(contest_id));

create policy contest_entries_select on public.contest_entries for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy contest_scores_select on public.contest_scores for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));
create policy contest_winners_select on public.contest_winners for select to engage_app
  using (public.engage_is_current_org(organization_id)
    and public.engage_has_org_permission(organization_id, 'campaigns.read'));

revoke execute on function
  public.engage_contest_criteria_valid(jsonb),
  public.engage_contest_display_status(public.contests),
  public.engage_contest_guard(),
  public.engage_contest_editable(uuid),
  public.engage_contest_totals(uuid),
  public.engage_contest_results(uuid),
  public.engage_moderate_contest_entry(uuid, text, text),
  public.engage_score_contest_entry(uuid, jsonb, text),
  public.engage_publish_contest_results(uuid),
  public.engage_submit_contest_entry(uuid, text, text),
  public.engage_my_contests(uuid)
from public, anon, authenticated;

grant execute on function
  public.engage_contest_criteria_valid(jsonb),
  public.engage_contest_display_status(public.contests),
  public.engage_contest_editable(uuid),
  public.engage_contest_results(uuid),
  public.engage_moderate_contest_entry(uuid, text, text),
  public.engage_score_contest_entry(uuid, jsonb, text),
  public.engage_publish_contest_results(uuid),
  public.engage_submit_contest_entry(uuid, text, text),
  public.engage_my_contests(uuid)
to engage_app;
