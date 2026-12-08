# Dashboard ↔ API reconciliation (spec §20)

Every call the web app makes goes through `apiFetch` (`lib/dashboard/api.ts`) to `/api/v1`.
This file records how those calls line up with the NestJS routes in `apps/api/src` as of
2026-12-08. It's checked by comparing every `apiFetch` path with every controller route.

**Summary:** 54 calls hit routes the API serves today. 92 calls are proposed contracts for
modules the API hasn't built yet; those pages show the "not available yet" error state in live
mode and work in demo mode. Demo mode never calls the API.

## The spec's required endpoints

| Spec endpoint                       | API today                                    | Dashboard       |
| ----------------------------------- | -------------------------------------------- | --------------- |
| `GET /dashboard/overview`           | ✅ served                                    | Overview        |
| `GET /analytics/overview`           | ✅ served                                    | Analytics       |
| `GET /campaigns`                    | ✅ served                                    | Campaigns       |
| `GET /customers`                    | ❌ proposed                                  | Customers       |
| `GET /qr-codes`                     | ✅ served                                    | Smart QR Codes  |
| `GET /rewards`                      | ✅ served                                    | Rewards         |
| `GET /businesses`                   | ✅ served                                    | Businesses      |
| `GET /locations`                    | ✅ served                                    | Locations       |
| `GET /sponsors`                     | ❌ proposed                                  | Sponsors        |
| `GET /intelligence/recommendations` | ❌ proposed                                  | AI Intelligence |
| `GET /automations`                  | ❌ proposed as `/automations/workflows`      | Automations     |
| `GET /experiments`                  | ❌ proposed                                  | A/B Experiments |
| `GET /integrations`                 | ❌ proposed as `/api-keys` and `/webhooks/*` | Integrations    |

## Repointed to existing routes (no duplicate APIs)

These calls used to name a second route for something the API already does. They now call
the existing route.

| Was                                      | Now                                             | Notes                                                                                                                                                                            |
| ---------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /organization`                      | `GET /organizations/current`                    | Settings. The API returns id, name and slug only; it needs `type`, `status`, `contactEmail`, `website`, `country`, `timezone`, `currency` and `security` added to this response. |
| `PATCH /organization`                    | `PATCH /organizations/current`                  | The API accepts `name` only; the profile form also sends the fields above.                                                                                                       |
| `PATCH /organization/security`           | `PATCH /organizations/current/security`         | Proposed, under the existing resource.                                                                                                                                           |
| `DELETE /invitations/:id`                | `POST /invitations/:id/revoke`                  | Team.                                                                                                                                                                            |
| `POST /customers/:id/points-adjustments` | `POST /points/adjustments`                      | Body is now `{ customerId, delta, note }`. The form's reason limit is 150 characters to match the API.                                                                           |
| `POST /counter/visits/:id/decision`      | `POST /visit-claims/:id/confirm` or `/reject`   | The rejection reason is sent in the body, but the API doesn't accept it yet, so players aren't told why.                                                                         |
| `GET /counter/pickups/:code`             | `GET /redemptions/lookup?code=&locationId=`     | The API returns the claim only; the Counter also needs `redeemAt` location names and a `problem` message.                                                                        |
| `POST /counter/pickups/:code/redeem`     | `POST /redemptions` `{ staffCode, locationId }` | Same route the festival staff console uses.                                                                                                                                      |

## Gaps where an existing route doesn't fit yet

- **Business access on Team:** the dashboard calls `PUT`/`DELETE /members/:id/businesses/:businessId`.
  The API has `PATCH`/`DELETE /businesses/:id/members/:businessMemberId`, which needs the
  business-membership id (not returned on `/members`) and has no route to grant new access.
- **Counter visit queue:** the dashboard asks for `GET /counter/visits?locationId=`. The API lists
  claims per checkpoint (`GET /checkpoints/:id/claims`); the Counter works per location.
- **Member detail:** `GET /members/:id` isn't served; the API only lists members.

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
| campaign     | `GET /campaigns/:id/links`                                                                                                                                                                                                                                                                                              |
| challenge    | `GET /challenges`                                                                                                                                                                                                                                                                                                       |
| contest      | `GET /contests`                                                                                                                                                                                                                                                                                                         |
| counter      | `GET /counter/activity`<br>`POST /counter/check-ins`<br>`GET /counter/members/:id`<br>`GET /counter/visits`                                                                                                                                                                                                             |
| coupon       | `GET /coupons`<br>`POST /coupons`<br>`GET /coupons/:id`<br>`GET /coupons/:id/analytics`<br>`GET /coupons/:id/codes`<br>`POST /coupons/:id/codes`<br>`GET /coupons/:id/codes/export`<br>`POST /coupons/:id/status`                                                                                                       |
| customer     | `GET /customers`<br>`GET /customers/:id`<br>`POST /customers/:id/consent/withdraw`<br>`GET /customers/:id/timeline`                                                                                                                                                                                                     |
| experiment   | `GET /experiments`<br>`GET /experiments/:id`<br>`POST /experiments/:id/start`<br>`POST /experiments/:id/stop`<br>`GET /experiments/options`                                                                                                                                                                             |
| gamification | `GET /achievements`<br>`GET /gamification/overview`<br>`PUT /gamification/settings`                                                                                                                                                                                                                                     |
| hunt         | `GET /treasure-hunts`<br>`GET /treasure-hunts/:id`<br>`POST /treasure-hunts/:id/:id`<br>`GET /treasure-hunts/:id/leaderboard`<br>`POST /treasure-hunts/:id/publish`                                                                                                                                                     |
| integration  | `GET /api-keys`<br>`GET /webhooks/:id`<br>`GET /webhooks/:id/deliveries`<br>`POST /webhooks/:id/deliveries`                                                                                                                                                                                                             |
| intelligence | `GET /intelligence/answers`<br>`POST /intelligence/answers/:id/proposal`<br>`POST /intelligence/ask`<br>`GET /intelligence/growth-plan`<br>`GET /intelligence/recommendations`<br>`POST /intelligence/recommendations/:id/decision`<br>`GET /intelligence/summary`                                                      |
| leaderboard  | `GET /leaderboards`                                                                                                                                                                                                                                                                                                     |
| loyalty      | `GET /loyalty/program`<br>`PUT /loyalty/program`                                                                                                                                                                                                                                                                        |
| place        | `GET /businesses/:id/activity`<br>`GET /locations/:id/activity`                                                                                                                                                                                                                                                         |
| play         | `POST /public/actions/verify`<br>`POST /public/campaigns/:id/join`<br>`GET /public/campaigns/:id/leaderboard`<br>`GET /public/campaigns/:id/me`<br>`POST /public/campaigns/:id/reward-claim`                                                                                                                            |
| settings     | `GET /audit-logs`                                                                                                                                                                                                                                                                                                       |
| sponsor      | `GET /sponsor-packages`<br>`DELETE /sponsor-packages/:id`<br>`GET /sponsors`                                                                                                                                                                                                                                            |
| team         | `POST /invitations/:id/resend`<br>`GET /members/:id`<br>`GET /members/:id/activity`<br>`PUT /members/:id/businesses/:id`                                                                                                                                                                                                |
