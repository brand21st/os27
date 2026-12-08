# AI Model Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Platform admins set the OpenRouter key and pick a model for three slots (app intelligence, writing, image generation) from the admin console. Changes take effect within 30 seconds, with no redeploy.

**Architecture:**
- A single-row `platform_ai_settings` table that only `security definer` functions can reach.
- The API's AI provider resolves the key and model per slot through a 30-second cache, falling back to today's env vars.
- Admin endpoints under `/api/v1/admin/ai-settings`, and an **AI models** admin page that reads them.

**Tech Stack:** InsForge Postgres migrations, Drizzle, NestJS 12 + Fastify, zod, vitest (embedded Postgres for API and database tests), Next.js + TanStack Query in `apps/web`, OpenRouter HTTP API.

**Spec:** `docs/superpowers/specs/2026-12-08-ai-model-settings-design.md`

## Global Constraints

- The OpenRouter key is never returned by the API, logged, or written to `audit_logs`. Only its last 4 characters are exposed.
- With no saved settings, behaviour is identical to today: `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` (default `anthropic/claude-opus-5.5`).
- The cache TTL is `30_000` ms. The catalogue cache TTL is `3_600_000` ms. Test endpoints allow 10 requests per minute per admin.
- Slots: `"intelligence" | "writing" | "image"`. Intelligence and writing need models with `"text"` in their output modalities; image needs `"image"`.
- Errors use the existing `{ error: { code, message } }` shape. New codes: `VERSION_CONFLICT` (409), `MODEL_NOT_AVAILABLE` (422), `AI_ENCRYPTION_NOT_CONFIGURED` (503), `AI_CATALOGUE_UNAVAILABLE` (503). Non-admins get 403 `FORBIDDEN`.
- Encryption is AES-256-GCM with the env secret `AI_SETTINGS_ENCRYPTION_KEY`: base64 of exactly 32 bytes, optional.
- The API is ESM, so relative imports end in `.js`. Run prettier only on touched files.

## Review Focus

1. **A pasted key with spaces or a trailing newline** is trimmed before it's stored. A blank key is rejected (`VALIDATION_FAILED`), never stored as an empty key. Pinned in Task 5.
2. **A saved model that later disappears from OpenRouter's catalogue** is still returned by `GET`, flagged `available: false`. The page shows it as "No longer offered" instead of an empty picker. Pinned in Tasks 5 and 6.
3. **An encryption secret that's missing or changed after a key was stored:** the runtime falls back to the env key and logs one error instead of crashing. `GET` reports `keyReadable: false`. Pinned in Task 3.
4. **OpenRouter's catalogue unreachable during a save:** returns `AI_CATALOGUE_UNAVAILABLE`, nothing is saved, and the version is unchanged. Pinned in Task 5.
5. **An image model that replies with text only:** the image test returns `{ ok: false, message: "The model returned no image." }`, not a 500. Pinned in Task 4.

---

### Task 1: Settings table, admin functions and runtime function

**Files:**
- Create: `insforge/migrations/20261208180000_ai-model-settings.sql`
- Modify: `packages/database/src/schema/tenancy.ts` (add `platformAiSettings` after `platformAdmins`)
- Modify: `apps/api/src/common/db-errors.ts` (add `VERSION_CONFLICT: 409` to `DOMAIN_ERROR_STATUS`)
- Test: `packages/database/test/ai-settings.test.ts`

**Interfaces:**
- Produces SQL:
  - `platform_ai_settings(id boolean pk default true check(id), openrouter_key_enc text, openrouter_key_last4 text, intelligence_model text, writing_model text, image_model text, version integer not null default 1, updated_by uuid, updated_at timestamptz not null default now())`, seeded with one row.
  - `engage_get_ai_settings() returns table(intelligence_model text, writing_model text, image_model text, has_key boolean, key_last4 text, version int, updated_by uuid, updated_by_email text, updated_at timestamptz)`: admin-only.
  - `engage_update_ai_settings(p_version int, p_intelligence text, p_writing text, p_image text, p_key_action text, p_key_enc text, p_key_last4 text)`: same return shape, admin-only. `p_key_action` is `'keep' | 'set' | 'remove'`. A null model means "use the fallback".
  - `engage_ai_runtime_settings() returns table(intelligence_model text, writing_model text, image_model text, key_enc text)`: no admin check.
- Produces Drizzle: `platformAiSettings` (needed by the schema-drift test).

- [ ] **Step 1: Write failing tests.** Follow the user and role setup in `packages/database/test/access.test.ts`. Each test acts through `withTenant` as the API role.
  - `it("refuses non-admins")`: as a non-admin, `select * from engage_get_ai_settings()` and `engage_update_ai_settings(...)` both reject with a message starting `FORBIDDEN:`.
  - `it("starts empty at version 1")`: as an admin, it returns one row with every model null, `has_key = false` and `version = 1`.
  - `it("saves, bumps the version and audits without the key")`: an admin calls `engage_update_ai_settings(1, 'anthropic/x', 'openai/y', null, 'set', 'ENC', 'a91f')`.
    - It returns `version = 2`, `has_key = true`, `key_last4 = 'a91f'` and `updated_by` = that admin.
    - `audit_logs` gains one row: `organization_id is null`, `action = 'ai_settings.updated'`, `target_type = 'ai_settings'`.
    - Its `metadata` equals `{ changes: { intelligence: { from: null, to: 'anthropic/x' }, writing: { from: null, to: 'openai/y' } }, key: 'set', keyLast4: 'a91f' }`.
    - `metadata::text` does not contain `'ENC'`.
  - `it("rejects a stale version")`: calling again with `p_version = 1` raises `VERSION_CONFLICT:` and leaves the row unchanged.
  - `it("removes the key")`: `'remove'` sets `has_key = false` and `key_last4 = null`, and the audit `key = 'removed'`.
  - `it("hides the table and runtime function from app users")`:
    - as the `authenticated` role, `select * from platform_ai_settings` and `select * from engage_ai_runtime_settings()` both fail with insufficient privilege;
    - as the API role, the runtime function returns `key_enc = 'ENC'` (set by an earlier test).
- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm --dir packages/database test -- ai-settings`. Expected: FAIL, because the function doesn't exist.
- [ ] **Step 3: Write the migration.** Copy the style of `engage_list_failed_jobs` / `engage_replay_failed_job` in `20261207082150_events-worker-analytics.sql`:
  - `security definer` and a pinned `search_path`; admin check `raise exception 'FORBIDDEN: Platform admins only.' using errcode = 'P0001'`.
  - The conflict is raised as `'VERSION_CONFLICT: Someone else changed these settings. Reload to see their changes.'`.
  - Lock the row with `select … for update`. The audit `changes` holds only the slots whose value changed. `key` is `'set' | 'removed' | 'unchanged'`; `keyLast4` is the new last-4 after the update.
  - `updated_by_email` comes from `auth.users`.
  - Permissions:
    - enable RLS on the table, create no policies, and `revoke all on public.platform_ai_settings from public, anon, authenticated`;
    - `revoke execute` on all three functions `from public, anon, authenticated`, then `grant execute` on them to `engage_app`, the role the API's other functions use.
- [ ] **Step 4: Add the Drizzle table and the error code.** Add `platformAiSettings` to `tenancy.ts` with the columns above. Add `VERSION_CONFLICT: 409` to `db-errors.ts`.
- [ ] **Step 5: Run the database tests.** Run `pnpm --dir packages/database test`. Expected: all pass, including `schema-drift.test.ts`.
- [ ] **Step 6: Commit.** Commit with `git commit -m "feat(db): platform AI settings table and admin functions"`.

### Task 2: Key encryption and env

**Files:**
- Create: `apps/api/src/ai/key-crypto.ts`
- Modify: `apps/api/src/config/env.ts`, `apps/api/.env.example`
- Test: `apps/api/test/ai-key-crypto.test.ts`, `apps/api/test/env.test.ts`

**Interfaces:**
- Produces:
  - `encryptKey(plain: string, secret: Buffer): string`: base64 of `iv(12) | tag(16) | ciphertext`.
  - `decryptKey(enc: string, secret: Buffer): string`: throws on a bad tag or bad input.
  - `Env.AI_SETTINGS_ENCRYPTION_KEY: Buffer | undefined`: the 32 decoded bytes.

- [ ] **Step 1: Write failing tests.**
  - `it("round-trips a key")`: `decryptKey(encryptKey("sk-or-abc", s), s) === "sk-or-abc"`.
  - `it("uses a fresh IV")`: two encryptions of the same key differ.
  - `it("rejects the wrong secret")`: `decryptKey(enc, otherSecret)` throws.
  - In `env.test.ts`:
    - `AI_SETTINGS_ENCRYPTION_KEY` unset gives `undefined`;
    - a base64 of 32 bytes gives a 32-byte `Buffer`;
    - a base64 of 16 bytes makes `loadEnv` throw a message naming `AI_SETTINGS_ENCRYPTION_KEY`.
- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm --dir apps/api test -- ai-key-crypto env`. Expected: FAIL.
- [ ] **Step 3: Implement the crypto and the env var.** Use `node:crypto` `aes-256-gcm`. Add the env field next to the `OPENROUTER_*` fields with a doc comment. Add a commented line to `.env.example` with `openssl rand -base64 32`.
- [ ] **Step 4: Run them and confirm they pass.** Same command. Expected: PASS.
- [ ] **Step 5: Commit.** Commit with `git commit -m "feat(api): AES-GCM helper and AI_SETTINGS_ENCRYPTION_KEY"`.

### Task 3: Settings resolution with a 30-second cache

**Files:**
- Create: `apps/api/src/ai/ai-slots.ts`, `apps/api/src/ai/ai-settings.service.ts`
- Test: `apps/api/test/ai-settings.service.test.ts`

**Interfaces:**
- Consumes: `engage_ai_runtime_settings()` (Task 1), `decryptKey` and `Env` (Task 2).
- Produces:
  - `type AiSlot = "intelligence" | "writing" | "image"`.
  - `AI_SLOTS: readonly AiSlot[]`.
  - `DEFAULT_MODELS: Record<"writing" | "image", string>`.
  - `SLOT_OUTPUT: Record<AiSlot, "text" | "image">`.
  - `interface ResolvedAiConfig { key: string | undefined; keySource: "stored" | "env" | "none"; keyReadable: boolean; models: Record<AiSlot, string>; stored: Record<AiSlot, boolean> }`.
  - `class AiSettingsService { resolve(): Promise<ResolvedAiConfig>; invalidate(): void }`. It takes `ENV`, `DATABASE`, and an optional clock `now: () => number` (a test seam like `useFetch`).

- [ ] **Step 1: Pick the default models.** Run `curl -s https://openrouter.ai/api/v1/models`. Choose the current flagship GPT text model and a Gemini model whose `architecture.output_modalities` includes `"image"`. Put their IDs in `DEFAULT_MODELS`.
- [ ] **Step 2: Write failing tests** with a fake database whose `pool.query` / `db.execute` returns a configurable row:
  - `it("falls back to env and defaults when nothing is stored")`: models are `{ intelligence: env.OPENROUTER_MODEL, writing: DEFAULT_MODELS.writing, image: DEFAULT_MODELS.image }`, `keySource: "env"` and `stored` all false.
  - `it("prefers stored values and decrypts the key")`: `keySource: "stored"`, `key: "sk-or-stored"`.
  - `it("reports none without any key")`: env has no key and nothing is stored, so `keySource: "none"` and `key: undefined`.
  - `it("caches for 30 seconds")`: two resolves 29 999 ms apart make 1 query; at 30 000 ms there are 2.
  - `it("invalidate() forces a re-read")`.
  - `it("keeps the last value when the database read fails")`. Then, with no cached value: the env fallback is used and a warning is logged.
  - `it("falls back to the env key when the stored key can't be decrypted")`: no secret, or the wrong one. Expect `keyReadable: false`, `key: env key`, `keySource: "env"`, and one error log.
- [ ] **Step 3: Run them and confirm they fail.** Run `pnpm --dir apps/api test -- ai-settings.service`. Expected: FAIL.
- [ ] **Step 4: Implement `AiSettingsService`.** Read through the API role without a tenant context: `db.execute(sql\`select * from public.engage_ai_runtime_settings()\`)`. Log with Nest's `Logger("AiSettings")`. Never log the key.
- [ ] **Step 5: Run them and confirm they pass.** Same command. Expected: PASS.
- [ ] **Step 6: Commit.** Commit with `git commit -m "feat(api): AI settings resolution with 30s cache"`.

### Task 4: Slot-aware provider, image generation, shared AiModule

**Files:**
- Modify: `apps/api/src/ai/ai-provider.ts`, `apps/api/src/treasure-hunts/treasure-hunts.module.ts`, `apps/api/src/app.module.ts`
- Create: `apps/api/src/ai/ai.module.ts`
- Test: `apps/api/test/hunt-planner.test.ts` (adjust the provider construction) and `apps/api/test/ai-provider.test.ts`

**Interfaces:**
- Consumes: `AiSettingsService`, `AiSlot` (Task 3).
- Produces:
  - `interface AiOverride { key?: string; model?: string }`.
  - `JsonCompletionRequest` gains `slot?: "intelligence" | "writing"` (default `"intelligence"`).
  - `abstract class AiProvider` methods:
    - `completeJson(req, override?: AiOverride): Promise<unknown>`.
    - `completeText(req: { slot: "intelligence" | "writing"; system?: string; user: string; maxTokens?: number }, override?: AiOverride): Promise<string>`.
    - `generateImage(req: { prompt: string; aspectRatio?: string }, override?: AiOverride): Promise<{ mimeType: string; base64: string }>`.
    - `checkKey(key?: string): Promise<{ label: string | null; limitRemaining: number | null; usage: number | null }>`. It calls `GET https://openrouter.ai/api/v1/key`; a 401 throws `AiProviderError("failed", "The key was rejected.")`.
  - `OpenRouterAiProvider` constructor: `(settings: AiSettingsService)`, plus the `useFetch` seam.
  - `AiModule` (global) provides and exports `AiSettingsService` and `{ provide: AiProvider, useClass: OpenRouterAiProvider }`.

- [ ] **Step 1: Write failing tests** with a fake `AiSettingsService` and `useFetch`:
  - `it("uses the slot's model and the resolved key")`: `completeJson({..., slot: "writing"})` posts `model: <writing>` with `Authorization: Bearer <resolved key>`.
  - `it("override wins over settings")`.
  - `it("throws not_configured without a key")`.
  - `it("generateImage sends modalities and returns the first image")`:
    - the request body has `modalities: ["image", "text"]` and the image slot's model;
    - the reply `choices[0].message.images[0].image_url.url = "data:image/png;base64,AAA"` gives `{ mimeType: "image/png", base64: "AAA" }`.
  - `it("generateImage with a text-only reply fails clearly")`: throws `AiProviderError("failed", "The model returned no image.")`.
  - `it("checkKey maps 401 to a rejected key")`.
  - Update the existing `hunt-planner.test.ts` provider setups to the new constructor. Existing assertions stay unchanged.
- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm --dir apps/api test -- ai-provider hunt-planner`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Share one private `post(body, override, slot)` for the existing HTTP, timeout and error mapping.
  - `completeText` uses no `response_format`.
  - Move provider registration from `TreasureHuntsModule` into `AiModule`, and import `AiModule` in `AppModule.register`.
- [ ] **Step 4: Run the API tests.** Run `pnpm --dir apps/api test`. Expected: all pass, including the hunt e2e tests.
- [ ] **Step 5: Commit.** Commit with `git commit -m "feat(api): slot-aware AI provider with image generation"`.

### Task 5: Admin AI settings endpoints

**Files:**
- Create: `apps/api/src/admin/admin.module.ts`, `apps/api/src/admin/ai-settings.controller.ts`, `apps/api/src/admin/ai-settings.service.ts`, `apps/api/src/admin/ai-settings.schemas.ts`, `apps/api/src/ai/openrouter-catalogue.ts`
- Modify: `apps/api/src/app.module.ts`, `docs/API.md`
- Test: `apps/api/test/ai-settings.e2e.test.ts`

**Interfaces:**
- Consumes: the Task 1 functions, `encryptKey`, `AiSettingsService.invalidate()/resolve()`, `AiProvider.*` with `AiOverride`, `SlidingWindowLimiter(10, 60_000)`, and `SLOT_OUTPUT`.
- Produces:
  - `OpenRouterCatalogue.list(): Promise<CatalogueModel[]>` (1-hour cache). It throws `ServiceUnavailableException` with code `AI_CATALOGUE_UNAVAILABLE`.
    - `CatalogueModel = { id: string; name: string; input: string[]; output: string[]; pricing: { prompt: string; completion: string; image?: string }; contextLength: number | null }`.
  - Endpoints:
    - `GET /api/v1/admin/ai-settings` returns `AiSettingsView`:
      - `{ slots: Record<AiSlot, { model: string; source: "stored" | "default"; available: boolean }>, keySource, keyLast4: string | null, keyReadable: boolean, version: number, updatedBy: { id: string; email: string | null } | null, updatedAt: string | null }`.
      - `available` is false when the model isn't in the catalogue. If the catalogue is unreachable, `available` is true.
    - `PUT /api/v1/admin/ai-settings` takes `{ version: number; models: Record<AiSlot, string | null>; key: { action: "keep" } | { action: "remove" } | { action: "set"; value: string } }` and returns `AiSettingsView`.
    - `GET /api/v1/admin/ai-settings/catalogue` returns `{ items: CatalogueModel[] }`.
    - `POST /api/v1/admin/ai-settings/test` takes `{ target: "key" | AiSlot; model?: string; key?: string }` and returns `{ ok: boolean; latencyMs: number; message: string; imageDataUrl?: string }`.

- [ ] **Step 1: Write failing e2e tests.** Copy the setup from `analytics.e2e.test.ts`: create users `operator` (inserted into `platform_admins`) and `organizer`. Set `AI_SETTINGS_ENCRYPTION_KEY` and `OPENROUTER_API_KEY=sk-or-env` in `loadEnv`. Stub OpenRouter by overriding `OpenRouterCatalogue` and calling `useFetch` on the provider.
  - **Access:**
    - `it("forbids non-admins on every route")`: all four routes as `organizer` return 403 `FORBIDDEN`.
  - **Reading:**
    - `it("reads defaults")`: `slots.intelligence.source === "default"`, `keySource === "env"`, `version === 1`.
  - **Saving:**
    - `it("saves models and a key, never echoing it")`:
      - PUT `{ version: 1, models: { intelligence: "anthropic/a", writing: "openai/b", image: "google/c-image" }, key: { action: "set", value: "  sk-or-new1234\n" } }` returns 200 with `keyLast4 === "1234"` and `version === 2`;
      - the response body doesn't contain `"sk-or-new"`;
      - the runtime function's `key_enc` decrypts to `"sk-or-new1234"`.
    - `it("rejects a blank key")`: `value: "   "` returns 400 `VALIDATION_FAILED`.
    - `it("rejects a model that doesn't fit its slot")`: `image: "openai/b"` (text-only) returns 422 `MODEL_NOT_AVAILABLE`; an unknown ID also returns 422.
    - `it("rejects a stale version")`: returns 409 `VERSION_CONFLICT`.
    - `it("refuses to save a key without the encryption secret")`: a second app built without the secret returns 503 `AI_ENCRYPTION_NOT_CONFIGURED`. A models-only save with `key: { action: "keep" }` still succeeds.
    - `it("does not save when the catalogue is down")`: the catalogue stub throws, the PUT returns 503 `AI_CATALOGUE_UNAVAILABLE`, and the following GET shows the same version.
    - `it("removes the key and falls back to env")`.
  - **Effect on AI calls:**
    - `it("the planner uses the new model right after a save")`: after the PUT, `POST /treasure-hunts/ai-plan` (the existing planner route) sends `model: "anthropic/a"` in the stubbed fetch.
  - **Catalogue changes:**
    - `it("flags a saved model that left the catalogue")`: remove `google/c-image` from the stub, and GET returns `slots.image.available === false`.
  - **Tests:**
    - `it("tests the key and each slot")`: `target: "key"` gives `ok: true`; `"writing"` gives `ok: true`; `"image"` gives `ok: true` with `imageDataUrl` starting `data:image/png;base64,`.
    - `it("rate-limits tests")`: the 11th test within a minute returns 429.
- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm --dir apps/api test -- ai-settings.e2e`. Expected: FAIL (404s).
- [ ] **Step 3: Implement.**
  - **Admin check.** For catalogue and test, run `select public.engage_is_platform_admin()` inside `withTenant(db, { userId })`; if false, throw `ForbiddenException("Platform admins only.", { errorCode: "FORBIDDEN" })`. GET and PUT rely on the SQL functions' own check.
  - **Save.**
    - zod-trim the key (`min(1)` after trim) and the model IDs.
    - Validate every non-null model against the catalogue and `SLOT_OUTPUT`. Do this before calling the database.
    - Encrypt only when the action is `set`.
    - Call `invalidate()` after a successful save.
  - **Tests.** Map `AiProviderError` reasons to `ok: false` messages. The limiter key is the user ID, and when exceeded the route returns the 429 code the hunt planner already uses.
  - Add `// TODO: require recent two-step verification once 2FA exists.` on PUT.
  - Add an "Admin: AI settings" section to `docs/API.md` with the four routes and new error codes.
- [ ] **Step 4: Run the API tests.** Run `pnpm --dir apps/api test`. Expected: all pass.
- [ ] **Step 5: Commit.** Commit with `git commit -m "feat(api): admin endpoints for AI key and model slots"`.

### Task 6: AI models admin page

**Files:**
- Create: `apps/web/lib/admin/ai-models.ts`, `apps/web/lib/admin/ai-models.test.ts`, `apps/web/components/admin/ai-models-page.tsx`, `apps/web/app/admin/ai-models/page.tsx`
- Modify: `apps/web/lib/admin/contracts.ts`, `apps/web/lib/admin/admin-queries.ts`, `apps/web/lib/admin/demo-admin.ts`, `apps/web/components/admin/admin-shell.tsx`

**Interfaces:**
- Consumes: the Task 5 endpoints and shapes. Mirror `AiSettingsView`, `CatalogueModel`, the PUT body and the test result as types in `contracts.ts`.
- Produces (pure, in `ai-models.ts`):
  - `modelsForSlot(items: CatalogueModel[], slot: AiSlot): CatalogueModel[]`: filtered by `SLOT_OUTPUT`, then sorted by name.
  - `buildSaveBody(view: AiSettingsView, draft: AiModelsDraft): AiSettingsSaveBody | null`: returns `null` when nothing changed.
    - `AiModelsDraft = { models: Record<AiSlot, string | null>; key: { action: "keep" | "remove" } | { action: "set"; value: string } }`.
  - `formatPrice(m: CatalogueModel, slot: AiSlot): string`:
    - text slots show `"$X / $Y per M tokens"`; image shows `"$Z per image"`;
    - `"Price not listed"` when a price is missing.
  - Hooks: `useAiSettings()`, `useAiCatalogue()`, `useSaveAiSettings()`, `useTestAiSlot()`, with demo-mode branches like the existing hooks.

- [ ] **Step 1: Write failing tests** in `ai-models.test.ts`:
  - `it("filters image-capable models for the image slot")`.
  - `it("filters text models for writing")`.
  - `it("returns null when the draft matches the saved view")`.
  - `it("includes the version and only the changed key action")`.
  - `it("formats per-token and per-image prices")`: prompt `"0.000003"` gives `"$3.00 / $15.00 per M tokens"` when completion is `"0.000015"`.
- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm --dir apps/web test -- ai-models`. Expected: FAIL.
- [ ] **Step 3: Implement the helpers, contracts, demo data and hooks.**
  - Demo data: three slots with default sources, `keySource: "env"`, and a small catalogue including one image model.
  - `demoCall` saves update the in-memory demo state.
- [ ] **Step 4: Build the page and route.**
  - Follow the layout in the spec's Web section and the structure of `components/admin/security-page.tsx`.
  - For loading, errors and empty states use `QueryErrorState`, `Skeleton` and `EmptyState` with `endpoint="GET /api/v1/admin/ai-settings"`.
  - Use the dashboard's existing combobox or command components for the searchable pickers.
  - Interactions:
    - **Save:** disabled while `buildSaveBody` returns `null`. A 409 shows a toast with "Someone else changed these settings. Reload to see their changes."
    - **Picker labels:** a row with `available: false` shows "No longer offered"; `source: "default"` shows "Default (from server settings)".
    - **Key:** Replace opens a password input. The key value is cleared from state after a successful save.
    - **Test:** sends the draft model (and the draft key if one was typed). The image result shows a thumbnail.
  - Add `{ href: "/admin/ai-models", label: "AI models", icon: Sparkles }` to `ADMIN_NAV`.
- [ ] **Step 5: Verify.**
  - Run `pnpm --dir apps/web test` and `pnpm --dir apps/web typecheck`. Expected: PASS.
  - Then start the web preview and open `/admin/ai-models` in demo mode. Change a model, Save, and Test the image slot. Expected: Save enables only after a change, and the version text updates.
- [ ] **Step 6: Commit.** Commit with `git commit -m "feat(web): AI models admin page"`.
