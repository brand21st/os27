# Dashboard ↔ API reconciliation (spec §20)

Every call the web app makes goes through `apiFetch` (`lib/dashboard/api.ts`) to `/api/v1`.
This file records how those calls line up with the NestJS routes in `apps/api/src` as of
2026-12-08. It's checked by comparing every `apiFetch` path with every controller route.

**Summary:** 94 calls hit routes the API serves today. 54 calls are proposed contracts for
modules the API hasn't built yet; those pages show the "not available yet" error state in live
mode and work in demo mode. Demo mode never calls the API.

Settings, Team, Customers, the Counter, Businesses, Locations, Smart QR codes, Campaigns,
Rewards, Loyalty, Coupons, Sponsors, Leaderboards, Integrations, Challenges and Gamification are fully live: reads and writes go to the API
(`LIVE_WRITES` in `lib/dashboard/capabilities.ts`).

## The spec's required endpoints

| Spec endpoint                       | API today                                  | Dashboard       |
| ----------------------------------- | ------------------------------------------ | --------------- |
| `GET /dashboard/overview`           | ✅ served                                  | Overview        |
| `GET /analytics/overview`           | ✅ served                                  | Analytics       |
| `GET /campaigns`                    | ✅ served                                  | Campaigns       |
| `GET /customers`                    | ✅ served                                  | Customers       |
| `GET /qr-codes`                     | ✅ served                                  | Smart QR Codes  |
| `GET /rewards`                      | ✅ served                                  | Rewards         |
| `GET /businesses`                   | ✅ served                                  | Businesses      |
| `GET /locations`                    | ✅ served                                  | Locations       |
| `GET /sponsors`                     | ✅ served                                  | Sponsors        |
| `GET /intelligence/recommendations` | ❌ proposed                                | AI Intelligence |
| `GET /automations`                  | ❌ proposed as `/automations/workflows`    | Automations     |
| `GET /experiments`                  | ❌ proposed                                | A/B Experiments |
| `GET /integrations`                 | ✅ served as `/api-keys` and `/webhooks/*` | Integrations    |

## Repointed to existing routes (no duplicate APIs)

These calls used to name a second route for something the API already does. They now call
the existing route.

| Was                                      | Now                                             | Notes                                                                                                                         |
| ---------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `GET /organization`                      | `GET /organizations/current`                    | Settings. Returns the full profile, security settings, the caller's role and permissions, and who last changed it.            |
| `PATCH /organization`                    | `PATCH /organizations/current`                  | Takes any of `name`, `slug`, `contactEmail`, `website`, `country`, `timezone`, `currency`. A taken slug returns `SLUG_TAKEN`. |
| `PATCH /organization/security`           | `PATCH /organizations/current/security`         | Served. `{ allowedEmailDomains }`, at most 10; invitations outside them return `DOMAIN_NOT_ALLOWED` (422).                    |
| `DELETE /invitations/:id`                | `POST /invitations/:id/revoke`                  | Team.                                                                                                                         |
| `POST /customers/:id/points-adjustments` | `POST /points/adjustments`                      | Body is now `{ customerId, delta, note }`. The form's reason limit is 150 characters to match the API.                        |
| `POST /counter/visits/:id/decision`      | `POST /visit-claims/:id/confirm` or `/reject`   | Served. A rejection takes an optional `reason` (3–200 characters), which the player sees.                                     |
| `GET /counter/pickups/:code`             | `GET /redemptions/lookup?code=&locationId=`     | Served. Returns the `PickupLookup` shape: the claim, `redeemAt` locations and a `problem` message.                            |
| `POST /counter/pickups/:code/redeem`     | `POST /redemptions` `{ staffCode, locationId }` | Same route the festival staff console uses.                                                                                   |

## Gaps where an existing route doesn't fit yet

- None for Settings, Team, Customers or the Counter. `/members/:id` takes the person's user id.
  `PUT`/`DELETE /members/:id/businesses/:businessId` grant, change and remove business access;
  the older `/businesses/:id/members/:businessMemberId` routes still work.
- **Invitation emails:** need SMTP. Until then `POST /invitations` and `/invitations/:id/resend`
  return `acceptUrl` once, and the dashboard shows it with a copy button.
- **Coupons:** managed with `rewards.read`/`rewards.manage`; staff accept codes at the counter
  with `GET /counter/coupons/:code?locationId` and `POST /counter/coupon-redemptions
{ code, locationId, memberCode }`. Shared codes need the customer's member code
  (`MEMBER_REQUIRED`, 422) so the per-customer limit holds. Minimum spend is shown to staff, not
  checked, because bills aren't recorded. `GET /coupons?kind=reward` is empty: discount rewards
  are still handed over as reward pickups.
- **Coupon QR codes:** `POST /qr-codes` refuses `type: "coupon"` with `FEATURE_NOT_AVAILABLE`
  (422) until the customer coupon page in the festival app is built; the QR form disables that
  type in live mode (`couponQr` in `LIVE_WRITES`).
- **Reward eligibility:** the server evaluates points balance, verified visits, businesses visited
  and campaign joined. Purchases, hunts and tiers return `CONDITION_NOT_AVAILABLE`, and the form
  only offers the four in live mode.
- **Campaign links:** `GET /campaigns/:id/links` returns QR codes, rewards and coupons; `hunts`
  is empty until that module ships.
- **Loyalty:** `GET /loyalty/program` returns `null` until a programme is saved, then the
  programme with live tier member counts, 30-day points totals and `availableEvents`. `PUT`
  refuses an enabled `verified_purchase` rule with `RULE_NOT_AVAILABLE` (422) until purchases
  are recorded; the form shows it switched off. Tiers are worked out from earned points in the
  ledger, so customers, the counter and the tier filter use them at once. Rule points and tier
  bonuses are ledger entries (`loyalty_rule`, `tier_bonus`); the worker's daily `expire-points`
  job writes `expiry` entries. Customers return `loyalty.tierId`/`tierName` as null when the
  organisation has no programme. `counts.couponsRedeemed` counts the customer's coupon uses.

- **Location and business activity:** `GET /locations/:id/activity` and
  `GET /businesses/:id/activity` roll up QR codes, pickup rewards, recent pickups and coupon
  uses, and the customers seen there (visits, check-ins, pickups and coupon uses each count).
  Each list holds only what the caller may read. `checkpoints` is empty until treasure hunts
  ship. A coupon use's `customer` is null when a single-use code was taken without a member code.
- **Sponsors:** need the new `sponsors.read`/`sponsors.manage` permissions (owners, admins and
  festival admins). Business staff and the Sponsor role get 403; the Sponsor role keeps the
  aggregate `GET /analytics/sponsor-report`. An active sponsor takes one of its package's slots
  (`PACKAGE_FULL`, 409), packages can't drop below their active sponsors
  (`PACKAGE_SLOTS_IN_USE`) and only prospects can be deleted (`SPONSOR_NOT_PROSPECT`). The
  report withholds people, claims, redemptions and participants under 5 (the same threshold as
  the analytics sponsor report). Placement views aren't tracked yet, so `impressions` is null
  and reported as unavailable rather than estimated. Funded rewards are sponsor rewards whose
  sponsor field matches the sponsor's name.

- **Leaderboards:** `/leaderboards` CRUD, `/publish`, `/close` and `/standings`, with
  `campaigns.read` to see and `campaigns.manage` to change. Only loyalty boards are served: they
  rank points earned in the period (not adjustments, spending or expiry), with weeks and months
  in the organisation's time zone. Hunt and challenge sources return `SOURCE_NOT_AVAILABLE`
  (422) and the builder disables them in live mode. A live board's period and dates are locked
  (`LEADERBOARD_LOCKED`); closing freezes standings and prize winners in one transaction, and
  prizes are recorded, not handed out. Standings include `customer` only for staff with
  `customers.read`; players show as masked names ("Asha M.") or "Player 1234".

- **Challenges:** `/challenges` (list, create, get, `PATCH`, `/results`) and `/activate`,
  `/pause`, `/resume`, `/end`, with `campaigns.read` to see and `campaigns.manage` to change.
  Organisers see quiz answers and the secret code; players use
  `GET /me/organizations/:orgId/challenges` (optionally `?businessId=`), which never includes
  them, and answer through `POST /me/challenges/:id/quiz` (three tries per period) and
  `/me/challenges/:id/code` (five wrong guesses a day, `TOO_MANY_GUESSES` 429). Visit challenges
  complete themselves when a qualifying visit is verified. A completion awards the points
  (ledger reason `challenge`) and issues the reward as a free claim in the same transaction,
  once per person per repeat period. Running challenges must be paused before editing
  (`CHALLENGE_LIVE`); scheduled ones can be edited; the goal locks once anyone completes it
  (`CHALLENGE_GOAL_LOCKED`). Recent winners show masked names.

- **Gamification:** `GET /gamification/overview`, `GET`/`PUT /gamification/settings` and
  `/achievements` (list, create, `PATCH`, `/retire`, `/restore`, `DELETE`), with `campaigns.read`
  to see and `campaigns.manage` to change. XP is awarded by the database once per activity, in
  the same transaction: verified visits and completed challenges at the organisation's rates,
  plus achievement bonuses. The daily cap (organisation time zone) limits activity XP, not
  bonuses. XP counts from when the levels are first saved, so `GET /gamification/settings`
  returns `updatedAt: null` and no levels until then. Hunt checkpoints, finished hunts and
  contest entries must stay at 0 XP (`XP_SOURCE_NOT_AVAILABLE`, 422) and achievements can't count
  hunts (`CRITERION_NOT_AVAILABLE`, 422); the forms disable them in live mode. The overview's
  `hunts`, `checkpoints` and `contests` are null for the same reason. Saving the levels
  re-levels everyone; reaching a level with a perk issues that reward once as a free claim.
  Creating or restoring an achievement awards it to everyone who already qualifies (visits,
  businesses visited, challenges completed, longest daily streak). Once earned, what it takes is
  frozen (`ACHIEVEMENT_LOCKED`) and it can only be retired (`ACHIEVEMENT_EARNED`); names are
  unique (`ACHIEVEMENT_NAME_TAKEN`). Players use `GET /me/organizations/:orgId/game` for their
  XP, level and badges; unearned secret badges are left out.

- **Integrations:** `/api-keys` (list, create, `/revoke`) and `/webhooks` (CRUD,
  `/rotate-secret`, `/test`, `/deliveries`), all behind the new `integrations.manage` permission
  (owners and admins). Keys (`Authorization: Bearer eos_live_…`) act as their creator narrowed to
  their scopes, stop working when the creator leaves, are stored only as SHA-256 hashes and are
  rate limited per key (`RATE_LIMITED`, 429). Routes without `@RequirePermissions` refuse keys
  unless marked `@ApiKeyScope` (QR reads, counter coupon redemption). Webhook secrets can't be
  read back by the API role; the worker signs each delivery with `Engage-Signature`, refuses
  private addresses, retries with backoff and turns an endpoint off after 20 failures in a row.
  `campaign.ended` and `customer.created` have no source event yet (`EVENT_NOT_AVAILABLE`, 422)
  and are disabled in the live form. Deliveries add a `pending` status ("Queued"). Limits: 10
  active keys (`API_KEY_LIMIT`), 5 endpoints (`WEBHOOK_LIMIT`).

## API routes the dashboard doesn't call

- Customer-side routes used by the festival app and the player app: `/me/*`, `/public/campaigns/:id/rewards`,
  `/q/:code`, `/campaigns/:id/join`, `/rewards/:id/claim`, `/invitations/accept`.
- `GET /campaigns/:id/versions`, `GET /checkpoints`, `GET /businesses/:id/members`,
  `POST /admin/failed-jobs/:id/replay`: no dashboard screen uses these yet.
- `/health/*`: for infrastructure, not the dashboard.

## Proposed contracts by module

Calls with no API route yet, from the query hooks named in the first column.

| Module       | Proposed                                                                                                                                                                                                                                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| admin        | `GET /admin/api-monitoring`<br>`GET /admin/billing`<br>`GET /admin/organizations`<br>`GET /admin/organizations/:id`<br>`POST /admin/organizations/:id/reactivate`<br>`POST /admin/organizations/:id/suspend`<br>`GET /admin/security-events`<br>`GET /admin/usage`<br>`GET /admin/users`<br>`POST /admin/users/:id/:id` |
| analytics    | `GET /analytics/:id`<br>`GET /analytics/filters`                                                                                                                                                                                                                                                                        |
| automation   | `GET /automations/options`<br>`GET /automations/workflows`<br>`POST /automations/workflows`<br>`GET /automations/workflows/:id`<br>`PUT /automations/workflows/:id`<br>`POST /automations/workflows/:id/:id`<br>`GET /automations/workflows/:id/runs`<br>`POST /automations/workflows/:id/test`                         |
| billing      | `GET /billing`                                                                                                                                                                                                                                                                                                          |
| contest      | `GET /contests`                                                                                                                                                                                                                                                                                                         |
| experiment   | `GET /experiments`<br>`GET /experiments/:id`<br>`POST /experiments/:id/start`<br>`POST /experiments/:id/stop`<br>`GET /experiments/options`                                                                                                                                                                             |
| hunt         | `GET /treasure-hunts`<br>`GET /treasure-hunts/:id`<br>`POST /treasure-hunts/:id/:id`<br>`GET /treasure-hunts/:id/leaderboard`<br>`POST /treasure-hunts/:id/publish`                                                                                                                                                     |
| intelligence | `GET /intelligence/answers`<br>`POST /intelligence/answers/:id/proposal`<br>`POST /intelligence/ask`<br>`GET /intelligence/growth-plan`<br>`GET /intelligence/recommendations`<br>`POST /intelligence/recommendations/:id/decision`<br>`GET /intelligence/summary`                                                      |
| play         | `POST /public/actions/verify`<br>`POST /public/campaigns/:id/join`<br>`GET /public/campaigns/:id/leaderboard`<br>`GET /public/campaigns/:id/me`<br>`POST /public/campaigns/:id/reward-claim`                                                                                                                            |
