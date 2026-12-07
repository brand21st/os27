# Campaign Flow Builder — plan and design

Status: Phase 1 implemented (2026-12-07) on branch `feat/campaign-flow-builder`: engine, API, worker consumer and timers, and the visual editor at `/dashboard/campaigns/:id/flow`. Phases 2–5 not started. The Treasure Hunt journey template shipped early in Phase 1.

This plan is based on the code as it is today (M0–M8). It extends what exists instead of rebuilding it.

## 1. What already exists and is reused

| Need in the brief                      | Existing piece                                                                                  | Use                                                                                       |
| -------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Campaigns, immutable versions          | `campaigns`, `campaign_versions` (M4)                                                           | A flow belongs to a campaign. Flow snapshots are immutable like config versions.          |
| Participants, independent journeys     | `customers`, `participations` (pinned `config_version`)                                         | A flow run is one participation's journey, pinned to one flow version.                    |
| Points, idempotent payouts             | `engage_post_points` + `point_ledger` idempotency keys (M5)                                     | The "Loyalty Points" node posts with key `flow:<run>:<node>`, so retries never pay twice. |
| Rewards, inventory, redemption         | `rewards`, `engage_claim_reward`, `engage_redeem_reward` (M5)                                    | Reward nodes (Phase 3) unlock existing rewards; inventory and redemption stay in SQL.     |
| QR codes, scans, verified visits       | `qr_codes`, `qr_scans`, `visits`, rotating tokens and staff claims (M4)                         | "Shop Check-in" waits for `visit.verified`. Fraud rules already live in `engage_record_visit`. |
| Event-driven execution, retries, DLQ   | `domain_events` + `outbox`, worker relay, BullMQ, `processed_events`, `failed_jobs` (M6)         | The flow engine is a new idempotent consumer (`flows`) plus a timer sweep.                |
| Tenant isolation, RBAC, audit          | `withTenant`, RLS, `role_permissions`, `audit_logs`, `recordChange`                             | Every new table follows the same rules (RLS, composite FKs, `engage_app` grants).         |
| Analytics                              | `campaign_daily_stats`, live channel (M6)                                                        | Phase 4 adds node-level funnels from `flow_run_steps`.                                    |
| AI provider                            | Planned `AiProvider` with OpenRouter (plan §3)                                                   | Phase 2. AI only proposes a graph; the same validator gates it.                           |

## 2. Core design

### 2.1 `@engage/flows` (new package, pure TypeScript)

No I/O and no Node-only APIs, so the API, the worker and the web editor share one copy.

- **Graph document** (`FlowGraph`, zod): `{ schemaVersion: 1, nodes: [{ id, type, typeVersion, label?, position, config }], edges: [{ id, source, sourcePort, target }] }`.
- **Node registry**: each node type defines its category, display name, description, config schema (zod),
  output ports (static or derived from config), whether it's a trigger, its availability
  (`live` or `planned` with the phase it ships in) and its pure `execute` handler.
  New node types are added by registering a definition; the interpreter doesn't change.
- **Validation** (`validateFlow`): schema, unknown types, exactly one trigger, every non-end node
  connected, edges point at real ports, one edge per output port, no cycles, everything reachable from the trigger,
  per-node config validation. Errors and warnings carry the node id, so the editor can show them on the node.
  `validateFlow(graph, { forPublish: true })` also refuses `planned` nodes.
- **Interpreter** (`advanceRun`): a pure function `(graph, runState, input, now) → { state, steps, effects }`.
  Inputs are `start`, `event` (a domain event) and `timer`. It walks nodes until one waits (for an event or
  a time), ends, or fails, with a hard step limit. Effects are a closed set:
  `award_points`, `add_tag`, `track_conversion` and `complete`/`fail`. The interpreter never touches the database.

### 2.2 Database (migration `campaign-flows`)

| Table                     | Purpose                                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| `campaign_flows`          | One editable draft per campaign: `graph`, `revision` (optimistic concurrency), `published_version`.       |
| `campaign_flow_versions`  | Immutable published snapshots `(campaign_id, version)`. A trigger blocks update and delete.               |
| `flow_runs`               | One journey per participation and flow version: status, current node, wait state, context, revision.     |
| `flow_run_steps`          | Append-only execution log (node, outcome, detail, time).                                                  |
| `flow_run_events`         | `(run_id, event_id)` unique: the same event is never applied to a run twice.                              |

Nodes and edges live inside the versioned `graph` document rather than in separate row tables: a
published version must be one immutable unit, and the editor always loads and saves the whole graph.

Worker-only `SECURITY DEFINER` functions (the worker role still has no table access):

- `engage_flow_event_context(event)` — the event plus the runs it affects. It starts runs for trigger
  events (`participation.created`) on campaigns with a published flow.
- `engage_flow_apply(run, expected_revision, event, new_state, steps, effects)` — writes the new state,
  the log and the effects in one transaction. A stale revision or an already-applied event changes nothing.
- `engage_flow_claim_due(limit, lease_seconds)` — runs whose wait time has passed (`FOR UPDATE SKIP LOCKED`).
- `engage_flow_mark_processed(event)` — records the event in `processed_events` for consumer `flows`.

### 2.3 Versioning rules

- Editing always changes the draft (`campaign_flows.graph`, `revision + 1`). A save with an old revision gets a 409.
- Publishing validates the draft for publish, then writes `campaign_flow_versions (version = n + 1)`.
- Runs keep the version they started on. Moving runs to a new version needs a separate, explicit
  migration action (not in Phase 1).
- Pausing the campaign (existing lifecycle) stops new runs and stops due timers from firing; runs continue on resume.

### 2.4 API (`/api/v1/campaigns/:id/flow`)

| Method | Route                                        | Permission         |
| ------ | -------------------------------------------- | ------------------ |
| GET    | `/campaigns/:id/flow`                        | `campaigns.read`   |
| PUT    | `/campaigns/:id/flow` (`{ revision, graph }`) | `campaigns.manage` |
| POST   | `/campaigns/:id/flow/validate`               | `campaigns.read`   |
| POST   | `/campaigns/:id/flow/publish`                | `campaigns.manage` |
| GET    | `/campaigns/:id/flow/versions/:version`      | `campaigns.read`   |
| GET    | `/flow-nodes` (registry catalogue)           | signed in          |

### 2.5 Editor (web)

`/dashboard/campaigns/[id]/flow` uses React Flow (`@xyflow/react`). It has a searchable node library on the left
(planned nodes are shown but labelled "Coming soon" and can't be dragged), the canvas (mini-map, zoom, fit,
auto layout, duplicate, delete, multi-select), a settings panel on the right generated from the node's config
fields, validation badges on nodes, and a top bar with save status, undo/redo, validate and publish.

## 3. Phases

| Phase | Scope                                                                                                                  |
| ----- | ---------------------------------------------------------------------------------------------------------------------- |
| 1     | `@engage/flows` (registry, validation, interpreter), migration, flow API, `flows` worker consumer + timer sweep, editor. |
| 2     | OpenRouter `AiProvider`, conversational wizard, structured graph generation (validated by `validateFlow`), NL edits as a reviewable diff. |
| 3     | Landing pages from published flows, registration/consent nodes, reward unlock nodes, Treasure Hunt template, QR trigger events. |
| 4     | WhatsApp (Vachat adapter), email/SMS with consent and opt-out checks, node-level analytics, journey view, sponsor dashboard. |
| 5     | AI recommendations from measured data (with evidence and confidence), A/B split node, segments.                        |

## 4. Phase 1 node catalogue

Live (executable): Customer Registered (trigger), Shop Check-in (waits for verified visits), If / Else,
Points Threshold, Number of Visits, Date and Time, Loyalty Points, Delay, Add Customer Tag, Conversion Event,
Campaign Goal, Campaign Completed, Campaign Failed.

Every other node in the brief is registered as `planned` with the phase it ships in, so the library shows the
full roadmap without pretending those nodes run.
