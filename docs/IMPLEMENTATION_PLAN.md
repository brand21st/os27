# Engage OS — Implementation Plan (Phase 01: Audit and migration plan)

Status: approved 2026-12-07 (D1–D6 as recommended) · M0, M1, M2, M3, M4, M5, M6, M7 done

This is the output of Phase 01. It records what exists today, the constraints found while
inspecting InsForge, the target structure, and the order in which the platform will be built.
M0 (monorepo move) and M1 (API skeleton) are complete on branch `feat/platform-foundation`.

> **Version note (M1):** NestJS is on **v12** (released Aug 2026). It is ESM-only and has built-in Standard Schema (zod) validation and OpenAPI conversion, so `nestjs-zod` is not used. The Nest CLI generators need Node 24.15+; the API builds with plain `tsc`, so the CLI is not required.

---

## 1. Repository audit

### 1.1 Which repository is Engage OS

| Folder                                                        | What it is                                                                                                                  | Decision                                          |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `D:\ENGAGE OYES - 2027\OS 2027` (`github.com/brand21st/os27`) | The Engage OS marketing site and waitlist.                                                                                  | **Becomes the Engage OS monorepo.**               |
| `D:\ENGAGE OYES - 2027\engageOyes`                            | A different product: "engageOyes", a social media scheduler. It uses Neon, NextAuth and Inngest and has an admin dashboard. | Leave it alone. Nothing is shared with Engage OS. |

### 1.2 What exists in `OS 2027` today

| Area     | Current state                                                                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend | Next.js 16.5 App Router, React 19.3, TypeScript, Tailwind **v4.3**, shadcn (base-nova, `@base-ui/react`), motion, lucide, recharts, zod v4.                               |
| Pages    | `/` is the landing page with 18 sections, interactive demos and a light theme. `/privacy` and `/terms` are legal pages.                                                   |
| APIs     | One server action, `app/actions/waitlist.ts`. It inserts into InsForge `waitlist` over REST using the admin key, and is protected by a honeypot field and zod validation. |
| Auth     | None. The nav "Sign in" opens a dialog that says "opens at launch".                                                                                                       |
| Database | One table, `public.waitlist`. RLS is on, and access is revoked from `anon` and `authenticated`. Migration: `migrations/20261207052430_create-waitlist.sql`.               |
| Env vars | `INSFORGE_BASE_URL` and `INSFORGE_API_KEY`, both server-only.                                                                                                             |
| Tests    | None yet.                                                                                                                                                                 |
| Tooling  | npm with `package-lock.json`. pnpm 10.22 is installed globally. Node 24.7. **Docker and Redis are not installed** on this machine.                                        |

**Working features to preserve:** the landing page and all its interactive sections, the waitlist submission (with duplicate handling), the legal pages and SEO metadata.

### 1.3 What the InsForge project provides (verified, not assumed)

| Capability          | Finding                                                                                                                                                                                                                        | Effect on the design                                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL          | Postgres 15.18. Extensions: `pgcrypto`, `pg_cron`, `vector`, `http`, `pg_stat_statements`. `db connection-string` returns a direct `postgres` superuser URL (TLS required).                                                    | Drizzle can connect directly. **The superuser bypasses RLS**, so the API must not run queries as it (see §4).                                              |
| Roles               | `postgres`, `project_admin`, `anon`, `authenticated`.                                                                                                                                                                          | We add restricted roles `engage_api` and `engage_worker`.                                                                                                  |
| Auth context in SQL | `auth.uid()` reads `request.jwt.claims ->> 'sub'`, and `auth.role()` reads `->> 'role'`. Both come from the `request.jwt.claims` setting.                                                                                      | On a direct connection, NestJS must set `request.jwt.claims` **per transaction** with `set_config(..., true)`. Otherwise RLS sees no user.                 |
| Auth tokens         | RS256 access tokens. The public JWKS is at `https://69xsree6.ap-southeast.insforge.app/.well-known/jwks.json`. Email/password and Google/GitHub OAuth are enabled. Email verification uses a code. **SMTP is not configured.** | NestJS verifies tokens locally against the JWKS using `jose`, with no network call per request. SMTP needs setting up before email codes go to real users. |
| Compute             | `compute` deploys Docker containers on Fly.io (scale-to-zero, regions). An image can be deployed with no local Docker.                                                                                                         | The API and worker **can run on InsForge Compute**. Railway is not needed.                                                                                 |
| AI                  | OpenRouter is called directly with the InsForge-provisioned key, stored server-side as `OPENROUTER_API_KEY`. The old proxy routes are deprecated.                                                                              | The `AiProvider` abstraction gets an OpenRouter implementation.                                                                                            |
| Storage / Realtime  | Available. No buckets or channels exist yet.                                                                                                                                                                                   | Used later for contest uploads and the live analytics board.                                                                                               |
| Redis               | InsForge does not provide one.                                                                                                                                                                                                 | BullMQ needs an external Redis (decision D2).                                                                                                              |

### 1.4 Conflicts with written guidance

- `AGENTS.md`, the InsForge template, says to lock Tailwind at 3.4. The existing site is built on Tailwind v4 and works. Downgrading it would break requirement 9 ("preserve working frontend"). **Plan: keep v4**, and record the exception in `AGENTS.md`.
- `AGENTS.md` tells agents to read `node_modules/next/dist/docs` before writing Next.js code. This still applies to `apps/web`.

---

## 2. Target structure

```
os27/  (renamed in package.json to "engage-os")
  apps/
    web/          ← current Next.js site moved here unchanged, then customer + admin UIs
    api/          ← NestJS 11 + Fastify, /api/v1, Swagger at /docs
    worker/       ← BullMQ processors + outbox relay
  packages/
    database/     ← Drizzle schema, pooled client, tenant-scoped transaction helper, repositories
    types/        ← shared domain types (ids, enums, money/points)
    validation/   ← zod schemas shared by api DTOs, sdk and web forms
    events/       ← versioned domain event contracts (zod) + type registry
    rules/        ← pure, side-effect-free rule evaluator (used by api and worker)
    sdk/          ← typed fetch client for /api/v1 generated from shared zod contracts
    config/       ← tsconfig/eslint/prettier presets, env schema helpers
    ui/           ← shadcn components shared by web surfaces (moved out of apps/web later)
  insforge/
    migrations/   ← SQL migrations applied with `insforge db migrations up`
    policies/     ← RLS policy files (applied via migrations; kept readable here)
    seeds/        ← Bathery Fest development seed (dev only)
  infrastructure/docker/  ← Dockerfiles for api and worker, docker-compose for local Redis
  docs/  tests/
```

Tooling: Turborepo and pnpm workspaces, TypeScript `strict`, ESLint and Prettier. Tests use Vitest for units, and Vitest with a real InsForge **branch database** for integration (see §7).

**Migration step for the existing site:** `git mv` everything into `apps/web`. Swap npm for pnpm. The landing page, waitlist action, routes and env vars move unchanged. The waitlist keeps writing through its existing server action, because it is marketing capture and not core business logic. Every _business_ operation goes through NestJS, and Next.js gets no API routes for business data.

---

## 3. Architecture summary

- **Modular monolith.** There is one NestJS process (`apps/api`) and one worker process (`apps/worker`). Both are built from the same packages. There are no microservices, no Kubernetes and no Kafka.
- **Request path:** web or mobile browser → `@engage/sdk` → NestJS `/api/v1` → guards (auth → org → role/permission) → service → `withTenant(tx)` → Postgres (RLS enforced).
- **Write path for critical operations** (checkpoint verify, points, claim, redeem): a single Postgres transaction does all of the following:
  1. writes the domain rows
  2. appends to the points ledger
  3. decrements inventory with a guarded `UPDATE`
  4. inserts into `domain_events`
  5. inserts into `outbox`

  Either all of it commits or none of it does. **Rewards consistency never depends on Redis or a worker.**

- **Async path:** the outbox relay in the worker takes pending outbox rows with `SELECT … FOR UPDATE SKIP LOCKED` and publishes them to BullMQ queues. Consumers are idempotent: they record `(consumer, event_id)` in `processed_events`. Retries use exponential backoff. After N attempts, events go to a dead-letter queue and a `failed_jobs` table, and an admin can replay them.
- **Rule engine:** campaign rules are versioned JSON validated by zod: `{ when: Condition, then: Action[] }`. Conditions form a closed set (visits, unique businesses, challenges, segment, points, participation, time window, verified purchases). Actions also form a closed set (award points, unlock reward or challenge, issue coupon, achievement, approved notification, tag). It is evaluated by a pure function. **No admin-supplied code ever runs.**
- **AI intelligence:** an `AiProvider` interface with an OpenRouter implementation. Insights are produced only from aggregated SQL metrics. Each stored recommendation holds its metrics, the evidence query, the analysis period and the model used. Executing a marketing action requires an approval record.

## 4. Tenant isolation and RLS with a direct connection

This is the main risk, so it is designed explicitly:

1. Migrations create the role `engage_api` with `LOGIN NOINHERIT NOBYPASSRLS` and no superuser rights. It is granted only the DML it needs, on `public` tables.
2. The API connects **as `engage_api`**. The superuser URL is used only by migrations.
3. Every request runs inside `withTenant({ userId, orgId, roles }, fn)`. This opens a transaction that calls:
   - `set_config('request.jwt.claims', '{"sub":…,"role":"authenticated"}', true)`
   - `set_config('app.org_id', …, true)`
   - then `SET LOCAL ROLE authenticated`

   Because both settings are transaction-local, they cannot leak to the next request when pooled connections are reused.

4. RLS policies check org membership through `SECURITY DEFINER` helpers, such as `public.is_org_member(org_id)` and `public.has_org_permission(org_id, perm)`. Every tenant table carries `organization_id` and uses **composite foreign keys** `(organization_id, id)`, so a row can never point at another tenant's row.
5. The worker connects as `engage_worker`. That role has narrow grants, and every job carries an explicit `organization_id`.
6. NestJS guards stay in place. RLS is the second line of defence, not the only one.
7. Integration tests assert that user A gets zero rows and a 404 from org B on every protected endpoint.

## 5. Security controls

- **Request handling:** JWKS token verification, organization, role and permission guards, rate limiting (`@nestjs/throttler`, Redis-backed in production), zod validation pipes, request correlation IDs, and idempotency keys (stored per org/route/key with the response hash).
- **Integrations:** API keys (hashed, prefix-identified, scoped per org) and HMAC-signed webhooks with timestamp tolerance.
- **Audit:** an append-only `audit_logs` table.
- **QR anti-abuse:**
  - Public entry QR codes are static per campaign.
  - Checkpoint verification uses short-lived (60–120 s) signed tokens shown on the **merchant's** screen, with a single-use nonce stored in the DB with a unique constraint.
  - A scan by itself is never treated as a visit. A visit is "verified" only after merchant confirmation (or another configured proof).
  - Abuse is limited per customer and per device per checkpoint.
- **Roles:** Super Admin, Org Owner, Org Admin, Business Owner, Business Staff, Festival Admin, Sponsor, Contest Judge and Customer. They map to permission strings in a table (`role_permissions`), not hard-coded `if`s.

## 6. Build order — vertical slice first

Each milestone ends with tests passing and a demo on a real InsForge database, not mocks.

| #     | Milestone                   | Done when                                                                                                                                                                                                                                                                              |
| ----- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0    | Monorepo move               | The site runs from `apps/web` under pnpm and Turborepo. Build, lint and the waitlist still work.                                                                                                                                                                                       |
| M1    | API skeleton                | NestJS + Fastify, env validation, structured logging (pino), `/health` and `/ready`, Swagger, error envelope, correlation IDs, graceful shutdown.                                                                                                                                      |
| M2    | Database foundation         | Roles, `withTenant`, core tables (organizations, members, roles/permissions, businesses, locations, customers, consents, audit_logs, domain_events, outbox, idempotency_keys), RLS policies and a tenant-isolation test suite. `processed_events` moves to M6 with the first consumer. |
| M3    | Auth + orgs + businesses    | The JWKS guard, org and permission guards, and APIs to create an org, invite a member, register a business, add a location and add a member to a business.                                                                                                                             |
| M4    | Campaigns + QR verification | Versioned campaign config, join campaign, checkpoints, merchant-issued expiring tokens, verified visit, replay and concurrency tests.                                                                                                                                                  |
| M5    | Points + rewards            | Wallet, immutable ledger, the rule engine (MVP conditions and actions), reward inventory, claim and single-use redemption token, merchant redeem, plus concurrency tests (no oversell, no double redeem, no negative balance).                                                         |
| M6    | Events + worker + analytics | Outbox relay, BullMQ queues, DLQ, idempotent consumers, campaign analytics aggregates, an admin live dashboard (InsForge Realtime) and a sponsor aggregate report.                                                                                                                     |
| M7    | Bathery Fest MVP UI         | Mobile-first visitor flow (join → discover → verify → progress → rewards), merchant verify/redeem screen, festival admin console and seed data.                                                                                                                                        |
| M8    | Deploy                      | Dockerfiles, InsForge Compute deploy of api and worker, hosted Redis, secrets, backups and DEPLOYMENT.md.                                                                                                                                                                              |
| Later | Remaining modules           | Challenges and quizzes, contests and judging, referrals, segmentation, automation, experiments, intelligence, integrations, notifications, billing.                                                                                                                                    |

Modules from the Phase 03 list are created **when a milestone needs them**, so there are no empty placeholders. The full deliverable docs (ARCHITECTURE.md, DATABASE_SCHEMA.md and the others) are written alongside the milestone that makes them true.

## 7. Testing approach

- Unit tests cover the rule evaluator, event contracts and token signing and verification.
- Integration tests run against an **InsForge backend branch** (`insforge branch`), so migrations and RLS are tested on real Postgres. They cover tenant isolation, unauthorized access, QR replay, concurrent checkpoint verification, duplicate points, concurrent claims, inventory exhaustion, duplicate redemption, event dedup, failed jobs and consent withdrawal.
- E2E runs the full vertical slice through the SDK.

## 8. Decisions needed before M0

| #   | Decision                                                                             | Recommendation                                                                                                          |
| --- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| D1  | Convert `OS 2027` (os27) into the monorepo, moving the site to `apps/web`.           | Yes, on a new branch `feat/platform-foundation`.                                                                        |
| D2  | Where Redis lives. Docker and Redis are not installed locally.                       | Install **Docker Desktop** for local Redis, and use a managed Redis (e.g. Upstash) in production.                       |
| D3  | Run the API and worker on InsForge Compute (Fly.io), which is supported.             | Yes.                                                                                                                    |
| D4  | Keep Tailwind v4 despite the AGENTS.md "3.4" note.                                   | Yes, to preserve the working site.                                                                                      |
| D5  | Create restricted DB roles and run integration tests on an InsForge branch.          | Yes. The production DB only gets additive migrations.                                                                   |
| D6  | Visitor login method. SMTP is not set up, so email codes won't reach real users yet. | Configure SMTP (or phone OTP if InsForge enables it) before the festival. Use email/password and Google in development. |
