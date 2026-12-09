# Deployment (M8)

Production runs on InsForge:

| Piece          | Where                                              | Name / URL                                |
| -------------- | -------------------------------------------------- | ----------------------------------------- |
| API            | InsForge Compute (Fly.io), region `sin`, always on | service `engage-api`                      |
| Worker         | InsForge Compute (Fly.io), region `sin`, always on | service `engage-worker`                   |
| Web app        | InsForge Compute (Fly.io), region `sin`, always on | service `engage-web` (Next.js standalone) |
| Database       | The InsForge project's Postgres (ap-southeast)     | roles `engage_api`, `engage_worker`       |
| Redis          | Upstash, Mumbai (`ap-south-1`), TLS (`rediss://`)  | BullMQ queues, prefix `engage`            |
| Auth, realtime | The InsForge project                               | `INSFORGE_URL`                            |

Live URLs are recorded in [Current deployment](#current-deployment) below.

## Secrets

Nothing secret is committed or baked into an image. Each service reads its settings from env vars
stored (encrypted) on the service:

| File (gitignored)             | Used for                        | Holds                                                                                                     |
| ----------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `apps/api/.env.production`    | `--env-file` on `engage-api`    | `engage_api` DB URL, `QR_VISITOR_SECRET`, URLs                                                            |
| `apps/worker/.env.production` | `--env-file` on `engage-worker` | `engage_worker` DB URL, `REDIS_URL`, `PUBLIC_WEB_URL`, `MESSAGE_SENDER`, VAPID keys, `OPENROUTER_API_KEY` |
| `apps/web/.env.production`    | build of `engage-web`           | public `NEXT_PUBLIC_*` values only (compiled into the bundle)                                             |

Rules:

- The API and worker use their restricted roles (`pnpm db:provision`), never the superuser or
  `project_admin` URL.
- `PUBLIC_WEB_URL` is the web app's public origin: flow messages link to `<PUBLIC_WEB_URL>/u/<token>`
  to unsubscribe. `MESSAGE_SENDER=log` (default) only logs messages; no real provider is wired yet.
- `QR_VISITOR_SECRET` is 48 random characters; changing it restarts unique-visitor counts.
- Web push: generate one VAPID key pair (`pnpm --filter @engage/worker vapid-keys`). The worker
  gets `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`; the API gets only
  `VAPID_PUBLIC_KEY`. Changing the pair invalidates every browser subscription.
- AI journey steps use the worker's `OPENROUTER_API_KEY` (server-only). Without it every AI step
  takes its fallback.
- The InsForge API key is server-only. In the web app it is read only by the waitlist server
  action (`INSFORGE_API_KEY`), never by a `NEXT_PUBLIC_*` variable.
- To rotate one value without touching the rest:
  `npx -y @insforge/cli compute update <service-id> --env-set KEY=value` (from `insforge/`).
  `compute list` shows the ids. Env values can't be read back, so keep the gitignored file current.

## Deploying the API and worker

Needs the InsForge CLI linked to the project (run from `insforge/`) and `flyctl` on PATH. The
image is built on Fly's remote builder, so Docker isn't needed locally.

```bash
pnpm deploy:prepare api        # turbo prune -> deploy/.out/api (+ Dockerfile)
cd insforge
npx -y @insforge/cli compute deploy ../deploy/.out/api --name engage-api \
  --port 8080 --region sin --always-on --memory 512 --env-file ../apps/api/.env.production
```

Same for the worker with `worker` / `engage-worker` / `../apps/worker/.env.production`. The worker
serves only its health check on port 8080; it must be `--always-on` because the outbox relay and
consumers run continuously.

Re-running `compute deploy` with the same `--name` rebuilds and restarts that service in place
(a few seconds of downtime). Both services drain on `SIGTERM`: the API reports not-ready for
`SHUTDOWN_DRAIN_MS` before closing, and the worker finishes in-flight jobs.

How the images are built (`apps/*/Dockerfile`): `pnpm install --frozen-lockfile` from the pruned
lockfile, `turbo build` of the service and its workspace dependencies, then
`pnpm deploy --prod` into a slim `node:24-alpine` image that runs as the `node` user. Each
package's `files: ["dist"]` decides what ships.

## Deploying the web app

The web app runs as a third Compute service, from `apps/web/Dockerfile` (Next.js
`output: "standalone"`, enabled only by `NEXT_OUTPUT=standalone` in the image build).

```bash
pnpm deploy:prepare web        # turbo prune + public.env from apps/web/.env.production
cd insforge
npx -y @insforge/cli compute deploy ../deploy/.out/web --name engage-web   --port 8080 --region sin --always-on --memory 512
```

`NEXT_PUBLIC_*` values are compiled into the browser bundle, so they must exist when the image is
built; Compute has no build arguments. The prepare step therefore copies **only** the
`NEXT_PUBLIC_*` lines of the gitignored `apps/web/.env.production` into `public.env` in the
build context. It refuses to run if `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_INSFORGE_URL` or
`NEXT_PUBLIC_INSFORGE_ANON_KEY` is missing. Change one, then redeploy.

| Variable                        | Value                           |
| ------------------------------- | ------------------------------- |
| `NEXT_PUBLIC_API_URL`           | `<API URL>/api/v1`              |
| `NEXT_PUBLIC_INSFORGE_URL`      | the InsForge project URL        |
| `NEXT_PUBLIC_INSFORGE_ANON_KEY` | the project's anon key (public) |

The marketing site's waitlist form also needs `INSFORGE_BASE_URL` and `INSFORGE_API_KEY` at
runtime. They are server secrets, so set them on the service, never in `public.env`:
`compute update <engage-web id> --env-set INSFORGE_BASE_URL=… --env-set INSFORGE_API_KEY=…`.
Until then the form shows an error and logs that they're missing.

**InsForge hosting (Vercel) instead.** `pnpm deploy:prepare web-hosting` stages a copy of
`apps/web` with `@engage/fixtures` vendored as a `file:` dependency, ready for
`deployments deploy ../deploy/.out/web-hosting` with the same `NEXT_PUBLIC_*` values passed via
`--env`. On 2026-12-07 that failed on InsForge's side (`Failed to upload deployment file`;
`deployments env list` said the Vercel credentials were gone), which is why the web app runs on
Compute.

## Wiring the URLs together

After the first deploy of each piece, point them at each other and restart the API:

| Service      | Setting               | Value                |
| ------------ | --------------------- | -------------------- |
| `engage-api` | `CORS_ORIGINS`        | the web app's origin |
| `engage-api` | `WEB_APP_URL`         | the web app's origin |
| `engage-api` | `SHORT_LINK_BASE_URL` | `<API URL>/q`        |
| web          | `NEXT_PUBLIC_API_URL` | `<API URL>/api/v1`   |

Also add the web origin to InsForge's allowed auth redirect URLs so Google sign-in can return.

QR codes printed before a URL change keep their old address. Print festival QR codes only after
`SHORT_LINK_BASE_URL` points at the final domain.

## Checking a deploy

```bash
curl -s <API URL>/health/ready          # 200 with database up
curl -s <worker URL>/health/ready       # 200 when the relay and consumers are running
npx -y @insforge/cli compute events <service-id>   # from insforge/: starts, exits, restarts
```

Then open the web app, sign in, and check the dashboard loads and the overview shows "Live".

## Database changes

Migrations are applied separately from deploys, with the InsForge CLI from `insforge/`
(`pnpm db:migrate`). They are additive only: ship the migration first, then the code that uses it,
so the running version keeps working during the rollout.

## Backups

InsForge takes the project's automatic backups. Before a risky migration or the festival, take a
manual one:

```bash
cd insforge
npx -y @insforge/cli backups create --name "before <change>"
npx -y @insforge/cli backups list
```

This needs a platform login (`npx -y @insforge/cli login`); a project linked only by API key
reports that backups are unavailable. `backups restore <id>` overwrites the whole database, so
only an owner should run it, and only after taking a fresh backup.

Redis holds only queued work. If it's lost, nothing is: events stay in the database outbox until
the relay enqueues them, and consumers skip work they already did.

## Rolling back

- Code: check out the previous commit and run the deploy commands again.
- A bad env value: `compute update <id> --env-set KEY=<old value>`.
- Pausing a service: `compute stop <id>`; `compute start <id>` resumes it.

## Current deployment

As of 2026-12-07:

| Service         | Status                                                  | URL                                                                |
| --------------- | ------------------------------------------------------- | ------------------------------------------------------------------ |
| `engage-api`    | Running; `/health/ready` 200 with database up           | https://engage-api-e8f5456a-399d-4b1d-9e0d-5f103ed9b49e.fly.dev    |
| `engage-web`    | Running; pages 200, bundle points at the API above      | https://engage-web-e8f5456a-399d-4b1d-9e0d-5f103ed9b49e.fly.dev    |
| `engage-worker` | Running; `/health/ready` 200 with database and Redis up | https://engage-worker-e8f5456a-399d-4b1d-9e0d-5f103ed9b49e.fly.dev |

Redis is the Upstash database `EngageOyes` (free tier, AWS `ap-south-1` Mumbai, TLS). The free tier
allows 500k commands a month; check usage on the database's page in the Upstash console before the
festival and upgrade if it's close.

The API's `CORS_ORIGINS` and `WEB_APP_URL` are the web URL above, and `SHORT_LINK_BASE_URL` is
`<API URL>/q`. Cross-origin requests from any other origin are refused.

Open items:

1. Add the web URL to InsForge's allowed auth redirect URLs so Google sign-in can return to it.
2. Log the CLI in to the platform (`npx -y @insforge/cli login`) so backups can be listed and
   taken.
3. The waitlist form needs `INSFORGE_BASE_URL` and `INSFORGE_API_KEY` on `engage-web`.
4. Before printing festival QR codes, move the API and web app to their final domains: printed
   codes keep the address they were made with.
