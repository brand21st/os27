# API

Base URL: `/api/v1`. Swagger UI at `/docs` (JSON at `/docs/json`) outside production.

## Calling the API

| Header                           | When                           | What                                                                                                                                                      |
| -------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Authorization: Bearer <token>`  | Every route except `/health/*` | The InsForge access token from the SDK (`accessToken` after sign-in).                                                                                     |
| `X-Organization-Id: <uuid>`      | Organization routes            | The organization the request acts on. Get the list from `GET /organizations`.                                                                             |
| `Idempotency-Key: <8–128 chars>` | Optional on POST               | Makes retries safe. The first response is stored for 24 hours and replayed (`idempotent-replayed: true`). Reusing a key for a different body returns 422. |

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

Only `treasure_hunt` and `digital_passport` campaigns can be published so far
(`CAMPAIGN_TYPE_NOT_AVAILABLE`), and only with `rotating_qr` or `merchant_confirm` verification
(`VERIFICATION_NOT_AVAILABLE`). Other types can be saved as drafts.

### Customers (signed in, no organization header)

| Method and path             | Notes                                                                                                           |
| --------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `GET /public/campaigns/:id` | No sign-in. Published or paused campaigns only: branding, window, verification method, checkpoints.             |
| `GET /me/campaigns/:id`     | Same, plus `me: { joined, visits[] }`.                                                                          |
| `POST /campaigns/:id/join`  | `{ consents?: ["marketing_email" \| "marketing_sms" \| "marketing_whatsapp" \| "analytics"] }`. Safe to repeat. |
| `POST /visits/verify`       | `{ token }` from the staff screen (`/v/<token>` in the web app).                                                |
| `POST /visit-claims`        | `{ qrCode }` after scanning a checkpoint code. Scanning again returns the same pending request.                 |
| `GET /visit-claims/:id`     | Poll until `confirmed`, `rejected` or `expired` (10 minutes).                                                   |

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

## Invitations without email (for now)

SMTP isn't configured yet (decision D6), so `POST /invitations` returns `acceptUrl`
(`<WEB_APP_URL>/invite/<token>`) for the inviter to share. The web app's `/invite/[token]` page
should sign the user in, then call `POST /invitations/accept` with the token.
