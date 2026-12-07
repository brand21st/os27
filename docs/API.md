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

Campaign counts, check-points and visit analytics in these responses are `0`/`null`/`[]`
until M4 (campaigns) and M6 (analytics).

Every change writes an audit log row, a domain event and an outbox message in the same
transaction (`business.created`, `business.approved`, `invitation.accepted`, …).

## Invitations without email (for now)

SMTP isn't configured yet (decision D6), so `POST /invitations` returns `acceptUrl`
(`<WEB_APP_URL>/invite/<token>`) for the inviter to share. The web app's `/invite/[token]` page
should sign the user in, then call `POST /invitations/accept` with the token.
