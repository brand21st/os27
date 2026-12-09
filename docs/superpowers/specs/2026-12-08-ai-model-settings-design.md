# AI model settings for platform admins — design

Date: 2026-12-08 · Status: draft for approval

## Why

Platform admins need to switch AI models quickly, for example when a model gets worse or more
expensive, without redeploying the API. Today the OpenRouter key and the single model come from
environment variables (`OPENROUTER_API_KEY`, `OPENROUTER_MODEL` in `apps/api/src/config/env.ts`),
so any change means a redeploy.

## Goals

- A platform admin can set the OpenRouter API key and pick a model for each of three **slots**:
  - **App intelligence**: default a Claude model (today's `anthropic/claude-opus-5.5`)
  - **Writing**: default a GPT model
  - **Image generation**: default a Gemini image model
- Changes reach every API instance within about 30 seconds, with no redeploy or restart.
- Each slot can be tested before or after saving.
- Every change is recorded with who made it and what changed.

## Non-goals (this round)

- No writing or image features for end users. The slots are ready to use, but the only caller
  today is the treasure-hunt planner, which uses **App intelligence**.
- No per-organization model choices, usage or cost tracking per slot, fallback models, or
  automatic failover.
- No rotation of the encryption key.
- No two-step verification requirement for admin writes. The proposed admin API in
  `apps/web/lib/admin/admin-queries.ts` mentions it, but no 2FA exists yet. *(Builder call:
  leave a TODO next to the endpoint.)*

## Anti-goals

- The key must never be returned by the API, written to logs, or stored in the audit log. Only
  its last 4 characters may be shown.
- A bad save must not take AI down silently: tests catch it before saving, and the audit log
  shows what to roll back to.
- Existing deployments must keep working unchanged when nothing has been saved yet.

## Approaches considered

| Approach | Trade-off | Decision |
| --- | --- | --- |
| **A. Settings table owned by the API**, with admin endpoints and a 30-second cache in the provider | Follows the existing web → API → DB pattern; one new secret; changes take up to 30 seconds | **Chosen** |
| B. Same table, written directly by the web through the InsForge SDK and RLS | Less API code, but validation and the encryption key are split across two apps, and it breaks the pattern of the web never writing to business tables | Rejected |
| InsForge secrets for the key | Secrets reach Compute only at deploy, so changes need a redeploy, which defeats the purpose | Ruled out |
| Postgres `LISTEN/NOTIFY` for instant switching | More moving parts for a gain you'd barely notice | Not now |

## Design

### Data — new migration `insforge/migrations/<ts>_ai-model-settings.sql`

One single-row table:

```sql
create table public.platform_ai_settings (
  id                 boolean primary key default true check (id),  -- single row
  openrouter_key_enc text,          -- AES-256-GCM ciphertext (base64: iv | tag | data); null = use env
  openrouter_key_last4 text,
  intelligence_model text,          -- null = fall back (see Resolution)
  writing_model      text,
  image_model        text,
  version            integer not null default 1,
  updated_by         uuid,
  updated_at         timestamptz not null default now()
);
```

- RLS enabled with no policies and no table grants: all access goes through `security definer`
  functions (`engage_get_ai_settings`, `engage_update_ai_settings`, admin-only). Seed the single
  row in the migration.
- **Runtime read:** AI calls run as ordinary users (for example an org member planning a hunt),
  so the provider reads through a `security definer` function, `engage_ai_runtime_settings()`,
  granted to `engage_api`. It returns the models and the **encrypted** key; decryption happens
  only in the API.
- Follow the grant and role conventions in `docs/DATABASE.md`. Add the new table to the
  tenant-isolation suite in `packages/database` (non-admins can't read it).

### Secrets

- New optional env var `AI_SETTINGS_ENCRYPTION_KEY` (32 bytes, base64), added to `env.ts` and
  `.env.example`.
- If it's missing, models can still be saved, but saving a key returns
  `AI_ENCRYPTION_NOT_CONFIGURED` with a clear message.
- `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` stay as fallbacks.

### Resolution (per AI call)

- **Key:** stored key, else `OPENROUTER_API_KEY`, else `not_configured` (503, as today).
- **App intelligence model:** stored value, else `OPENROUTER_MODEL`.
- **Writing and Image models:** stored value, else built-in defaults in code. *(Builder: pick
  current GPT and Gemini-image IDs from the OpenRouter catalogue at build time.)*
- The settings row is cached in memory for 30 seconds per API instance. A save clears the cache
  on the instance that handled it right away. If the database read fails, use the last cached
  value; if there is none, use the env and default fallbacks and log a warning.

### API (NestJS, `apps/api/src/ai/` plus a new admin module)

- **Admin check follows the existing failed-jobs pattern** (`engage_list_failed_jobs`): admin-only
  database functions raise `FORBIDDEN` (403) for non-admins, and endpoints that touch no table
  (catalogue, test) check `engage_is_platform_admin()` first. *(Changed during planning from a
  new guard with 404s, so there is one admin pattern.)*
- **Endpoints** (`/api/v1/admin/ai-settings`, all `@PlatformAdmin()`, zod-validated like the
  others):
  - `GET /admin/ai-settings`: the three models (with whether each is stored or a fallback),
    `keySource` (`stored` | `env` | `none`), `keyLast4`, `version`, `updatedBy`, and
    `updatedAt`.
  - `PUT /admin/ai-settings`: `{ version, intelligenceModel?, writingModel?, imageModel?,
    openrouterKey?: string | null }`. A null key removes the stored key, which falls back to env.
    A stale `version` returns 409 `CONFLICT` (optimistic locking). The API checks that each model
    ID is in the catalogue and fits its slot: text output for intelligence and writing, image
    output for image.
  - `GET /admin/ai-settings/catalogue`: proxies OpenRouter `GET /api/v1/models`, cached for 1
    hour, trimmed to `id`, `name`, input and output modalities, `pricing`, and `context_length`.
  - `POST /admin/ai-settings/test`: `{ target: "key" | "intelligence" | "writing" | "image",
    model?, openrouterKey? }`, so unsaved form values can be tested.
    - **Key test:** OpenRouter `GET /api/v1/key`; returns valid or invalid and the credit or
      limit info.
    - **Text slot test:** a tiny completion ("Reply with OK", a few tokens).
    - **Image slot test:** one small image; returns it as a data URL for preview.
    - Each test returns `{ ok, latencyMs, message }`, mapped from `AiProviderError` reasons.
    - Rate limit: reuse `treasure-hunts/rate-limit.ts`, about 10 tests per minute per admin.
- **Audit:** each successful `PUT` writes an `audit_logs` row:
  - `organization_id` is null, and the action is `ai_settings.updated`.
  - Metadata: `{ changes: { <slot>: { from, to } }, key: "set" | "removed" | "unchanged",
    keyLast4 }`.
  - The admin security-events endpoint (not built yet) will surface these rows.
- **Provider (`ai-provider.ts`):**
  - `JsonCompletionRequest` gains an optional `slot: "intelligence" | "writing"` (default
    `intelligence`), so the hunt planner needs no change.
  - Add `generateImage({ prompt, aspectRatio? }) → { mimeType, base64 }`, which calls OpenRouter
    chat completions with `modalities: ["image", "text"]` on the image slot. For now only the
    image test uses it.
  - Key and model come from a new `AiSettingsService` (the cache above) instead of `ENV`.
  - Register the provider in a shared `AiModule` instead of inside `TreasureHuntsModule`.
- Update `docs/API.md` with the endpoints and error codes.

### Web (`apps/web`)

- New nav item **AI models** (`/admin/ai-models`) in `ADMIN_NAV` (`admin-shell.tsx`).
- New page `components/admin/ai-models-page.tsx`, following the other admin pages:
  - Contracts go in `lib/admin/contracts.ts`, react-query hooks in `admin-queries.ts`, and a
    demo-mode fallback in `demo-admin.ts`.
- Layout:

```
AI models
─────────────────────────────────────────────────────
OpenRouter key   •••• a91f  (stored)   [Replace] [Remove] [Test]
─────────────────────────────────────────────────────
App intelligence [anthropic/claude-opus-5.5    ▾] $/M in·out  [Test]
Writing          [openai/gpt-…                 ▾] $/M in·out  [Test]
Image generation [google/gemini-…-image        ▾] $/image     [Test]
                                              [Discard] [Save]
Last changed by ana@… · 2 min ago      Changes apply within 30 seconds.
```

- Model pickers are searchable comboboxes filled from the catalogue, filtered by slot (only
  image-output models for the image slot). Each shows the price.
- A row using a fallback is labelled "Default (from server settings)".
- **Replace** shows a password field. The typed key is never shown again after saving.
- **Save** is disabled until something changes. On a 409, show "Someone else changed these
  settings. Reload to see their changes."
- The image test shows a thumbnail of the generated image.

## Testing

- **Unit tests:** resolution order and fallbacks; cache expiry and clearing on save; AES-GCM
  round-trip; rejecting a mismatched model and slot; audit metadata never contains the key.
- **API e2e tests** (pattern from `apps/api/test/*.e2e.test.ts`):
  - A non-admin gets 404 on every admin route; an admin can read and update.
  - A version conflict returns 409.
  - The planner uses the new model after a save (with a stubbed fetch).
  - Removing the key falls back to env.
- **Database:** the tenant-isolation suite covers the new table and function.
- **Web:** unit tests of the page's pure logic (slot filtering, building the save body); the web
  test setup has no DOM.

## Left to the builder

- Exact default model IDs for Writing and Image (check the catalogue).
- Combobox component choice (use what the dashboard already uses).
- Whether `version` is bumped by a trigger or in the `UPDATE`.

## Calls made during design (not explicitly discussed)

- Model lists come from the live OpenRouter catalogue, filtered by slot.
- Changes apply within 30 seconds, through the cache.
- The stored key is encrypted with a new env secret and shown only as its last 4 characters.
  Removing it falls back to env.
- Each change is recorded in `audit_logs` as a platform-level row.
- Tests run on unsaved values; the image test costs one small generation.
- Non-admins get 403 `FORBIDDEN` (existing admin pattern). Concurrent saves use optimistic locking (409).
- `generateImage` exists now, but only the test calls it.
