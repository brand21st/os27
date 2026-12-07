# Engage OS

The AI-powered growth operating system that connects offline and online customer interactions,
campaigns, rewards and gamification.

## Layout

| Path          | What                                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------- |
| `apps/web`    | Next.js site, dashboard, and the festival visitor and stall screens ([docs/FESTIVAL.md](docs/FESTIVAL.md)) |
| `apps/api`    | NestJS 12 + Fastify API — `/api/v1/*`, health at `/health/live` and `/health/ready`, Swagger at `/docs`    |
| `apps/worker` | BullMQ worker: outbox relay, event consumers and analytics roll-ups ([docs/EVENTS.md](docs/EVENTS.md))     |
| `packages/*`  | Shared packages (database, events, validation, sdk …)                                                      |
| `insforge/`   | InsForge migrations, RLS policies and seeds                                                                |
| `docs/`       | Architecture and implementation plan                                                                       |

## Getting started

Requires Node 22+ and pnpm 10.

```bash
pnpm install
cp apps/web/.env.example apps/web/.env.local   # fill in InsForge URL and anon key
cp apps/api/.env.example apps/api/.env
pnpm dev                                        # web on :3002, API on :4000
cp apps/worker/.env.example apps/worker/.env    # optional: needs Redis
pnpm worker:dev                                 # outbox relay + consumers, health on :4100
```

Other commands: `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm format`.
Production deploys (InsForge Compute) are described in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## API conventions

- Business routes: `/api/v1/<resource>`. Health: `/health/live`, `/health/ready` (503 while draining on shutdown).
  Printed QR short links: `/q/:code` (302 to the code's destination).
- Validation: zod schemas on route params via `@Body({ schema })` (NestJS 12 Standard Schema), also used for OpenAPI.
- Errors: `{ error: { code, message, details?, requestId } }` with stable codes (`VALIDATION_FAILED`, `NOT_FOUND`, …).
- Every response carries `x-request-id` (a valid incoming one is reused) and logs use the same ID.
- Auth: `Authorization: Bearer <InsForge access token>`; organization routes also need
  `X-Organization-Id`. POSTs accept `Idempotency-Key`. Endpoints and error codes are in [docs/API.md](docs/API.md).
- The API is ESM (`"type": "module"`); relative imports end in `.js`.

## Database

Migrations live in `insforge/migrations` and are applied with the InsForge CLI from the
`insforge/` folder (link it once with `npx -y @insforge/cli link` inside `insforge/`):

```bash
pnpm db:migration:new <hyphen-name>
pnpm db:migrate
```

The API connects as the restricted `engage_api` role and the worker as `engage_worker`, never the
superuser. Create them or rotate a password with `pnpm db:provision` (needs `DATABASE_ADMIN_URL`, plus
`ENGAGE_API_DB_PASSWORD` and/or `ENGAGE_WORKER_DB_PASSWORD`, in the shell; a role whose variable is
unset keeps its password, and nothing is written to disk). `pnpm --dir packages/database test` runs the tenant-isolation suite against an embedded
Postgres 15 that mimics InsForge — no Docker needed. See [docs/DATABASE.md](docs/DATABASE.md).
