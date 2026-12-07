# Engage OS

The AI-powered growth operating system that connects offline and online customer interactions,
campaigns, rewards and gamification.

## Layout

| Path | What |
|---|---|
| `apps/web` | Next.js marketing site and (later) customer, merchant and admin apps |
| `apps/api` | NestJS + Fastify API (coming in M1) |
| `apps/worker` | BullMQ background workers (coming in M6) |
| `packages/*` | Shared packages (database, events, validation, sdk …) |
| `insforge/` | InsForge migrations, RLS policies and seeds |
| `docs/` | Architecture and implementation plan |

## Getting started

Requires Node 22+ and pnpm 10.

```bash
pnpm install
cp apps/web/.env.example apps/web/.env.local   # fill in InsForge values
pnpm dev                                        # web on http://localhost:3002
```

Other commands: `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm format`.

## Database

Migrations live in `insforge/migrations` and are applied with the InsForge CLI from the
`insforge/` folder (link it once with `npx -y @insforge/cli link` inside `insforge/`):

```bash
pnpm db:migration:new <hyphen-name>
pnpm db:migrate
```
