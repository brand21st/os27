# Database

Postgres 15 on InsForge. The SQL in `insforge/migrations` is the source of truth;
`packages/database` holds matching Drizzle definitions, and a test fails if they drift.

## Roles

| Role                    | Login | Bypasses RLS    | Used by                                                                                                          |
| ----------------------- | ----- | --------------- | ---------------------------------------------------------------------------------------------------------------- |
| `postgres`              | yes   | yes (superuser) | Nobody at runtime. Only `pnpm db:provision`.                                                                     |
| `project_admin`         | yes   | yes             | InsForge migrations (`pnpm db:migrate`).                                                                         |
| `engage_app`            | no    | no              | Group role. Holds every table grant and is the target of every policy.                                           |
| `engage_api`            | yes   | no              | The API. Inherits `engage_app`. 40 connections max, 15 s statement timeout.                                      |
| `engage_worker`         | yes   | no              | `apps/worker`. Not in `engage_app`: no table access, only EXECUTE on the worker functions. 10 connections, 60 s. |
| `anon`, `authenticated` | —     | no              | InsForge's PostgREST roles. They have **no** access to Engage tables; all business access goes through the API.  |

The API refuses to start in production if `DATABASE_URL` connects as a role that bypasses RLS.

## Tenant context

Every tenant-scoped query runs inside `withTenant(db, { userId, organizationId }, fn)`.
It opens a transaction and sets `app.user_id`, `app.org_id` and `request.jwt.claims`
transaction-locally, so a pooled connection never carries one request's identity into another.
Without it, policies see no user and return no rows.

Policies call `SECURITY DEFINER` helpers (`engage_is_org_member`, `engage_has_org_permission`,
`engage_business_role`, …) with a pinned `search_path`, which avoids policy recursion.
Child tables use composite `(organization_id, id)` foreign keys, so a row can never point at
another organization's parent.

## Tables

- Tenancy: `organizations`, `org_members`, `role_permissions`, `platform_admins`, `businesses`,
  `business_members`, `locations`
- Customers: `customers`, `consents` (append-only history) and the `consent_current` view
- Events and audit: `audit_logs` and `domain_events` (both append-only), `outbox`, `idempotency_keys`
- Access: `invitations` (M3)
- Campaigns (M4): `campaigns`, `campaign_versions` (immutable), `campaign_locations`, `checkpoints`
- QR and visits (M4): `qr_codes`, `qr_scans`, `participations`, `visit_tokens`, `visit_claims`,
  `visits` (append-only)

Organizations are created only through `engage_create_organization(slug, name)`, which also makes
the caller the owner. A trigger stops anyone from removing or demoting the last owner.

## Access rules added in M3

Triggers stop privilege escalation through the API role, even if an API check is missed:

- Only an organization owner can grant, change or remove the `org_owner` role. Admins with
  `members.manage` manage everyone else.
- Only staff with `businesses.manage` can change a business's status. A business owner can edit
  their profile but can't approve or reactivate their own business.
- Membership and business rows can't be moved to another organization or user.

`invitations` holds email invitations to an org role or a business role. Only the SHA-256 of the
token is stored. `engage_accept_invitation(token)` is the only way to join: it checks that the
signed-in user's email matches and is verified in `auth.users`, then adds the membership. It runs
as the migration owner, which is also why the guards above skip it.

`engage_org_member_directory` and `engage_business_member_directory` return names and emails
from `auth.users` to callers allowed to see the roster. The API role can't read `auth.users` itself.

## Campaigns and verified visits (M4)

Every campaign configuration is an immutable row in `campaign_versions`. `campaigns.current_version`
is the latest edit and `published_version` the one participants run under; edits to a live campaign
go live on the next publish. The dashboard status (`scheduled`, `active`, `completed`, …) is derived
from `lifecycle` (`draft`, `published`, `paused`, `archived`) and the campaign window.

A scan is never a visit. Visits are only written by `SECURITY DEFINER` functions, so the checks
and the write are one atomic step:

- **Rotating code** (`rules.verification = rotating_qr`): staff call
  `engage_issue_visit_token(checkpoint, sha256, ttl)` (30–300 s, single use; only the hash is
  stored) and show it on screen. The customer scans it and the API calls
  `engage_verify_visit_with_token(token)`, which locks the token row: of two simultaneous scans,
  exactly one succeeds and the other gets `TOKEN_INVALID`.
- **Staff confirmation** (`merchant_confirm`): the customer scans the checkpoint's printed code,
  `engage_create_visit_claim(code)` opens a pending claim with a 4-digit code (one per customer and
  checkpoint), and staff confirm it with `engage_decide_visit_claim(claim, true)`.

Both go through `engage_record_visit`, which locks the participation (serialising one customer's
concurrent attempts) and enforces: campaign published and within its window, checkpoint, location
and business active, one visit per checkpoint per local day at the location
(`visits_once_per_day_key`), and at most `rules.maxParticipationsPerCustomer` visits per checkpoint.
Errors are raised as `CODE: message` with errcode `P0001`; the API maps them to stable error codes.

`engage_join_campaign` creates the customer record, the participation and a `terms` consent (plus
any marketing consents) in one step. Joins, visits and claim decisions emit domain events and outbox
messages from inside the functions (`participation.created`, `visit.verified`) because customers
can't write those tables under RLS.

`qr_scans` stores no IP address or user agent: the API sends a daily-salted HMAC (`visitor_hash`)
so unique visitors can be counted per day. Scans are recorded only through `engage_resolve_qr`.

Row-level participation and visit data is visible to `campaigns.manage` and `analytics.read`
holders, staff at the location and the customer. Sponsors (`campaigns.read`) see campaigns and
aggregate counts (`engage_campaign_counts`) only. `visit_tokens` and `visit_claims` have no grants
at all.

## Campaign engines

Migration `20261222080000_campaign-engines.sql`. Loyalty campaigns need no new tables: they run
on the visit engine (one visit per location per local day, up to `maxParticipationsPerCustomer`).

- **`campaign_prizes`**: a scan & win or spin & win campaign's prize table. `odds_bp` is the
  chance per play in basis points (1–10000); `quantity` (null = no campaign limit) and `awarded`
  track stock (`awarded <= quantity`). Prizes are never deleted: taking one off sets
  `status = 'removed'`, so past wins still point at it. The API role may insert rows and update
  some columns (`campaigns.manage`), never `awarded`.
- **`instant_win_plays`**: one row per draw. `visit_id` is unique, so each verified visit buys
  exactly one play. A win links the prize and the `reward_claims` row it created.
- **`campaign_coupon_grants`**: which participant got which coupon code. Unique per
  participation and coupon, and per single-use code (`code_id`), so no code goes to two people.

All three are written only by `SECURITY DEFINER` functions (granted to `engage_app`):

- `engage_play_instant_win(campaign)` locks the caller's participation (one draw at a time per
  person), takes the oldest unplayed verified visit (`NO_PLAYS_LEFT`), rolls 0–9999 and walks the
  active prizes in order. The chosen prize and its reward are locked and re-checked (prize
  quantity, reward status, stock and dates); a prize that has run out is a loss. A win inserts a
  `claimed` reward claim with no points spent, bumps `rewards.inventory_used` and
  `campaign_prizes.awarded`, and redeems `points` rewards at once. Lock order: participation,
  prize, reward.
- `engage_my_instant_win(campaign)` returns plays left, prize labels and the last 50 plays.
- `engage_campaign_coupons(campaign)` locks the participation and, for each linked active coupon
  the caller doesn't have yet, grants the shared code or the oldest unused single-use code
  (`for update skip locked`, so concurrent callers take different codes). Redemption is
  unchanged (`engage_redeem_coupon`). Single-use codes are shared with the Coupons page's export:
  a code handed out by hand can also be granted here.

`engage_live_participation(campaign, types)` (private) is the shared check: campaign published,
in its window and of the right type (`WRONG_CAMPAIGN_TYPE`), and the caller joined
(`NOT_JOINED`). Reads: prizes and plays need `campaigns.read`; grants need `rewards.read`.

## Points and rewards (M5)

**Points.** Each customer has one `point_wallets` row per organization. The balance changes only
through the private `engage_post_points`, which locks the wallet row, refuses to go below zero
(`INSUFFICIENT_POINTS`) and appends an immutable `point_ledger` row with `balance_after`. Every
posting carries an idempotency key unique per organization (`visit:<id>`, `claim:<id>`,
`refund:<id>`, `adjust:<request id>`), so retries never pay out twice. The API role can only read
both tables. A trigger on `visits` posts each verified visit's points (`checkpoint_verified`).
Staff with `rewards.manage` can adjust a balance with `engage_adjust_points` (audited).

**Rule engine (MVP).** A reward's `eligibility` is `{ match: all|any, rules[] }`, evaluated by
`engage_evaluate_eligibility` from a closed list: `points_balance`, `verified_visits` (optional
`days` window), `unique_businesses` and `campaign_joined`. Any other condition never passes, and
the API refuses to save it (`CONDITION_NOT_AVAILABLE`). The action is "may claim"; points come
from checkpoints. Configuration never runs code.

**Claims.** `engage_claim_reward(reward, token_hash)` locks the reward row, so concurrent claims
queue: stock (`inventory_total`, null = unlimited, against `inventory_used`) can't be oversold and
`per_customer_limit` holds. It checks status and the `valid_from`/`valid_until` window (UTC days),
eligibility and the limit, inserts the claim with a 6-character staff code, spends the points in
the same transaction and emits `reward.claimed`. `points` rewards are redeemed at once and post
their `points_amount`. Lock order is always reward, then wallet.

**Redemption.** The customer shows a token (only its SHA-256 is stored; they can rotate it with
`engage_rotate_claim_token`) or reads out the staff code. `engage_redeem_reward(token, code,
location)` locks the claim: of two simultaneous redemptions one wins and the other gets
`ALREADY_REDEEMED`. Staff need `redemptions.verify` or an active role at the business that owns
the location (`LOCATION_NOT_ALLOWED`); pickup rewards must name a location and, when
`reward_locations` has rows, one of those. `engage_cancel_reward_claim` (`rewards.manage`)
refunds the points (`claim_refund`) and returns the stock.

**Access.** `rewards` and `reward_locations` are readable with `rewards.read` (new; granted to
`org_owner`, `org_admin`, `festival_admin`) or `rewards.manage`; writes need `rewards.manage`.
The API role can't write `inventory_used` or `organization_id` (column grants). Claims, wallets
and the ledger are readable by reward readers and by the customer themself; customers normally go
through `engage_my_wallets`, `engage_my_ledger`, `engage_my_reward_claims` and
`engage_campaign_rewards`. Lists show masked names only (`engage_customer_label`,
`engage_staff_label`).

**Known simplifications.** Claims are confirmed immediately, so `reserved` is always 0. Expired
claims keep their stock (cancel them to release it). Points don't expire yet (`expiry` is
reserved in the ledger reasons).

## Events, worker and analytics (M6)

**Tables.** `processed_events (consumer, event_id)` records which consumer has applied which
event. `failed_jobs` holds dead letters from the relay and the consumers. `campaign_daily_stats`
and `org_daily_stats` are the aggregates; `analytics_channels` holds each organization's secret
realtime channel key. Only the two stats tables are granted to `engage_app` (SELECT, with RLS:
the current organization and `engage_can_read_stats`, i.e. `analytics.read` or
`analytics.aggregate.read`). The other three have RLS on and no grants; they are reached only
through functions.

**Worker functions** (granted to `engage_worker` only): `engage_outbox_claim`,
`engage_outbox_mark_published`, `engage_outbox_mark_retry`, `engage_record_failed_job`,
`engage_consume_analytics`, `engage_refresh_recent_stats` and `engage_rebuild_stats`.
**API functions** (granted to `engage_app`): `engage_can_read_stats`, `engage_analytics_channel`,
`engage_campaign_timezone`, `engage_org_timezone`, `engage_list_failed_jobs` and
`engage_replay_failed_job` (the last two check `engage_is_platform_admin`). Recomputing a day and
publishing to realtime (`engage_refresh_campaign_day`, `engage_refresh_org_day`,
`engage_publish_stats`) are private.

**Aggregates are recomputed**, not incremented: each refresh rebuilds one (campaign, day) or
(organization, day) row from the source tables, so running it twice is harmless. The migration
also inserts the `analytics:%` pattern into `realtime.channels`. The relay, retries and replay
are described in [EVENTS.md](EVENTS.md).

## Campaign flows (journey builder)

Migration `20261207120000_campaign-flows.sql`. Design and node catalogue: [CAMPAIGN_FLOWS.md](CAMPAIGN_FLOWS.md).

**Tables.** `campaign_flows` (one editable draft per campaign: `graph`, optimistic `revision`,
`published_version`), `campaign_flow_versions` (immutable published copies; a trigger rejects
updates and deletes with `FLOW_VERSION_IMMUTABLE`), `flow_runs` (one journey per participation,
pinned to the version it started on), `flow_run_steps` (append-only step log),
`flow_run_events` (which events each run has consumed) and `customer_tags`.

**Access.** `engage_app` may read flows and versions of campaigns it can see, and write them with
`campaigns.manage` (only the `graph`, `revision`, `published_version` and `updated_by` columns;
`published_version` only moves forward to a version that exists). Runs and steps are readable with
`campaigns.manage` or `analytics.read`; customers can read their own tags. Nothing grants writes
on runs, steps or tags to `engage_app` or `engage_api`.

**Worker functions** (granted to `engage_worker` only): `engage_flow_event_context`,
`engage_flow_run_json`, `engage_flow_claim_due`, `engage_flow_apply`,
`engage_flow_mark_processed` and `engage_flow_record_error`. `engage_flow_apply` accepts a closed
list of effects (`award_points`, `add_tag`, `track_conversion`, `goal_reached`); points go through
`engage_post_points` with the key `flow:<run>:<node>`, so a replayed step never pays twice.

**Phase 3** (`20261208090000_flows-phase3.sql`). `flow_reward_grants` records each reward-unlock
step a run passed (`unlocked` with its `claim_id`, or `unavailable` with a reason); readable with
`campaigns.manage` or `analytics.read`. `engage_flow_apply` gains the `unlock_reward` effect, which
calls the private `engage_flow_unlock_reward` (no grants to any role). `engage_flow_run_json` adds
the `consents` fact. `engage_my_flow_journey(campaign)` (granted to `engage_app`) returns only the
caller's own run, pinned graph, step log and grants.

**Phase 4** (`20261208120000_flows-phase4.sql`). `flow_messages` holds one row per run and message step: channel, status (`queued`, `sending`, `sent`, `failed`, or `skipped` with a `skip_reason`), content, attempts, backoff and lease times, provider and provider id, and the SHA-256 of the unsubscribe token. No address is stored. Readable with `campaigns.manage` or `analytics.read`. `engage_flow_apply` gains the `send_message` effect (private `engage_flow_enqueue_message`, which checks consent, opt-out, contact details and customer status via `engage_flow_message_block`). `engage_flow_claim_messages(limit, lease)` and `engage_flow_message_result(…)` are granted to `engage_worker` only; the claim re-checks the block reason and returns the address for that send. `engage_unsubscribe(token)` and `engage_flow_insights(campaign)` (aggregate counts; null for roles without `campaigns.manage`, `analytics.read` or `analytics.aggregate.read`) are granted to `engage_app`.

**Phase 5** (`20261209090000_flows-phase5.sql`). `customer_segments` holds named rule sets (`definition` jsonb, checked for shape; `status` active or archived; active names unique per organization, case-insensitive). Readable with `customers.read` or `campaigns.manage`, writable with `customers.manage`. Private `engage_customer_profile(org, customer)` builds what rules look at (points, org-wide verified visits, campaigns joined, tags, granted consents, last join or visit); `engage_segment_matches(definition, profile, now)` mirrors `segmentMatches` in `@engage/flows`. `engage_segment_preview(org, definition)` and `engage_segment_sizes(org)` return counts only and are granted to `engage_app`. `engage_flow_run_json` adds `customerId` and `segments` to the run's facts. `engage_flow_insights` adds `variants` (A/B paths taken and completed). `engage_flow_segment_insights(campaign)` returns journeys and completions per active segment, suppressing groups under five; same readers as the insights. `flow_recommendations` stores AI recommendations with their evidence, metrics, analysis period, flow version, model and decision; readable with `campaigns.manage` or `analytics.read`, insertable with `campaigns.manage`, and only `status`, `decided_by` and `decided_at` can be updated (`applied`/`dismissed` require `decided_at`).

**Phase 6** (`20261210090000_flows-phase6.sql`). `customer_segments.kind` is `rules` or `managed` (managed segments have `definition = '{}'`); `customer_segment_members` holds managed members (PK segment + customer, the run that added them; readable with `customers.read`). `engage_customer_segment_ids(org, customer)` combines rule matches and managed memberships and feeds `engage_flow_run_json`, `engage_segment_sizes` and `engage_flow_segment_insights`. `engage_flow_apply` handles the `change_segment` effect (active managed segments of the org only) and `request_ai`. `push_subscriptions` stores browser subscriptions (https endpoint, keys, revoke reason `user`/`unsubscribe`/`gone`; unique per org and endpoint) with no direct access for any role: `engage_push_subscribe`, `engage_push_unsubscribe` and `engage_my_push_subscriptions` (for `engage_app`) and `engage_push_gone` (for `engage_worker`) are the only ways in. `flow_messages.channel` allows `push`; its recipient is a JSON list of up to five active subscriptions, and `engage_unsubscribe` revokes the customer's subscriptions for a push token. `flow_ai_decisions` records each AI step request (options, status `queued`/`working`/`decided`/`fallback`/`expired`, choice, reason, model, fallback reason; unique per run and node; readable with `campaigns.manage` or `analytics.read`); the worker uses `engage_flow_claim_ai` (lease, attempts, per-org hourly cap) and `engage_flow_ai_result`, which emits `flow.ai_decided`. `engage_flow_insights` adds `ai` (per option: entered, completed, chosen by the AI).

**Phase 7** (`20261211090000_flows-phase7.sql`). `flow_ai_decisions.step` also allows `segmentation` and `recommendation`, and `engage_flow_request_ai` accepts them. `engage_flow_ai_option_context(request)` (for `engage_worker` only, leased requests only) returns per option the segment or campaign name, whether it is usable (active managed segment; published, not ended campaign of the same organization) and whether the customer is already a member or already joined. `engage_flow_insights` counts the new AI steps in `ai`.

**Phase 8** (`20261212090000_flows-phase8.sql`). `campaign_flows` gains `schedule_fired_version` (written only by `engage_flow_fire_schedules`) and `webhook_key_hash` (SHA-256 hex), `webhook_key_hint` (last four characters) and `webhook_key_created_at`, which `engage_app` may update under the existing update policy. `engage_flow_event_context` no longer creates runs: it returns `start` (the live version and graph) when the event's customer is an active participant without a run, and the worker opens the run with `engage_flow_open_run(event, version)` (worker only) once the trigger accepts the event. Private `engage_flow_live_trigger(org, campaign)` returns the live flow's trigger node; private `engage_flow_emit_starts` emits one start event per participant without a run or pending start (key `type:participation`, at most 20,000). `engage_flow_start_manually(campaign, segment)` (for `engage_app`; checks the current organization and `campaigns.manage`) and `engage_flow_webhook(campaign, key hash, kind, customer, email, amount, currency, order)` (for `engage_app`; the key hash is the proof) emit `flow.manual_start`, `flow.webhook` and `purchase.recorded` (keyed per order). `engage_flow_fire_schedules(limit)` (worker only) emits `flow.scheduled_start` once per published version.

**Phase 9** (`20261213090000_flows-phase9.sql`). New table `flow_codes` (one code per run and step, unique per organization, `^([A-Z0-9]{1,8}-)?[A-HJ-NP-Z2-9]{8}$`; `engage_app` may read it under the same policy as `flow_reward_grants`), filled only by the private `engage_flow_generate_code`. `flow_reward_grants.reason` also allows `wrong_type`. `engage_flow_unlock_reward` gains an overload with `p_types text[]` (the 6-argument form calls it with null), and `engage_flow_webhook` gains `p_coupon` (the 8-argument form calls it with null): purchases are recorded whatever the live trigger, and a coupon code redeems the customer's open `discount_coupon` or `sponsor` claim when the amount meets `min_spend`. `engage_flow_run_json` adds the facts `purchases` and `rewardClaims`; `engage_flow_apply` handles `generate_code`, `track_revenue` (`flow.revenue` events, keyed per run and step) and fills `{{code}}` when queueing a message; `engage_flow_event_context` routes `reward.redeemed` (recorded without a campaign) to the journey that issued the claim; `engage_flow_insights` adds `codes`, `revenue` and `redeemed` per reward step; `engage_my_flow_journey` adds the participant's `codes`.

**Phase 10** (`20261214090000_flows-phase10.sql`). New tables: `customer_attributes` (profile fields per customer, key `^[a-z][a-z0-9_]{0,39}$`, one-line values up to 100 characters, at most 50 per customer; `engage_app` may read them with `customers.read`), `flow_signing_secrets` (one `whsec_` secret per campaign; row-level security on with no policy and no table privileges, so only the definer functions `engage_flow_signing_secret` and `engage_flow_rotate_signing_secret` touch it) and `flow_webhook_requests` (one outgoing call per run and step: url, event, payload, status `queued`/`sending`/`delivered`/`failed`/`expired`, attempts, next attempt, response status, last error; `engage_app` may read it with `campaigns.manage` or `analytics.read`). Private functions `engage_flow_update_customer` and `engage_flow_request_webhook`; worker functions `engage_flow_claim_webhooks` (leases due requests, returns the secret and payload, expires requests whose run moved on) and `engage_flow_webhook_result` (retries 408/425/429/5xx and network errors up to 3 attempts, otherwise finishes and emits `flow.webhook_done`). `engage_flow_run_json` adds the facts `attributes` and `completedCampaigns`; `engage_flow_apply` handles `track_engagement` (`flow.engagement`), `call_webhook` and `update_customer`; `engage_flow_event_context` also routes `flow_run.completed` to the customer's waiting journeys in other campaigns; `engage_flow_insights` adds `engagement` and `webhooks`.

**Phase 11** (`20261215090000_flows-phase11.sql`). New table `flow_form_responses` (one answer set per participation and form step: answers, `tally` of closed answers, port, score and total, flow version; `engage_app` may read it with `customers.read`). Functions `engage_flow_submit_form` (checks the journey waits at that step on that version and hasn't timed out, records the response, saves name, phone and profile fields, emits `flow.form_answered` or `flow.form_submitted`; returns `recorded`, `duplicate`, `not_joined` or `not_open`) and `engage_flow_link_click` (emits `flow.link_clicked`, returns the link step's url), both granted to `engage_app` for the caller's own participation; private helpers `engage_flow_my_participation` and `engage_flow_emit`. `engage_flow_run_json` adds the `contact` facts; `engage_my_flow_journey` adds the version, the caller's responses and a `not_started` view; `engage_flow_insights` adds `forms` and `linkClicks`.

**Phase 12** (`20261216090000_flows-phase12.sql`). New tables `flow_game_plays` (one play per participation and game step: prize id and name, or none, and the port) and `flow_location_checks` (one check per participation and step: `near`/`far` and the distance to the nearest checkpoint rounded to 10 m; the position is never stored); `engage_app` may read both with `customers.read`. Functions `engage_flow_play_game` (checks the journey waits at the step, enforces each prize's stock under an advisory lock per step, records the play and emits `flow.game_played`) and `engage_flow_check_location` (computes the distance to the step's checkpoints from `locations.latitude/longitude`, records the result and emits `flow.location_checked`; a far check isn't recorded when the step lets people try again), both granted to `engage_app` for the caller's own participation; private helper `engage_flow_open_step`. `engage_my_flow_journey` adds each step's port; `engage_flow_insights` adds `games` and `locations`.

**Phase 13** (`20261217090000_flows-phase13.sql`). New tables `flow_otp_codes` (per participation and step: E.164 number, template, salt and SHA-256 hash of the code, the plain code only until the worker claims it, status, attempts, expiry and delivery outcome; one pending code at a time), `flow_contest_entries` (one entry per participation and step, `shortlisted`, `place` `place1`-`place5`, who judged it), `flow_contest_results` (one announcement per campaign and step), `flow_referral_codes` (one 12-hex code per participation and step) and `flow_referrals` (each friend counted once). `engage_app` can't read OTP or referral codes; it reads entries and referrals with `customers.read` and announcements with `campaigns.read`. Participant functions `engage_flow_otp_request` (3 codes per step, a minute apart), `engage_flow_otp_verify` (saves the verified number on the customer, emits `flow.otp_checked`), `engage_flow_contest_enter`, `engage_flow_referral_link` and `engage_flow_referral_credit` (only within 10 minutes of the friend joining, never self) are granted to `engage_app` for the caller's own participation; organiser functions `engage_flow_contest_judge` and `engage_flow_contest_announce` check `campaigns.manage` (and `customers.read` to judge). `engage_flow_claim_otps` (clears each plain code as it hands it out, and forgets unusable ones) and `engage_flow_otp_delivered` are granted to `engage_worker`. `engage_flow_insights` adds `otp`, `contests` and `referrals`.

## Sign-in sessions

`user_sessions` (migration `20261220120000_user-sessions`) has one row per device sign-in:
user agent, IP, `created_at`, `last_seen_at`, and `ended_at` + `end_reason`
(`signed_out`, `revoked`, `revoked_others`). Row-level security limits every read and write to
the signed-in user's own rows (`engage_current_user_id()`); a session can be ended but never
reopened, and the API role can only update `last_seen_at`, `ended_at` and `end_reason`.
InsForge's `anon` and `authenticated` roles have no access. How the API uses it is in
[API.md](API.md#sign-in-sessions).

## Writing migrations

- Additive only on the production database (decision D5).
- InsForge rejects any migration whose text contains `set_config`, even in a comment, and also
  rejects transaction statements, role management, and top-level `SET role/search_path`. The local test
  setup applies the same checks, so a bad migration fails in `pnpm test` first.
- New tables: `enable row level security`, revoke from `public, anon, authenticated`, grant exact
  privileges to `engage_app`, write policies `to engage_app`, add the Drizzle definition, then add
  isolation tests.
