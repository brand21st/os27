# API

Base URL: `/api/v1`. Swagger UI at `/docs` (JSON at `/docs/json`) outside production.

## Calling the API

| Header                           | When                           | What                                                                                                                                                      |
| -------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Authorization: Bearer <token>`  | Every route except `/health/*` | The InsForge access token from the SDK (`accessToken` after sign-in).                                                                                     |
| `X-Organization-Id: <uuid>`      | Organization routes            | The organization the request acts on. Get the list from `GET /organizations`.                                                                             |
| `Idempotency-Key: <8–128 chars>` | Optional on POST               | Makes retries safe. The first response is stored for 24 hours and replayed (`idempotent-replayed: true`). Reusing a key for a different body returns 422. |
| `X-Session-Id: <uuid>`           | After `POST /sessions`         | This device's sign-in session. Ended, revoked, unknown or 30-day-idle sessions get 401 `SESSION_ENDED`. See [Sign-in sessions](#sign-in-sessions).        |

The API accepts only InsForge **user** access tokens: RS256, verified against
`<INSFORGE_URL>/.well-known/jwks.json`, with `role: "authenticated"`. It rejects the anon key,
admin tokens and refresh tokens. Tokens last 15 minutes; an expired one returns
401 `SESSION_EXPIRED`, so refresh the session and retry.

If you name an organization you don't belong to (or one that doesn't exist), you get 404, not 403,
so the API never confirms that someone else's organization exists. The same applies to
businesses, locations and members in other organizations.

## Errors

`{ error: { code, message, details?, requestId } }`. Validation errors carry
`details.issues: [{ path, message }]`. Codes added in M3:

| Code                        | Status | Meaning                                                        |
| --------------------------- | ------ | -------------------------------------------------------------- |
| `UNAUTHENTICATED`           | 401    | No token, or the token isn't valid.                            |
| `SESSION_EXPIRED`           | 401    | Token expired. Refresh and retry.                              |
| `ORGANIZATION_REQUIRED`     | 400    | Missing `X-Organization-Id`.                                   |
| `FORBIDDEN`                 | 403    | Signed in and in the organization, but lacking the permission. |
| `SLUG_TAKEN`                | 409    | Organization or business URL already in use.                   |
| `INVALID_STATUS_TRANSITION` | 409    | e.g. approving a suspended business.                           |
| `INVITATION_INVALID`        | 404    | Unknown, used, revoked or expired invitation.                  |
| `INVITATION_EMAIL_MISMATCH` | 403    | Signed in with a different email than the invitation's.        |
| `EMAIL_NOT_VERIFIED`        | 403    | The invitee must verify their email first.                     |
| `IDEMPOTENCY_KEY_REUSED`    | 422    | Same key, different request.                                   |
| `IDEMPOTENCY_IN_PROGRESS`   | 409    | The first request with this key is still running.              |

## Endpoints (M3)

| Method and path                                              | Who                                                      | Notes                                                                                                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /organizations`                                         | Any user                                                 | Organizations you belong to (as a member or through a business), with your org role.                                                    |
| `POST /organizations`                                        | Any user                                                 | `{ name, slug }`. You become the owner.                                                                                                 |
| `GET /organizations/current`                                 | Members                                                  | Organization plus your `role`, `permissions` and `businessRoles`. Use these to show or hide UI.                                         |
| `PATCH /organizations/current`                               | `org.update`                                             | `{ name }`                                                                                                                              |
| `GET /members`                                               | `members.read`                                           | Name, email, role, status.                                                                                                              |
| `PATCH /members/:id`                                         | `members.manage`                                         | `{ role?, status? }`. Only owners can grant, change or remove the owner role.                                                           |
| `DELETE /members/:id`                                        | `members.manage`                                         | The last owner can't be removed (409).                                                                                                  |
| `GET /invitations`                                           | Invitation managers                                      | `?status=pending\|accepted\|revoked\|all&businessId=`                                                                                   |
| `POST /invitations`                                          | `members.manage`, or a business owner for their business | `{ email, role, businessId? }`. Returns `acceptUrl` once; only a hash is stored. Re-inviting replaces the pending invite.               |
| `POST /invitations/:id/revoke`                               | Invitation managers                                      |                                                                                                                                         |
| `POST /invitations/accept`                                   | The invitee                                              | `{ token }`. No organization header. The signed-in email must match the invitation and be verified.                                     |
| `GET /businesses`                                            | Members; business staff see only theirs                  | `?q&status&category&page&pageSize`, returns `{ items, page, pageSize, total }`. Archived businesses only appear with `status=archived`. |
| `GET /businesses/:id`                                        | Same                                                     | `BusinessSummary` from `apps/web/lib/dashboard/contracts.ts`                                                                            |
| `POST /businesses`                                           | `businesses.manage`                                      | `BusinessInput` payload. Starts `active`.                                                                                               |
| `PATCH /businesses/:id`                                      | `businesses.manage` or the business owner                | Profile fields only.                                                                                                                    |
| `POST /businesses/:id/approve\|suspend\|reactivate\|archive` | `businesses.manage`                                      | pending→active, active/pending→suspended, suspended→active, any→archived.                                                               |
| `GET /businesses/:id/members`                                | Members, or anyone at that business                      |                                                                                                                                         |
| `PATCH`/`DELETE /businesses/:id/members/:memberId`           | `businesses.manage` or the business owner                |                                                                                                                                         |
| `GET /locations`                                             | Members; business staff see theirs                       | `?q&businessId&status`, returns `{ items }` (`LocationSummary`).                                                                        |
| `GET /locations/:id`                                         | Same                                                     |                                                                                                                                         |
| `POST /locations`                                            | `locations.manage` or the business owner                 | `{ businessId, name, address?, latitude?, longitude?, timezone? }`. Coordinates come as a pair.                                         |
| `PATCH /locations/:id`                                       | Same                                                     | Any field, or `{ status: "active" \| "inactive" }`.                                                                                     |

Business and location stats (campaign counts, checkpoints, visit analytics) are still
`0`/`null`/`[]` here; they are filled in with analytics (M6).

Every change writes an audit log row, a domain event and an outbox message in the same
transaction (`business.created`, `business.approved`, `invitation.accepted`, …).

## Campaigns, QR codes and visits (M4)

### Dashboard (organization header)

| Method and path                                                  | Who                                       | Notes                                                                                                                                                                                  |
| ---------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /campaigns`                                                 | `campaigns.read`                          | `?status&q&page&pageSize` → `Page<CampaignSummary>`. Counts are totals for the whole campaign.                                                                                         |
| `GET /campaigns/:id`                                             | `campaigns.read`                          | Summary plus `lifecycle`, `publishedVersion`, `hasUnpublishedChanges` and the current `config`.                                                                                        |
| `POST /campaigns`                                                | `campaigns.manage`                        | `{ config: CampaignConfig, publish }`. Dates given as `YYYY-MM-DD` are whole days in the first location's timezone.                                                                    |
| `PUT /campaigns/:id/config`                                      | `campaigns.manage`                        | Saves a new version. Drafts change at once; live campaigns keep running the published version until the next publish. The type can't change after publishing (`CAMPAIGN_TYPE_LOCKED`). |
| `GET /campaigns/:id/versions`                                    | `campaigns.read`                          | Version history, newest first, with `published` and `current` flags.                                                                                                                   |
| `POST /campaigns/:id/publish\|pause\|resume\|archive\|duplicate` | `campaigns.manage`                        | Publishing again applies saved edits. Publishing creates a checkpoint per location that has none. Duplicate returns the new draft.                                                     |
| `GET`/`POST /campaigns/:id/checkpoints`                          | Members / `campaigns.manage`              | `{ locationId, name, points? }`; the location must be in the campaign.                                                                                                                 |
| `GET /checkpoints`                                               | Members and business staff                | `?locationId&campaignId`. Checkpoints in non-archived campaigns, for staff screens.                                                                                                    |
| `PATCH /checkpoints/:id`                                         | `campaigns.manage`                        | `{ name?, points?, status? }`                                                                                                                                                          |
| `POST /checkpoints/:id/tokens`                                   | `visits.verify` or staff at that business | `{ ttlSeconds? }` (30–300, default 60) → `{ token, expiresAt, verifyUrl }`. Show `verifyUrl` as a QR code and fetch a new token before it expires. Rotating-code campaigns only.       |
| `GET /checkpoints/:id/claims`                                    | Same                                      | Pending staff-confirmation requests with a masked name (`Priya S.`) and 4-digit code.                                                                                                  |
| `POST /visit-claims/:id/confirm\|reject`                         | Same                                      | Confirm records the visit.                                                                                                                                                             |
| `GET /qr-codes`, `GET /qr-codes/:id`                             | Members                                   | `QrCodeSummary`. `?q&type&status&locationId&campaignId`. Stats need `analytics.read` or `qr.manage`, otherwise `null`.                                                                 |
| `GET /qr-codes/:id/analytics`                                    | Members                                   | `?range=7d\|30d\|90d` → `QrAnalytics`, by day in the code's location timezone (UTC otherwise).                                                                                         |
| `POST /qr-codes`                                                 | `qr.manage`                               | Dashboard payload. A checkpoint code also creates its checkpoint.                                                                                                                      |
| `POST /qr-codes/bulk`                                            | `qr.manage`                               | `QrBulkInput`, at most 200 codes.                                                                                                                                                      |
| `PATCH /qr-codes/:id`                                            | `qr.manage`                               | `{ label?, status?, destination? }`. Changing the destination changes where printed copies go.                                                                                         |

Campaigns of type `treasure_hunt`, `digital_passport`, `loyalty`, `coupon`, `scan_and_win` and
`spin_and_win` can be published; other types can only be saved as drafts
(`CAMPAIGN_TYPE_NOT_AVAILABLE`). Only `rotating_qr` and `merchant_confirm` verification is live
(`VERIFICATION_NOT_AVAILABLE`). [Campaign engines](#campaign-engines) lists what each type needs.

### Customers (signed in, no organization header)

| Method and path             | Notes                                                                                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /public/campaigns/:id` | No sign-in. Published or paused campaigns only: branding, window, verification method, checkpoints.                                                                                         |
| `GET /me/campaigns/:id`     | Same, plus `me: { joined, visits[] }`.                                                                                                                                                      |
| `POST /campaigns/:id/join`  | `{ consents?: ["marketing_email" \| "marketing_sms" \| "marketing_whatsapp" \| "analytics"], ref?: <12 hex> }`. Safe to repeat. `ref` (phase 13) credits the friend who invited them, once. |
| `POST /visits/verify`       | `{ token }` from the staff screen (`/v/<token>` in the web app).                                                                                                                            |
| `POST /visit-claims`        | `{ qrCode }` after scanning a checkpoint code. Scanning again returns the same pending request.                                                                                             |
| `GET /visit-claims/:id`     | Poll until `confirmed`, `rejected` or `expired` (10 minutes).                                                                                                                               |

### Short links

Printed codes encode `<SHORT_LINK_BASE_URL>/<code>`; `GET /q/:code` (no `/api` prefix, no sign-in)
records the scan and answers 302. Unknown or disabled codes go to `<WEB_APP_URL>/qr/unavailable`.
Default destinations, which the web app must serve:

| Type       | Destination                       |
| ---------- | --------------------------------- |
| campaign   | `/c/:campaignId`                  |
| business   | `/b/:businessId`                  |
| location   | `/l/:locationId/check-in`         |
| checkpoint | `/c/:campaignId/checkpoint/:code` |
| coupon     | `/c/:campaignId/coupon/:code`     |

Location codes don't verify visits yet; use checkpoint codes.

### Error codes added in M4

| Code                                                                                                                                                     | Status | Meaning                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------- |
| `TOKEN_INVALID`                                                                                                                                          | 410    | Unknown, used or expired staff-screen code.                     |
| `NOT_JOINED`                                                                                                                                             | 409    | Join the campaign first.                                        |
| `ALREADY_VERIFIED_TODAY`                                                                                                                                 | 409    | One visit per checkpoint per day.                               |
| `VISIT_LIMIT`                                                                                                                                            | 409    | `maxParticipationsPerCustomer` reached at this checkpoint.      |
| `CAMPAIGN_NOT_LIVE` / `CAMPAIGN_ENDED`                                                                                                                   | 409    | Paused, not started or over.                                    |
| `CHECKPOINT_INACTIVE`                                                                                                                                    | 409    | Checkpoint, location or business switched off.                  |
| `WRONG_VERIFICATION_METHOD`                                                                                                                              | 409    | e.g. asking for a staff token in a staff-confirmation campaign. |
| `CLAIM_NOT_PENDING`                                                                                                                                      | 409    | Already confirmed, rejected or expired.                         |
| `CONSENT_REQUIRED`                                                                                                                                       | 422    | The campaign needs a marketing consent to join.                 |
| `CAMPAIGN_NOT_FOUND`, `CHECKPOINT_NOT_FOUND`, `CLAIM_NOT_FOUND`                                                                                          | 404    | Includes "exists, but not for you".                             |
| `CAMPAIGN_TYPE_NOT_AVAILABLE`, `VERIFICATION_NOT_AVAILABLE`, `LOCATION_INACTIVE`, `UNKNOWN_LOCATION`, `LOCATION_NOT_IN_CAMPAIGN`, `CAMPAIGN_WINDOW_PAST` | 422    | Publishing or setup problems.                                   |
| `CAMPAIGN_TYPE_LOCKED`, `INVALID_STATUS_TRANSITION`                                                                                                      | 409    |                                                                 |

Events: `campaign.created`, `campaign.config_updated`, `campaign.published`, `campaign.paused`,
`campaign.resumed`, `campaign.archived`, `campaign.duplicated`, `checkpoint.created`,
`checkpoint.updated`, `qr_code.created`, `qr_code.bulk_created`, `qr_code.updated`,
`qr_code.enabled`, `qr_code.disabled`, `participation.created`, `visit.verified`.

## Rewards, points and redemption (M5)

### Dashboard (organization header)

| Method and path                    | Who              | Notes                                                                                                                                |
| ---------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /rewards`                     | `rewards.read`   | `?q&type&status` → `{ items: Reward[] }` with `inventory` counts and `redeemAt` names.                                               |
| `GET /rewards/:id`                 | `rewards.read`   | One `Reward`. Eligibility rules carry `refName` for campaign references.                                                             |
| `POST /rewards`                    | `rewards.manage` | The reward form payload. Created as `draft`. Fields that don't apply to the type are dropped.                                        |
| `PATCH /rewards/:id`               | `rewards.manage` | Same payload. Stock (`total`) can't go below what's claimed or redeemed (`INVENTORY_BELOW_CLAIMED`); the type is fixed once claimed. |
| `POST /rewards/:id/status`         | `rewards.manage` | `{ status }`. Claimed rewards can't return to draft; archived rewards can't change.                                                  |
| `POST /rewards/:id/inventory`      | `rewards.manage` | `{ change, reason }`. Adds or removes stock; never below what's held.                                                                |
| `GET /rewards/eligibility-options` | `rewards.read`   | `{ campaigns, hunts }` for the rule builder.                                                                                         |
| `GET /rewards/claims`              | `rewards.read`   | `?q&status&rewardId&page&pageSize` → `{ items: RewardClaim[], total }`. Customer and staff names are masked.                         |
| `GET /rewards/redemptions`         | `rewards.read`   | `?rewardId&locationId&page&pageSize`; `locationId=online` = redeemed without a location.                                             |
| `POST /rewards/claims/:id/cancel`  | `rewards.manage` | `{ reason }`. Unredeemed claims only; refunds the points and returns the stock.                                                      |
| `GET /points/ledger`               | `rewards.read`   | `?q&reason&customerId&page&pageSize` → `{ items: LedgerEntry[], total }`, newest first.                                              |
| `POST /points/adjustments`         | `rewards.manage` | `{ customerId, delta, note }` → new balance. Audited; never below zero.                                                              |

Eligibility conditions that work today: `points_balance`, `verified_visits` (optional `days`),
`unique_businesses` and `campaign_joined`. Saving `verified_purchases`, `hunt_completed` or
`loyalty_tier` answers `422 CONDITION_NOT_AVAILABLE`. Publishing a campaign checks that
`rewards.rewardIds` are existing, non-archived rewards (`UNKNOWN_REWARD`).

### Staff at a location (organization header)

| Method and path           | Notes                                                                                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /redemptions/lookup` | `?token=` (scanned) or `?code=` (typed, 6 characters, any case) → the claim with a masked name, status and allowed pickup locations. 404 if none.                     |
| `POST /redemptions`       | `{ token \| staffCode, locationId? }`. Redeems once. `redemptions.verify` holders, or staff of the business that owns `locationId`. Pickup rewards need `locationId`. |

### Customers (signed in, no organization header)

| Method and path                     | Notes                                                                                                                                                                                                      |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /public/campaigns/:id/rewards` | No sign-in. Rewards the published campaign offers, with stock left.                                                                                                                                        |
| `GET /me/campaigns/:id/rewards`     | Same, plus `me: { eligible, rules[], claimed, limit, balance }`.                                                                                                                                           |
| `POST /rewards/:id/claim`           | → `{ claim, balance, redemptionToken, redeemUrl, staffCode }`. The token is returned once; show `redeemUrl` (`<WEB_APP_URL>/r/<token>`) as a QR code. Points rewards come back `redeemed` without a token. |
| `GET /me/reward-claims`             | The caller's claims; open ones include `staffCode`.                                                                                                                                                        |
| `POST /me/reward-claims/:id/token`  | A new token for an open claim; the old one stops working.                                                                                                                                                  |
| `GET /me/wallets`                   | Balance per organization.                                                                                                                                                                                  |
| `GET /me/wallets/:orgId/ledger`     | `?limit` (≤ 200). The caller's points history.                                                                                                                                                             |

Verified visits add their checkpoint's points automatically. The web app must serve `/r/:token`
(the customer's redemption QR page).

### Error codes added in M5

| Code                                                                                                                   | Status  | Meaning                                                            |
| ---------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------ |
| `REWARD_NOT_FOUND`, `CUSTOMER_NOT_FOUND`, `CLAIM_NOT_FOUND`                                                            | 404     | Includes drafts, archived rewards and other organizations' claims. |
| `NOT_ELIGIBLE`                                                                                                         | 409     | Conditions not met, or not a customer of the organization yet.     |
| `INSUFFICIENT_POINTS`                                                                                                  | 409     | The message says how many more points are needed.                  |
| `REWARD_NOT_AVAILABLE`                                                                                                 | 409     | Paused, or outside its valid dates.                                |
| `CLAIM_LIMIT`, `OUT_OF_STOCK`                                                                                          | 409     | Per-customer limit reached; no stock left.                         |
| `ALREADY_REDEEMED`, `CLAIM_CANCELLED`, `CLAIM_NOT_CANCELLABLE`                                                         | 409     |                                                                    |
| `CLAIM_EXPIRED`                                                                                                        | 410     |                                                                    |
| `LOCATION_NOT_ALLOWED`                                                                                                 | 403     | Wrong pickup location, or the staff member doesn't work there.     |
| `INVENTORY_BELOW_CLAIMED`, `INVENTORY_UNLIMITED`, `REWARD_TYPE_LOCKED`, `REWARD_ARCHIVED`, `INVALID_STATUS_TRANSITION` | 409/422 | Stock and status rules.                                            |
| `CONDITION_NOT_AVAILABLE`, `UNKNOWN_CAMPAIGN`, `UNKNOWN_REWARD`, `INVALID_ADJUSTMENT`                                  | 422     |                                                                    |

Events: `reward.created`, `reward.updated`, `reward.activated`, `reward.paused`, `reward.archived`,
`reward.draft`, `reward.inventory_adjusted`, `reward.claimed`, `reward.redeemed`,
`reward_claim.cancelled`. Point postings are in the ledger, not the event stream.

## Analytics and the event pipeline (M6)

Numbers come from daily aggregates the worker keeps current (see [EVENTS.md](EVENTS.md)), so they
can lag a live action by a second or two; QR scans are rolled up every few minutes.

### Dashboard (organization header)

| Method and path                 | Who                                            | Notes                                                                                                                                                                               |
| ------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /campaigns/:id/analytics`  | `analytics.read`                               | `CampaignAnalytics`: `daily` has one zero-filled row per day from the start to today (or the end) in the campaign's timezone, empty before it starts; `byLocation` is counted live. |
| `GET /analytics/overview`       | `analytics.read`                               | `?range=7d\|30d\|90d` (default 30d) → `{ range, from, to, timezone, totals, daily[], campaigns[] }`. Days are in the organization's timezone; top 20 campaigns.                     |
| `GET /analytics/sponsor-report` | `analytics.read` or `analytics.aggregate.read` | Same `?range`. Totals and per-campaign `joined`/`verified` only, no daily series. Any count under `minimumCount` (5) is `null`.                                                     |
| `GET /analytics/live`           | `analytics.read`                               | `{ channel, event: "stats_updated" }`. Subscribe with the InsForge Realtime SDK; each message carries the day's organization row and the campaign's counts.                         |

### Platform admins (no organization header)

| Method and path                      | Notes                                                                                                       |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `GET /admin/failed-jobs`             | `?includeReplayed=true&limit` (≤ 500) → `{ items: FailedJob[] }`, newest first. Open jobs only by default.  |
| `POST /admin/failed-jobs/:id/replay` | Requeues the job's event for every consumer; consumers skip work they already did. Returns the updated job. |

### Error codes added in M6

| Code                   | Status | Meaning                                                                |
| ---------------------- | ------ | ---------------------------------------------------------------------- |
| `FORBIDDEN`            | 403    | Not a platform admin (failed jobs), or no analytics permission.        |
| `FAILED_JOB_NOT_FOUND` | 404    |                                                                        |
| `ALREADY_REPLAYED`     | 409    |                                                                        |
| `EVENT_GONE`           | 410    | The job's event was deleted (its organization was removed).            |
| `INVALID_RANGE`        | 422    | Stats rebuild range is reversed or longer than 400 days (worker only). |

## Campaign engines

How each publishable type plays. All of them verify visits with the visit engine above.

| Type                                | Before publishing                                                                                              | How customers play                                                                                                                    |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `treasure_hunt`, `digital_passport` | Nothing extra.                                                                                                 | Verify a visit at each checkpoint; each pays the checkpoint's points.                                                                 |
| `loyalty`                           | Nothing extra.                                                                                                 | Every verified visit pays points: one per location per day, up to `maxParticipationsPerCustomer` per location. Spend them on rewards. |
| `coupon`                            | An active coupon linked to the campaign (`campaignId` on `POST /coupons`) with codes left (`COUPON_REQUIRED`). | `POST /me/campaigns/:id/coupons` hands out one code per linked coupon and returns the same codes after that. Redeemed at the counter. |
| `scan_and_win`, `spin_and_win`      | At least one prize with an active reward (`PRIZES_REQUIRED`).                                                  | Each verified visit earns one play. `POST /me/campaigns/:id/plays` draws on the server; a win is a reward claim at no points cost.    |

### Dashboard (organization header)

| Method and path             | Who                | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /campaigns/:id/prizes` | `campaigns.read`   | `{ items: [{ id, label, reward: { id, name, status }, chancePercent, quantity, awarded, remaining }] }`. Scan & win and spin & win only.                                                                                                                                                                                                                                                                                                                      |
| `PUT /campaigns/:id/prizes` | `campaigns.manage` | `{ prizes: [{ id?, rewardId, label, chancePercent, quantity? }] }`, at most 12. Replaces the table: send an existing `id` to keep its awarded count; prizes left out are taken off. Chances are per play (0.01–100, two decimals) and add up to 100% at most; the rest is a loss. `quantity` (null = only the reward's stock) can't go below what has been won. Applies from the next play, also on live campaigns. Duplicating a campaign copies its prizes. |

The dashboard edits prizes on the campaign's Setup tab.

### Customers (signed in, no organization header)

| Method and path                     | Notes                                                                                                                                                                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /me/campaigns/:id/coupons`    | Coupon campaigns. `{ items: [{ couponId, name, kind, code, discount: { kind, value, minSpend }, validUntil, redeemed, soldOut }] }`. Single-use coupons hand out an unused code; `code: null, soldOut: true` when none are left. Safe to repeat. |
| `GET /me/campaigns/:id/instant-win` | `{ playsLeft, prizes: [{ id, label }], plays: [{ id, playedAt, won, prize, claimId }] }` (last 50 plays). Chances aren't shown to customers.                                                                                                     |
| `POST /me/campaigns/:id/plays`      | Spends the oldest unplayed verified visit → `{ playId, won, prize, claim: { id, status, reward, staffCode, expiresAt } or null, playsLeft }`. Show the claim like any reward claim (`POST /me/reward-claims/:id/token`).                         |

A prize that has run out (its `quantity`, or its reward's stock, status or dates) counts as a
loss; its chance doesn't pass to the other prizes. Plays emit `instant_win.played` (and
`reward.claimed` on a win); coupon hand-outs emit `coupon.granted`; prize edits are audited as
`campaign.prizes_updated`.

| Code                     | Status    | Meaning                                                                        |
| ------------------------ | --------- | ------------------------------------------------------------------------------ |
| `PRIZES_REQUIRED`        | 422       | Scan & win / spin & win without an active prize.                               |
| `COUPON_REQUIRED`        | 422       | Coupon campaign without an active linked coupon that has codes left.           |
| `UNKNOWN_PRIZE`          | 422       | A prize `id` that isn't on this campaign.                                      |
| `PRIZE_QUANTITY_TOO_LOW` | 422       | Quantity below the number already won.                                         |
| `WRONG_CAMPAIGN_TYPE`    | 422 / 409 | Prizes on a type that has none (422); a customer route for another type (409). |
| `NO_PLAYS_LEFT`          | 409       | Verify a visit to earn a play.                                                 |

## Dashboard overview and festival screens (M7)

| Method and path           | Who              | Notes                                                                                                                                                                                                                                                                             |
| ------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /dashboard/overview` | `analytics.read` | `?range=7d\|30d\|90d` → the web dashboard's `OverviewResponse`: `period`, `metrics[]` (with previous-period values), `growth[]`, `activeCampaigns[]`, `funnel[]` and the last 15 `activity` items with masked customer names. Organization-wide for now: `businessId` is ignored. |

M7 adds no other endpoints. The visitor, stall and festival screens use the M4–M6 routes above;
[FESTIVAL.md](FESTIVAL.md) maps each screen to the calls it makes.

## Sign-in sessions

InsForge issues the tokens; `user_sessions` is Engage OS's record of each sign-in, so signing out
takes effect at once on the API instead of when the 15-minute access token runs out, and people
can see and sign out their other devices. The web app does all of this in `lib/dashboard/api.ts`.

1. After sign-in, `POST /sessions` → `SessionView`. Keep `id` (the web app shares it across tabs
   in `localStorage`) and send it as `X-Session-Id` on every request.
2. Any request naming an ended session gets 401 `SESSION_ENDED`: sign this device out.
3. Signing out: `DELETE /sessions/current`, then the InsForge `signOut()`.

A request **without** `X-Session-Id` still works (other API clients, older app versions), unless
its token was issued before the user's latest sign-out or revocation: then 401 `SESSION_ENDED`.
So a token from an ended session can't be reused by leaving the header off.

| Method and path                | Notes                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------ |
| `POST /sessions`               | Records a sign-in (user agent and IP from the request). 201 `SessionView`.                       |
| `GET /sessions`                | `{ items: SessionView[] }`: your live sessions, most recently used first; `current` marks yours. |
| `DELETE /sessions/current`     | Sign out. Needs `X-Session-Id` (400 `SESSION_REQUIRED` without). 204.                            |
| `DELETE /sessions/:id`         | Sign out one of your devices. 204; 404 if it isn't yours or already ended.                       |
| `POST /sessions/revoke-others` | Signs out every other device and keeps this one. Needs `X-Session-Id`. → `{ revoked }`.          |

`SessionView`: `{ id, userAgent, ip, createdAt, lastSeenAt, current }`. These routes take user
tokens only; API keys can't use them. `lastSeenAt` is refreshed at most once a minute.

Limits: InsForge has no API for ending another device's refresh token. A signed-out device stops
working on its next request and the web app then clears its InsForge session, but someone who
had copied that device's refresh token could still sign in again with it until it expires.

| Code               | Status | Meaning                                                           |
| ------------------ | ------ | ----------------------------------------------------------------- |
| `SESSION_ENDED`    | 401    | The session was signed out, revoked, is unknown, or idle 30 days. |
| `SESSION_REQUIRED` | 400    | The route needs `X-Session-Id`.                                   |

## Invitations without email (for now)

SMTP isn't configured yet (decision D6), so `POST /invitations` returns `acceptUrl`
(`<WEB_APP_URL>/invite/<token>`) for the inviter to share. The web app's `/invite/[token]` page
should sign the user in, then call `POST /invitations/accept` with the token.

## Campaign journey flows

Organization header required. Graph format, node catalogue and runtime: [CAMPAIGN_FLOWS.md](CAMPAIGN_FLOWS.md).

| Method and path                                             | Who                                   | Notes                                                                                                                                                                                                     |
| ----------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /flow-nodes`                                           | Members                               | The node catalogue (live and planned steps, config fields, ports).                                                                                                                                        |
| `GET /campaigns/:id/flow`                                   | `campaigns.read`                      | The draft: `revision` (0 and a starter flow when never saved), `publishedVersion`, `hasUnpublishedChanges`, `graph`, publish-level `issues`, `publishable`.                                               |
| `PUT /campaigns/:id/flow`                                   | `campaigns.manage`                    | `{ revision, graph }`. Saves drafts with warnings; a malformed graph is 422 `FLOW_INVALID` with `details.issues`. A stale `revision` is 409 `FLOW_REVISION_CONFLICT`. Archived campaigns: 409.            |
| `POST /campaigns/:id/flow/validate`                         | `campaigns.read`                      | `{ graph, forPublish? }` → `{ ok, issues }`. Saves nothing.                                                                                                                                               |
| `POST /campaigns/:id/flow/publish`                          | `campaigns.manage`                    | `{ revision }`. Validates for publishing (422 `FLOW_INVALID`), then freezes the draft as the next immutable version. 409 `FLOW_ALREADY_PUBLISHED` when nothing changed.                                   |
| `GET /campaigns/:id/flow/versions`                          | `campaigns.read`                      | Published versions, newest first.                                                                                                                                                                         |
| `GET /campaigns/:id/flow/versions/:version`                 | `campaigns.read`                      | One version with its graph.                                                                                                                                                                               |
| `GET /campaigns/:id/flow/stats`                             | `campaigns.read`                      | Counts only: journeys by status; per step waiting/passed/completed/failed, messages and rewards. Sponsors may read it; others without analytics rights get 403 `FLOW_INSIGHTS_FORBIDDEN`.                 |
| `GET /campaigns/:id/flow/runs`                              | `campaigns.read`                      | Also needs `campaigns.manage` or `analytics.read` (403 `FLOW_JOURNEYS_FORBIDDEN`). `?status=&before=&limit=` → `{ items, nextBefore }`, latest activity first.                                            |
| `GET /campaigns/:id/flow/contests/:nodeId`                  | `campaigns.read`                      | Phase 13. A contest step: title, prompt, `closesAt`, `closed`, `placings`, `announced`, and the entries (text and participant only with `customers.read`, `canSeeEntries`). 404 `CONTEST_NOT_FOUND`.      |
| `PUT /campaigns/:id/flow/contests/:nodeId/entries/:entryId` | `campaigns.manage` + `customers.read` | Phase 13. `{ shortlisted, place: null \| "place1"…"place5" }`. 422 `CONTEST_INVALID`, 409 `CONTEST_ANNOUNCED`. Audited (`campaign_flow.contest_judged`).                                                  |
| `POST /campaigns/:id/flow/contests/:nodeId/announce`        | `campaigns.manage`                    | Phase 13. Announces the results once entries have closed → `{ entries, placed }`. 409 `CONTEST_OPEN` / `CONTEST_ANNOUNCED`. Audited (`campaign_flow.contest_announced`).                                  |
| `GET /campaigns/:id/flow/runs/:runId`                       | `campaigns.read`                      | Same permission. One journey: step log, messages (status and skip reason; no address or text), rewards (with the claim's status) and codes.                                                               |
| `POST /campaigns/:id/flow/start`                            | `campaigns.manage`                    | Phase 8. `{ segmentId? }` → `{ queued }`: starts the live journey (Manual start trigger) for participants without one. 409 `FLOW_NOT_MANUAL`; 404 `FLOW_SEGMENT_NOT_FOUND`.                               |
| `GET /campaigns/:id/flow/webhook`                           | `campaigns.manage`                    | Phase 8. `{ configured, hint, createdAt, path }`. Never returns the key.                                                                                                                                  |
| `POST /campaigns/:id/flow/webhook/key`                      | `campaigns.manage`                    | Phase 8. Creates a new webhook key, replacing the old one; the response is the only place the key (`key`) appears.                                                                                        |
| `GET /campaigns/:id/flow/signing-secret`                    | `campaigns.manage`                    | Phase 10. `{ configured, hint, createdAt }` for the secret that signs Webhook request calls. Never returns the secret.                                                                                    |
| `POST /campaigns/:id/flow/signing-secret`                   | `campaigns.manage`                    | Phase 10. Creates a new signing secret (`whsec_…`), replacing the old one; the response is the only place the secret (`secret`) appears. Flows with Webhook request steps can't be published without one. |

### Unsubscribe

No sign-in.

| Method and path            | Who    | Notes                                                                                                                                   |
| -------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /public/unsubscribe` | Anyone | `{ token }` (64 hex) from a message link → `{ channel, organization, alreadyOptedOut }`. Unknown token: 404 `UNSUBSCRIBE_LINK_INVALID`. |
| `GET /public/push/config`  | Anyone | `{ available, publicKey }`: whether web push is set up (`VAPID_PUBLIC_KEY`) and the key to subscribe with.                              |

A push unsubscribe (`channel: "push"`) turns off notifications from that organization on every device.

### Journey webhook (phase 8)

No sign-in: the campaign's webhook key is the proof (`Authorization: Bearer <key>`).

| Method and path                     | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /public/journeys/:id/webhook` | `{ type: "start" \| "purchase" (default start), email \| customerId, amount?, currency?, orderId?, couponCode? }` (a purchase needs `amount` and `orderId`; `couponCode`, six letters and digits, only with a purchase). 202 `{ status }`: `started`, `recorded`, `already_started` or `duplicate`; with a coupon code, also `coupon`: `redeemed`, `not_found` or `below_min_spend`. Since phase 9, purchases are recorded whatever the journey's trigger (409 `FLOW_WEBHOOK_WRONG_TRIGGER` is only for start calls). 401 `FLOW_WEBHOOK_KEY_INVALID`, 404 `FLOW_WEBHOOK_NOT_PARTICIPANT`, 409 `FLOW_WEBHOOK_WRONG_TRIGGER` / `FLOW_WEBHOOK_NOT_LIVE`, 400 for a malformed body. |

### Web push (phase 6)

Signed in, no organization header. Endpoints travel in request bodies, never in URLs.

| Method and path                      | Notes                                                                                                                                                       |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /me/push/subscriptions`        | `{ organizationId, subscription: { endpoint (https), keys: { p256dh, auth } } }` → `{ subscribed: true }`. Not a customer of it: 403 `PUSH_NOT_A_CUSTOMER`. |
| `POST /me/push/subscriptions/remove` | `{ organizationId?, endpoint }` → `{ removed }`. Without `organizationId`, turns off every organization for that browser.                                   |
| `POST /me/push/status`               | `{ endpoint }` → `{ organizationIds }`: organizations this browser gets notifications from.                                                                 |

### Participant's journey

Signed in, no organization header.

| Method and path                             | Who       | Notes                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /me/campaigns/:id/journey`             | Signed in | `{ journey }`: `null` without a published flow or a run; otherwise `{ status, next, milestones, thankYou }` for the caller's own run only. Since phase 11 `next.form` is the form to answer, and a participant without a journey sees `status: "not_started"` with the start form.                                                                                    |
| `POST /me/campaigns/:id/journey/answers`    | Signed in | Phase 11. `{ nodeId, answers }` → `{ status: "recorded", score?, total? }` (score only for a quiz that shows it). 422 `FORM_INVALID` (`details.errors` per question), 409 `FORM_ALREADY_ANSWERED` / `FORM_NOT_OPEN`, 404 `FORM_NOT_JOINED`.                                                                                                                           |
| `POST /me/campaigns/:id/journey/play`       | Signed in | Phase 12. `{ nodeId }` → `{ status: "recorded", won, prize }`: plays the spin-the-wheel or scratch card the journey waits at; the prize is drawn on the server and may be "no prize" when it has run out. 409 `GAME_ALREADY_PLAYED` / `STEP_NOT_OPEN`, 404 `FORM_NOT_JOINED`.                                                                                         |
| `POST /me/campaigns/:id/journey/otp/send`   | Signed in | Phase 13. `{ nodeId, phone }` → `{ status: "sent", expiresAt, sendsLeft }`: queues a WhatsApp code for the OTP step the journey waits at. 422 `OTP_PHONE_INVALID`, 503 `OTP_NOT_AVAILABLE` (no WhatsApp sender), 429 `OTP_WAIT` (`details.retryAfter`), 409 `OTP_TOO_MANY` / `STEP_NOT_OPEN`, 404 `FORM_NOT_JOINED`.                                                  |
| `POST /me/campaigns/:id/journey/otp/verify` | Signed in | Phase 13. `{ nodeId, code }` (6 digits) → `{ status: verified \| wrong \| failed \| expired \| no_code, attemptsLeft? }`. `verified` and `failed` move the journey on.                                                                                                                                                                                                |
| `POST /me/campaigns/:id/journey/contest`    | Signed in | Phase 13. `{ nodeId, text }` → `{ status: "recorded" }`. 422 `CONTEST_TOO_LONG`, 409 `CONTEST_ALREADY_ENTERED` / `STEP_NOT_OPEN` (also after entries close).                                                                                                                                                                                                          |
| `POST /me/campaigns/:id/journey/referral`   | Signed in | Phase 13. `{ nodeId }` → `{ code, joined }`: the caller's invite code for the referral step (made on first call).                                                                                                                                                                                                                                                     |
| `POST /me/campaigns/:id/journey/location`   | Signed in | Phase 12. `{ nodeId, latitude, longitude, accuracy }` → `{ status: near }` or `{ status: far, distance }` (metres, rounded to 100; not recorded when the step lets people try again). The position is never stored. 422 `LOCATION_INACCURATE` (accuracy over 1000 m), 409 `LOCATION_ALREADY_CHECKED` / `LOCATION_NO_PLACES` / `STEP_NOT_OPEN`, 404 `FORM_NOT_JOINED`. |
| `POST /me/campaigns/:id/journey/link`       | Signed in | Phase 11. Opens the tracked link: `{ status: started \| already_started \| not_link, url }`. 404 `FORM_NOT_JOINED`.                                                                                                                                                                                                                                                   |

### AI flow design

Proposals only: these routes never save. See [CAMPAIGN_FLOWS.md §5](CAMPAIGN_FLOWS.md).

| Method and path                        | Who                | Notes                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /flow-ai`                         | Signed in          | `{ available, model }`.                                                                                                                                                                                                                                                                                                         |
| `POST /campaigns/:id/flow/ai/generate` | `campaigns.manage` | `{ brief, answers? }` → `{ kind: "questions", questions }` or `{ kind: "proposal", summary, graph, issues, ok }`.                                                                                                                                                                                                               |
| `POST /campaigns/:id/flow/ai/edit`     | `campaigns.manage` | `{ instruction, graph }` → the same, plus `diff` (added, removed and changed steps). Existing steps keep their positions.                                                                                                                                                                                                       |
| `POST /campaigns/:id/flow/ai/content`  | `campaigns.manage` | Phase 10. `{ channel: sms \| email \| push, brief }` (brief 10-300 characters) → `{ subject, body, model }`: a draft for an AI content step, checked against the channel's limits and placeholders. Nothing is saved or sent; a person edits and approves it in the step. 503 `AI_UNAVAILABLE` when no usable draft comes back. |

The prompt includes the organization's active rewards (id, name, type; up to 30) for reward-unlock steps.

The prompt also lists the organization's active segments (id, name and the rule in words; up to 30) for segment steps, for callers who may see segments. It also lists the organization's other draft and published campaigns (id, name, lifecycle; up to 30) for `ai.recommendation` steps.

Errors: 503 `AI_NOT_CONFIGURED` (no `OPENROUTER_API_KEY`), 503 `AI_UNAVAILABLE` (provider error or no usable answer after one repair round), 429 `AI_RATE_LIMITED` (`AI_REQUESTS_PER_HOUR` per organization, shared with recommendations).

### Customer segments

Organization header required. See [CAMPAIGN_FLOWS.md §8](CAMPAIGN_FLOWS.md). Responses never list who is in a segment.

| Method and path          | Who                | Notes                                                                                                                                                                                                                                                                                 |
| ------------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /segments`          | Members            | Also needs `customers.read` or `campaigns.manage` (403 `SEGMENTS_FORBIDDEN`). `?status=active\|archived` → `{ segments }`: id, name, description, definition, summary, status, size.                                                                                                  |
| `GET /segments/:id`      | Members            | Same permission. One segment.                                                                                                                                                                                                                                                         |
| `POST /segments/preview` | Members            | Same permission. `{ definition }` → `{ matching, total, summary }`. Saves nothing.                                                                                                                                                                                                    |
| `POST /segments`         | `customers.manage` | `{ name, description?, kind?, definition? }`. `kind` is `rules` (default; needs `definition`) or `managed` (filled by journey steps; no `definition`, shown as `null`). Rules outside the closed list: 400. Name taken (case-insensitive, active segments): 409 `SEGMENT_NAME_TAKEN`. |
| `PATCH /segments/:id`    | `customers.manage` | Any of `name`, `description`, `definition`, `status` (`active` \| `archived`). A definition for a managed segment: 400 `SEGMENT_MANAGED`.                                                                                                                                             |

### Segment results and AI recommendations

| Method and path                                          | Who                | Notes                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /campaigns/:id/flow/segments`                       | `campaigns.read`   | `{ minGroup, items }`: journeys and completions per active segment; groups under `minGroup` (5) have `suppressed: true` and no numbers. Sponsors may read it.                                                                                                                                                        |
| `GET /campaigns/:id/flow/recommendations`                | `campaigns.read`   | Also needs `campaigns.manage` or `analytics.read` (403 `RECOMMENDATIONS_FORBIDDEN`). `{ available, canGenerate, recommendations }`: open and decided ones, newest first (superseded ones are left out).                                                                                                              |
| `POST /campaigns/:id/flow/recommendations`               | `campaigns.manage` | Analyses the live flow's aggregate results with AI and replaces open recommendations. 409 `FLOW_NOT_PUBLISHED` or `FLOW_NO_RESULTS`; AI errors as for flow design. Each item: kind, title, `evidence` (key, label, real value), action, expectedBenefit (an estimate), confidence, changeInstruction, model, period. |
| `POST /campaigns/:id/flow/recommendations/:rid/decision` | `campaigns.manage` | `{ decision: "applied" \| "dismissed" }`. Records the decision only; changes nothing in the flow. 409 `RECOMMENDATION_CLOSED` when already decided or superseded.                                                                                                                                                    |

`GET /campaigns/:id/flow/stats` also returns `variants`: per A/B test step and path, `{ entered, completed }`. Since phase 9 it also returns `codes` (codes per "Generate code" step), `revenue` (`[{ currency, amount, journeys }]`, measured, never converted) and `redeemed` in each reward step's counts. Since phase 10 it returns `engagement` (`[{ name, journeys }]`) and `webhooks` (per Webhook request step, `{ delivered, failed, pending }`), and the journey detail (`GET .../flow/runs/:runId`) adds `webhooks` (event, status, attempts, response status, last error; never the address or body) and the customer's `attributes`. Since phase 11 it returns `forms` (per form step `{ responses, passed, avgScore, tally }`, counts of closed answers only) and `linkClicks`, and the journey detail adds `answers` (per step: port, score, total and the answers; empty without `customers.read`). Since phase 12 it returns `games` (per game step `{ plays, lost, prizes }`, prizes won per prize id) and `locations` (per location check `{ near, far }`), and `answers` also lists prizes won and location results. The participant's journey adds `next.game` (prize names only), `next.location` and `next.clues`. Since phase 13 it returns `otp` (per step `{ codes, sent, verified, failed, testOnly }`), `contests` (`{ entries, shortlisted, placed, announced }`) and `referrals` (`{ links, friends }`); `answers` adds contest entries ("Entry", "Judging") and friends who joined, and the participant's journey adds `next.otp`, `next.contest` and `next.referral`. Publishing a flow with a WhatsApp OTP step is refused (`NODE_CHECK`) while the API's `WHATSAPP_SENDER` is `none`.
