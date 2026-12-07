# Festival screens (M7)

The Bathery Fest MVP is three sets of screens in `apps/web`, all backed by the API routes in
[API.md](API.md). Nothing here talks to the database or holds a secret: the browser signs in
with the InsForge SDK and sends the access token to the API, which enforces tenancy and
permissions.

## Sign-in

- `lib/insforge.ts` creates the browser-only InsForge client from `NEXT_PUBLIC_INSFORGE_URL`
  and `NEXT_PUBLIC_INSFORGE_ANON_KEY`. Without them, every screen says sign-in isn't set up.
- `lib/auth/auth-context.tsx` restores the session on load from InsForge's refresh cookie. While
  signed out this shows up as a `401` from `/api/auth/refresh` in the network panel, which is
  expected.
- `apiFetch` adds `Authorization: Bearer <token>` and, for dashboard calls, the
  `X-Organization-Id` of the selected organization. Visitor calls send no organization. On
  `401 SESSION_EXPIRED` it refreshes once and retries.
- `/sign-in?next=/path` covers email and password, sign-up with the emailed 6-digit code, and
  Google. `next` must be a same-site path. Google needs the web origin in InsForge's allowed
  redirect URLs.

## Visitor screens (phone first)

| Route                             | What it does                                                                                                | API                                                                                                                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `/c/:campaignId`                  | The passport: dates, join button, one stamp per stall, points, rewards and how to collect.                  | `GET /public/campaigns/:id` or `/me/campaigns/:id`, `…/rewards`, `POST /campaigns/:id/join`, `POST /rewards/:id/claim` |
| `/v/:token`                       | Opened by scanning a stall's rotating code. Stamps the passport as soon as the visitor is signed in.        | `POST /visits/verify`                                                                                                  |
| `/c/:campaignId/checkpoint/:code` | Printed stall sign (staff-confirmed campaigns): shows a 4-digit code and waits for staff.                   | `POST /visit-claims`, `GET /visit-claims/:id` (polls)                                                                  |
| `/me`                             | Points per organiser, rewards ready to collect (with staff code) and past rewards.                          | `GET /me/wallets`, `GET /me/reward-claims`                                                                             |
| `/r/:token`                       | Reward pass: a QR of its own URL for staff to scan. "Show reward pass" on `/me` issues a fresh token first. | `POST /me/reward-claims/:id/token`                                                                                     |
| `/qr/unavailable`                 | Where a paused or ended short link lands.                                                                   |                                                                                                                        |

`/b/:id`, `/l/:id/check-in` and `/c/:id/coupon/:code` are short-link destinations without a
visitor feature yet; they explain that and point back to the passport.

## Stall screen (`/staff`)

For business staff and organisers. Pick the organisation and stall, then:

- **Stamp passports.** A QR of `verifyUrl` from `POST /checkpoints/:id/tokens` (60 s tokens,
  replaced about 10 s before expiry). Next to it, pending visit requests from printed signs with
  Confirm and Decline (`GET /checkpoints/:id/claims` every 4 s, `POST /visit-claims/:id/confirm|reject`).
- **Hand over rewards.** Type the 6-character staff code or paste the reward pass link, check it
  (`GET /redemptions/lookup`), then mark it collected (`POST /redemptions` with the stall's
  location). Already-collected, expired and wrong-stall rewards are refused before the button.

## Festival workspace (`/dashboard/festival`)

The organiser's view, shown in the dashboard's live mode:

- Totals for the range (`GET /analytics/overview`), stamps by stall (`GET /checkpoints`), and the
  sponsor view with small counts hidden (`GET /analytics/sponsor-report`).
- **Live updates.** `GET /analytics/live` returns the organisation's realtime channel; the page
  subscribes with the InsForge Realtime SDK and refetches when `stats_updated` arrives. The
  message is only a signal; figures always come from the API. The overview page does the same.
- Failed background jobs with Replay, visible to platform admins only (others get `403` and the
  section is hidden).

The dashboard's own overview now reads `GET /dashboard/overview`. A signed-in user with no
organisation is offered "Create organisation" or the Bathery Fest sample.

## Sample data

`packages/fixtures` (`@engage/fixtures`) creates Bathery Fest 2027 through the public API, so it
goes through the same permission checks as a person would:

- an organisation (`bathery-fest-2027`) owned by the caller;
- six fictional stalls, each a business with one location;
- three rewards: a tote bag (40 points, 4 stamps, pick up at the info desk), a free filter coffee
  (20 points) and 10% off at the spice stall;
- the "Bathery Fest Passport" campaign (rotating QR, 10 points per stamp), published.

Every step looks up what exists first, so running it again changes nothing and returns
`created: false`. It runs from the dashboard ("Set up Bathery Fest sample") or in tests
(`apps/api/test/fixtures.e2e.test.ts`, which also walks a visitor through join, stamp, a
replayed token and a refused claim).

## Known limits

- Realtime channels are per organisation; InsForge lets any subscriber of an enabled channel
  also publish to it, so a message is treated only as "refetch now".
- The dashboard infers the organisation type: more than one business reads as a festival.
- `/dashboard/overview` is organisation-wide; the business filter doesn't narrow it yet.
- Dashboard write actions that were demo-only before M7 (`LIVE_WRITES`) are unchanged.
