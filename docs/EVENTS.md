# Events, worker and analytics (M6)

How domain events leave the database, reach consumers, and become the numbers on the dashboard.

## Flow

1. A database function changes state and calls the private `engage_emit_event`, which writes a
   `domain_events` row and an `outbox` row **in the same transaction**. If the change rolls back,
   so does the event.
2. The worker's **outbox relay** (`apps/worker/src/relay.ts`) leases pending rows with
   `engage_outbox_claim(limit, lease_seconds)` (`FOR UPDATE SKIP LOCKED`, so several workers can
   run at once). Leasing bumps `attempts` and hides the row for the lease.
3. For each consumer that listens to the row's topic, the relay adds a BullMQ job to
   `events.<consumer>` with job id `<consumer>-<outbox id>-<attempt>`. Only when every job is
   stored does it call `engage_outbox_mark_published`.
4. If Redis refuses, `engage_outbox_mark_retry` backs the row off (2^attempts seconds, at most an
   hour). After `RELAY_MAX_ATTEMPTS` the row becomes `dead` and a `failed_jobs` row
   (consumer `relay`) is written.
5. Each consumer runs on its own queue, so a slow or broken one never holds up the others. A job
   is retried `JOB_ATTEMPTS` times with exponential backoff. After the last attempt the worker
   records it with `engage_record_failed_job` and copies it to the `dead-letter` queue.

Delivery is **at least once**: a relay that dies mid-batch leaves the lease to expire and another
relay sends the row again. Consumers make that safe.

## Idempotent consumers

A consumer's database function inserts `(consumer, event_id)` into `processed_events` in the
same transaction as its work. If the row already exists it does nothing and returns `false`.
There are two consumers:

- `analytics` (`engage_consume_analytics`), for `participation.created`, `visit.verified`,
  `reward.claimed`, `reward.redeemed` and `reward_claim.cancelled`.
- `flows` (the campaign journey engine, [CAMPAIGN_FLOWS.md](CAMPAIGN_FLOWS.md)), for the event
  types the live flow nodes listen to or start on (`defaultRegistry.eventTypes()`:
  `participation.created`, `visit.verified`, `flow.ai_decided`, and since phase 8
  `flow.manual_start`, `flow.scheduled_start`, `flow.webhook` and `purchase.recorded`, and
  since phase 9 `reward.redeemed`, routed to the journey that issued the claim, and since
  phase 10 `flow.webhook_done` and `flow_run.completed`, which also moves the customer's
  journeys in other campaigns that wait at a "Campaign completed" step, and since phase 11
  `flow.form_answered`, `flow.form_submitted` and `flow.link_clicked`, and since phase 12
  `flow.game_played` and `flow.location_checked`, and since phase 13 `flow.otp_checked`,
  `flow.contest_entered`, `flow.contest_result` and `flow.referral_joined`). A
  journey starts only when the live trigger accepts the event, and only for a participant
  without one. The TypeScript interpreter decides each step;
  `engage_flow_apply` writes it atomically, deduplicated per run by `flow_run_events` and per
  consumer by `processed_events`. Flows emit `flow.conversion`, `flow.goal_reached`, `flow.revenue`,
  `flow.engagement` (phase 10, keyed per run and step), `flow_run.completed` and
  `flow_run.failed` through the outbox. `flow.webhook_done` (`{nodeId, ok, status, reason}`) is
  emitted by `engage_flow_webhook_result` when an outgoing webhook call has a final outcome.
  `flow.form_answered` (`{nodeId, port, score, total}`) and `flow.form_submitted` are emitted once
  per participation and step by `engage_flow_submit_form`, and `flow.link_clicked` by
  `engage_flow_link_click` (phase 11). `flow.game_played` (`{nodeId, port}`, the prize id or
  `lost`) is emitted once per participation and step by `engage_flow_play_game`, and
  `flow.location_checked` (`{nodeId, port}`: `near` or `far`, never a position) by
  `engage_flow_check_location` (phase 12). Phase 13: `flow.otp_checked` (`{nodeId, port}`:
  `verified` or `failed`) by `engage_flow_otp_verify`; `flow.contest_entered` (`{nodeId}`) by
  `engage_flow_contest_enter`; `flow.contest_result` (`{nodeId, port}`: a placing or `not_placed`)
  for every entry by `engage_flow_contest_announce`; and `flow.referral_joined` (`{nodeId, count}`,
  for the referrer) by `engage_flow_referral_credit`. None carries a phone number, code or entry text.

Journey timers (delays, check-in deadlines) don't need an event: the maintenance queue runs a
`flow-timers` job every `FLOW_TIMER_MS` (default 15 s) that leases up to `FLOW_TIMER_BATCH` due
runs (`engage_flow_claim_due`, `SKIP LOCKED`) and advances them. Runs of paused or ended
campaigns are left waiting. The same job first fires scheduled journey starts that are due
(`engage_flow_fire_schedules`), which emit `flow.scheduled_start` events for the `flows` consumer.

Adding a consumer: write a `SECURITY DEFINER` function that follows the same pattern, grant it to
`engage_worker` in a migration, and add a `Consumer` to `defaultConsumers` in
`apps/worker/src/consumers.ts`.

## Aggregates

`campaign_daily_stats` (per campaign and local day) and `org_daily_stats` (per organization and
local day) are **recomputed** from the source tables for the affected day, never incremented, so
replaying an event or running the refresh twice gives the same numbers.

- Campaign days use the timezone of the campaign's first location; organization days use the
  organization's first location. Both fall back to UTC.
- QR scans don't emit events, so the `maintenance` queue runs `engage_refresh_recent_stats` every
  `STATS_REFRESH_MS` (today and yesterday for live campaigns).
- `engage_rebuild_stats(org, from, to)` (worker only, at most 400 days) rebuilds a range, for
  example after a backfill.

## Live dashboard

After each refresh the database calls `realtime.publish('analytics:<org>:<key>', 'stats_updated',
payload)`. The payload has the day, the organization's row for that day and, when the event
belongs to a campaign, that campaign's counts. It never contains customer data.

`GET /api/v1/analytics/live` returns the channel name, and only to holders of `analytics.read`.
The 64-hex key (`analytics_channels`) makes the name unguessable: InsForge migrations can't add
row-level security to the `realtime` schema (it belongs to `postgres`), so the name works as a
capability. Anyone who once held `analytics.read` and kept the name can keep listening, which only
exposes daily counts. To close that gap later, either rotate the key (delete the organization's
`analytics_channels` row; the next `GET /analytics/live` makes a new one) or have a project owner
add a policy on `realtime.channels` from the InsForge dashboard that checks the subscriber's
permission. That policy has to use InsForge Realtime's own auth context, not the API's tenant
settings, so write it against the current InsForge Realtime docs.

## Failed jobs and replay

`GET /api/v1/admin/failed-jobs` lists open dead letters; `POST /api/v1/admin/failed-jobs/:id/replay`
(platform admins only) resets the event's outbox row to `pending` and marks the job replayed. The
relay sends it to every consumer again; consumers that already applied it skip it.

## Running the worker

```bash
cp apps/worker/.env.example apps/worker/.env   # engage_worker URL and REDIS_URL
pnpm worker:dev                                # build, then run with .env
```

The worker connects as `engage_worker`, which has no table access and isn't a member of
`engage_app`: it can only run the worker functions. Create it, or set its password, with
`ENGAGE_WORKER_DB_PASSWORD=… DATABASE_ADMIN_URL=… pnpm db:provision`.

Health: `GET :4100/health/live` and `/health/ready` (checks the database and Redis). On
`SIGTERM` it stops the relay, lets running jobs finish (up to `SHUTDOWN_TIMEOUT_MS`) and exits.
All queues share `QUEUE_PREFIX`, so environments can share one Redis.

`pnpm --dir apps/worker test` needs Redis: it uses `REDIS_URL` if set, otherwise it starts
`redis-server` (or Memurai on Windows) on a free port for the run.
