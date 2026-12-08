# Campaign Flow Builder — plan and design

Status: Phase 1 implemented (2026-12-07); Phase 2 (AI flow design, §5), Phase 3 (rewards, consent and the participant's journey, §6), Phase 4 (messages, §7), Phase 5 (segments, A/B tests and AI recommendations, §8) Phase 6 (push, managed segments and AI steps, §9) Phase 7 (AI segmentation and campaign recommendation, §10) Phase 8 (more triggers, §11), Phase 9 (rewards and codes, §12, 2026-12-08) Phase 10 (automation and outputs, §13, 2026-12-08), Phase 11 (forms and questions, §14, 2026-12-08) Phase 12 (games and location, §15, 2026-12-08) and Phase 13 (WhatsApp OTP, contests and referrals, §16, 2026-12-08) implemented on the same branch. Every step in the spec is now live.

This plan is based on the code as it is today (M0–M8). It extends what exists instead of rebuilding it.

## 1. What already exists and is reused

| Need in the brief                    | Existing piece                                                                           | Use                                                                                            |
| ------------------------------------ | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Campaigns, immutable versions        | `campaigns`, `campaign_versions` (M4)                                                    | A flow belongs to a campaign. Flow snapshots are immutable like config versions.               |
| Participants, independent journeys   | `customers`, `participations` (pinned `config_version`)                                  | A flow run is one participation's journey, pinned to one flow version.                         |
| Points, idempotent payouts           | `engage_post_points` + `point_ledger` idempotency keys (M5)                              | The "Loyalty Points" node posts with key `flow:<run>:<node>`, so retries never pay twice.      |
| Rewards, inventory, redemption       | `rewards`, `engage_claim_reward`, `engage_redeem_reward` (M5)                            | Reward nodes (Phase 3) unlock existing rewards; inventory and redemption stay in SQL.          |
| QR codes, scans, verified visits     | `qr_codes`, `qr_scans`, `visits`, rotating tokens and staff claims (M4)                  | "Shop Check-in" waits for `visit.verified`. Fraud rules already live in `engage_record_visit`. |
| Event-driven execution, retries, DLQ | `domain_events` + `outbox`, worker relay, BullMQ, `processed_events`, `failed_jobs` (M6) | The flow engine is a new idempotent consumer (`flows`) plus a timer sweep.                     |
| Tenant isolation, RBAC, audit        | `withTenant`, RLS, `role_permissions`, `audit_logs`, `recordChange`                      | Every new table follows the same rules (RLS, composite FKs, `engage_app` grants).              |
| Analytics                            | `campaign_daily_stats`, live channel (M6)                                                | Phase 4 adds node-level funnels from `flow_run_steps`.                                         |
| AI provider                          | Planned `AiProvider` with OpenRouter (plan §3)                                           | Phase 2. AI only proposes a graph; the same validator gates it.                                |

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

| Table                    | Purpose                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| `campaign_flows`         | One editable draft per campaign: `graph`, `revision` (optimistic concurrency), `published_version`.  |
| `campaign_flow_versions` | Immutable published snapshots `(campaign_id, version)`. A trigger blocks update and delete.          |
| `flow_runs`              | One journey per participation and flow version: status, current node, wait state, context, revision. |
| `flow_run_steps`         | Append-only execution log (node, outcome, detail, time).                                             |
| `flow_run_events`        | `(run_id, event_id)` unique: the same event is never applied to a run twice.                         |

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

| Method | Route                                         | Permission         |
| ------ | --------------------------------------------- | ------------------ |
| GET    | `/campaigns/:id/flow`                         | `campaigns.read`   |
| PUT    | `/campaigns/:id/flow` (`{ revision, graph }`) | `campaigns.manage` |
| POST   | `/campaigns/:id/flow/validate`                | `campaigns.read`   |
| POST   | `/campaigns/:id/flow/publish`                 | `campaigns.manage` |
| GET    | `/campaigns/:id/flow/versions/:version`       | `campaigns.read`   |
| GET    | `/flow-nodes` (registry catalogue)            | signed in          |

### 2.5 Editor (web)

`/dashboard/campaigns/[id]/flow` uses React Flow (`@xyflow/react`). It has a searchable node library on the left
(planned nodes are shown but labelled "Coming soon" and can't be dragged), the canvas (mini-map, zoom, fit,
auto layout, duplicate, delete, multi-select), a settings panel on the right generated from the node's config
fields, validation badges on nodes, and a top bar with save status, undo/redo, validate and publish.

## 3. Phases

| Phase | Scope                                                                                                                                               |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | `@engage/flows` (registry, validation, interpreter), migration, flow API, `flows` worker consumer + timer sweep, editor.                            |
| 2     | OpenRouter `AiProvider`, conversational wizard, structured graph generation (validated by `validateFlow`), NL edits as a reviewable diff.           |
| 3     | Landing pages from published flows, registration/consent nodes, reward unlock nodes, Treasure Hunt template, QR trigger events.                     |
| 4     | Email/SMS/WhatsApp steps behind a provider interface (log-only test sender), consent and opt-out checks, node analytics, journeys, sponsor results. |
| 5     | AI recommendations from measured data (with evidence and confidence), A/B split node, segments.                                                     |
| 6     | Push notifications, automatic segment changes, AI steps inside journeys.                                                                            |
| 7     | AI segmentation and AI campaign recommendation steps.                                                                                               |
| 8     | More triggers: check-in QR scan, manual start, scheduled start, journey webhook and purchases.                                                      |
| 9     | Rewards and codes: coupon, discount, gift, digital voucher, prize redemption, generated codes, wait until, purchase status and revenue tracking.    |
| 10    | Automation and outputs: signed outgoing webhooks, customer profile updates, campaign completion, engagement tracking, redirects, AI content.        |
| 11    | Forms and questions: tracked link and form triggers, registration, phone, custom and profile forms, quizzes, polls and surveys.                     |
| 12    | Games and location: spin & win, scratch card, treasure hunt, challenge and location check.                                                          |
| 13    | Community: WhatsApp OTP (blocked until a WhatsApp provider is set up), text contests judged in the dashboard, and referral links.                   |

## 4. Phase 1 node catalogue

Live (executable): Customer Registered (trigger), Shop Check-in (waits for verified visits), If / Else,
Points Threshold, Number of Visits, Date and Time, Loyalty Points, Delay, Add Customer Tag, Conversion Event,
Campaign Goal, Campaign Completed, Campaign Failed. Phase 3 adds Consent check, Unlock reward and
Thank-you message (§6).

Every other node in the brief is registered as `planned` with the phase it ships in, so the library shows the
full roadmap without pretending those nodes run.

## 5. Phase 2: AI flow design

The AI drafts and edits flows. It never saves, publishes or touches participant data.

**Boundaries**

- The model only returns a proposal through one tool, `submit_flow`, whose schema allows either up
  to three clarifying questions or a flow draft (steps without positions, and connections).
- The server converts the draft with `draftToGraph` (only live registry types; `typeVersion` from
  the registry; positions from `layoutGraph`) and runs `validateFlow(…, { forPublish: true })`. If
  there are errors it sends them back for one repair round, then returns the proposal with its
  remaining issues. A proposal is never stored.
- The editor shows the proposal (a summary and, for edits, a step-by-step diff from `diffGraphs`).
  Only the user's "Apply" puts it on the canvas, as one undoable change; the normal draft save and
  publish rules apply afterwards.
- What the model sees: the live node catalogue (`aiCatalogue`), the campaign's name, type and
  dates, the current graph (for edits) and the user's text. No customer, visit or ledger data,
  no IDs other than step IDs. User text is passed as content and the system prompt tells the model
  to treat it as a description, not as instructions about its rules.
- `OPENROUTER_API_KEY` stays in the API (never in the web bundle). Without it the AI routes answer
  503 `AI_NOT_CONFIGURED` and the editor hides the AI entry points.
- Cost control: `AI_REQUESTS_PER_HOUR` per organization (default 30, in memory per API instance),
  a 2,000-character limit on user text, a 25-step limit on drafts and a request timeout.

**Routes** (`campaigns.manage`): `POST /campaigns/:id/flow/ai/generate` (`{ brief, answers? }`)
and `POST /campaigns/:id/flow/ai/edit` (`{ instruction, graph }`). `GET /flow-ai` reports whether
AI is available and which model is configured.

## 6. Phase 3: rewards, consent and the participant's journey

Migration `20261208090000_flows-phase3.sql` (additive). New live steps:

| Step              | Type               | What it does                                                                                                                                                                                                                   |
| ----------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Consent check     | `customer.consent` | Yes / No on the customer's current consent for one purpose (`marketing_whatsapp`, `marketing_sms`, `marketing_email`, `analytics`). Facts now include `consents` (granted purposes from `consent_current`).                    |
| Unlock reward     | `reward.unlock`    | Issues one of the organization's rewards at no points cost. Stock, dates, status and the per-customer limit still apply. If it can't be issued the step is recorded as `unavailable` with a reason and the journey carries on. |
| Thank-you message | `end.thank_you`    | Ends the journey as completed and shows a title and message to the participant.                                                                                                                                                |

**How an unlock runs.** The interpreter emits an `unlock_reward` effect; `engage_flow_apply` passes
it to the private `engage_flow_unlock_reward`, inside the same locked transaction. That function
locks the reward, checks it, inserts a `reward_claims` row (`points_spent` 0, a staff code, no
token; points rewards are redeemed at once), increments `inventory_used`, records a row in
`flow_reward_grants` keyed by run and step (so a step never issues twice) and emits
`reward.claimed` with `source: "flow"`. The customer finds the claim and its staff code under
"My rewards" like any other.

**Participant's journey.** `GET /me/campaigns/:id/journey` returns `journeyView(…)`: the next
step (check-in progress, deadline, or when a delay opens), milestones reached (check-ins, points,
rewards actually unlocked, goals) and the thank-you message. Conditions, tags and analytics steps
are never shown, and the graph itself doesn't leave the server. The campaign passport page
(`/c/:id`) shows it as "Your journey" once the visitor has joined.

**Editor.** Unlock reward has a reward picker (the organization's rewards; paused or draft ones are
flagged). Shop check-in has a checkpoint picker for the campaign's checkpoints. The AI receives the
organization's active rewards (id, name and type, up to 30) so it can fill in `reward.unlock`, and
is told not to invent ids.

**Not in this phase.** `trigger.qr_scan` stays planned: an anonymous scan has no customer to start a
journey for, so QR scans keep entering journeys through verified visits (Shop check-in). Landing
pages generated from a flow are not built; the existing passport page shows the journey instead.

## 7. Phase 4: messages, journey analytics and the sponsor view

Migration `20261208120000_flows-phase4.sql` (additive). New live steps:

| Step             | Type                     | What it does                                                                                                    |
| ---------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Email            | `communication.email`    | Subject (≤ 120) and message (≤ 2,000). An unsubscribe link is added to the footer.                              |
| SMS              | `communication.sms`      | Message (≤ 300). " Opt out: <link>" is appended.                                                                |
| WhatsApp message | `communication.whatsapp` | An approved template's name, its language and up to 5 variables (`{{1}}`, `{{2}}`…). Opt-out link sent as well. |

The only placeholders are `{{name}}` and `{{campaign}}`; anything else is a validation error. Message
steps never block a journey: when a message can't go out, the journey carries on without it.
`communication.push` stays planned (phase 6).

**Consent is checked twice, in the database.** A message step emits a `send_message` effect;
`engage_flow_apply` hands it to the private `engage_flow_enqueue_message`, which queues a row in
`flow_messages` (one per run and step) or records it as `skipped` with a reason: `no_consent` (the
channel's `marketing_*` consent isn't currently granted), `opted_out`, `no_contact` (no email or
phone on the customer) or `customer_inactive`. The worker claims due messages with
`engage_flow_claim_messages`, which checks again at send time, so a customer who unsubscribes after
a message was queued doesn't receive it. Addresses are read at claim time and never stored with the
message.

**Sending.** The worker's `MessageDispatcher` renders the message (`renderMessage` in
`@engage/flows`), adds the unsubscribe link and calls a `MessageSender`. Only the log sender exists
(`MESSAGE_SENDER=log`, the default): it writes the channel, a masked address and a `log-…` id to the
worker log. **Nothing reaches a real person.** Messages it handles count as `testOnly` in the
results. Failures retry with backoff (2^attempts minutes, 5 attempts; `SendError(…, permanent)`
stops at once). `MESSAGE_SENDER=off` stops the job. Real providers (Vachat for WhatsApp, an email
and an SMS provider) plug in behind the same interface; none is wired yet.

**Unsubscribe.** Each send gets a fresh random token; only its SHA-256 is stored. The link opens
`/u/<token>`, which asks for confirmation (so link scanners can't unsubscribe anyone) and calls
`POST /public/unsubscribe`. `engage_unsubscribe` records a `withdrawn` consent with source
`unsubscribe` for that channel. Repeating it is harmless (`alreadyOptedOut: true`).

**Results and journeys.** `engage_flow_insights(campaign)` returns counts only — journeys by status,
per step (waiting, passed, completed, failed), messages per step (queued, sent, failed, skipped,
opted out, test only) and rewards per step — to `campaigns.manage`, `analytics.read` or
`analytics.aggregate.read`, so sponsors see results without seeing who. It backs
`GET …/flow/stats`, the live counts on the canvas and the **Journey results** panel on the campaign
page. Individual journeys (`GET …/flow/runs`, `…/runs/:runId`, and the **Journeys** page at
`/dashboard/campaigns/:id/flow/journeys`) need `campaigns.manage` or `analytics.read`; they show a
participant label, the step log, and what happened to each message and reward — never contact
details or message text.

**Demo mode.** Demo customers are played through the published demo flow with `advanceRun`, the
same function the worker uses; messages count as sent only with the channel's consent. Nothing is
sent and nothing leaves the browser.

**AI.** The system prompt describes the message steps, the two placeholders and the WhatsApp
template rule; WhatsApp is no longer an example of a missing capability.

**Worker settings.** `MESSAGE_SENDER` (`log` | `off`, default `log`), `MESSAGE_INTERVAL_MS`
(10000), `MESSAGE_BATCH` (50) and `PUBLIC_WEB_URL` (base of the unsubscribe link, default
`http://localhost:3000`). See `apps/worker/.env.example`.

**Not in this phase.** No real provider (Vachat, email, SMS) is connected, so no message is
delivered. Push notifications, quiet hours and per-customer frequency caps are not built.

## 8. Phase 5: segments, A/B tests and AI recommendations

Migration `20261209090000_flows-phase5.sql` (additive). New live steps:

| Step             | Type                | What it does                                                                                                                                                                             |
| ---------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customer segment | `condition.segment` | Yes/No on whether the customer is in a saved segment when the journey reaches the step. Archived segments match nobody.                                                                  |
| A/B test         | `analytics.ab_test` | Splits journeys between 2–4 named variants by weight. Paths are `a`, `b`, `c`, `d` in variant order; `a` is the control. Duplicate names are an error; a variant under 10% is a warning. |

The remaining planned steps (`customer.segment`, `communication.push`, `automation.change_segment`
and the `ai.*` steps) move to phase 6.

**Segments.** A segment is a name plus a `SegmentDefinition` from `@engage/flows`: `match`
(`all` | `any`) and 1–10 rules from a closed list — points balance, verified visits and campaigns
joined (`gte` / `lte`), tag (`is` / `is_not`), marketing consent (`is` / `is_not`) and last active
(`within` / `not_within` N days). Rules look at the customer across the whole organization.
`segmentMatches` (TypeScript) and `engage_segment_matches` (SQL) implement the same rules; a test
runs both over a grid of profiles and requires identical answers. Unknown fields or operators never
match. `describeSegment` gives the plain sentence shown in the UI ("Customers who have at least 3
verified visits and were active in the last 30 days").

The run's facts now include `customerId` and `segments` (the ids of active segments the customer
matches), computed by `engage_flow_run_json` each time the worker advances a journey.

The **Segments** page (`/dashboard/customers/segments`, linked from Customers) lists segments with
their current size, and has a rule builder with a live count of matching customers. Only counts are
ever shown; nothing lists who is in a segment. Managing segments needs `customers.manage`; reading
them needs `customers.read` or `campaigns.manage` (flow editors pick segments).

**A/B assignment.** `assignVariant(customerId, "<nodeId>:<test name>", weights)` hashes the pair
(FNV-1a with a MurmurHash3 finalizer) into [0, 1) and picks by cumulative weight, so a customer
always gets the same variant for a test, on every machine and on replays. Renaming the test or
changing its weights reshuffles assignment for new journeys only.

**A/B results.** `engage_flow_insights` adds `variants`: per test step and path, journeys that took
it and how many completed. `compareVariants` turns that into a plain-language comparison: each
variant needs 30 journeys and the test 10 completions before it compares anything; then a
two-proportion z-test of the leader against the control gives `high` (p < 0.01), `medium`
(p < 0.05) or `low` confidence. Messages never state a result as certain. The **Journey results**
panel shows each test with its variants, completion rates and that message.

**Results by segment.** `engage_flow_segment_insights(campaign)` (and `GET …/flow/segments`) gives
journeys and completions per active segment, by current membership. Groups under five journeys are
suppressed (no numbers) so a small group can't single anyone out. Sponsors may read it.

**AI recommendations.** `POST …/flow/recommendations` (needs `campaigns.manage`) builds aggregate
metrics from the live flow's results — journeys, per-step reach, waiting and early ends, messages,
rewards, A/B variants with their comparison, segments (not suppressed ones) and verified visits per
campaign location — and gives each a flat key (`step.hunt.waiting`, `ab.welcome.b.completion_rate`,
`location.<id>.visits`…). The model sees the published graph and these counts, never customer
data, and answers by calling `submit_recommendations` with up to five items: kind (drop-off, step,
message, reward, segment, A/B test, location, retention), title, cited metric keys, action,
expected benefit, confidence and an optional change instruction for the flow-design assistant.

The server checks every answer: cited keys must exist, and text that promises a result
("guaranteed", "will definitely"…) is rejected. Problems go back to the model for one repair round;
after that, only sound items are kept. The server then replaces the citations with the true values,
caps confidence at low below 30 journeys, and never lets an A/B recommendation exceed the measured
comparison's confidence. Each stored row keeps the metrics, analysis period (first journey to now),
flow version and model. A new batch marks older open ones as superseded. There must be a published
flow (409 `FLOW_NOT_PUBLISHED`) and at least one journey (409 `FLOW_NO_RESULTS`). Recommendations
share the hourly AI budget with flow design.

**Applying needs approval and never publishes.** The **AI recommendations** panel on the campaign
page (managers and analysts) shows each recommendation's evidence with real values, the action, the
benefit labelled as an estimate, and its confidence. "Apply in the flow editor" opens the editor's
AI assistant with the change instruction filled in; the organiser asks, reviews the diff and
applies it to the draft. Once that draft is saved, the decision is recorded as `applied` (audit log
and domain event). Publishing stays a separate, explicit step. "Dismiss" records `dismissed`.

**Demo mode.** Segments are kept in the browser and matched against demo customers with
`segmentMatches`; demo journeys get segment and customer facts, so segment and A/B steps route as
they would live, and results show variants and segments. AI recommendations need a signed-in
workspace with AI configured, so the panel is hidden in demo mode.

**Not in this phase.** Push notifications, automatic segment changes (`automation.change_segment`)
and the `ai.*` steps are phase 6. Segment membership isn't stored or tracked over time; results by
segment use membership as of now. Recommendations are generated on request, not on a schedule.

## 9. Phase 6: push notifications, managed segments and AI steps

Migration `20261210090000_flows-phase6.sql` (additive; widens two check constraints). New live
steps:

| Step                    | Type                        | What it does                                                                                                                                       |
| ----------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Notification            | `communication.push`        | Browser notification: title (≤ 60), text (≤ 200) and an optional link (https, or a path on the web app; default My rewards).                       |
| Add to segment          | `customer.segment`          | Adds the customer to a managed segment.                                                                                                            |
| Move between segments   | `automation.change_segment` | Removes the customer from one managed segment and/or adds them to another. Both empty, or the same segment twice, is an error.                     |
| AI decision             | `ai.decision`               | The AI picks one of 2–4 paths the organiser wrote (name and description each). Paths are `a`–`d`; the fallback path is used whenever the AI can't. |
| AI personalised message | `ai.personalization`        | The organiser writes 2–4 versions of an SMS, email or notification; the AI picks one. It never writes or edits text. Consent rules apply as usual. |

**Managed segments.** A segment now has a `kind`: `rules` (as in phase 5) or `managed`, which has
no rules (`definition = '{}'`). Only journey steps change a managed segment's members, stored in
`customer_segment_members` with the run that added them. `change_segment` effects only touch active
managed segments of the same organization; anything else is ignored. The run's `segments` fact
combines rule matches and managed memberships (`engage_customer_segment_ids`), so a later
`condition.segment` step sees the change, also within the same advance (the interpreter updates its
local facts). Sizes and results by segment count managed members. The Segments page asks for the
kind on creation and shows managed segments with a "Filled by journeys" badge and no rule builder;
a managed segment's rules can't be set (400 `SEGMENT_MANAGED`).

**Web push.** Customers turn notifications on per organization on **My rewards** (`/me`): the
browser asks for permission, registers `/push-sw.js` and subscribes with the platform's VAPID public
key; the API stores the subscription (`push_subscriptions`, endpoint and keys only, no user agent).
The subscription is the opt-in, so push has no consent purpose; only customers of that organization
can subscribe (403 `PUSH_NOT_A_CUSTOMER`). Turning the switch off, the notification's **Turn off**
action (the one-click unsubscribe link) or the push service answering 404/410 revokes it. A push
step sends to up to five active subscriptions of the customer; without one it is skipped as
`no_contact`. The worker's `WebPushSender` signs with VAPID; delivery to any device counts as sent.
Without VAPID keys push messages go to the default sender (`MESSAGE_SENDER=log` only logs them) and the web app hides the
switch. Generate keys with `pnpm --filter @engage/worker vapid-keys`.

**AI steps: the AI only chooses.** When a journey reaches an AI step, the step waits for the
`flow.ai_decided` event and the database queues a `flow_ai_decisions` row with the option ids. The
worker's `flow-ai-steps` job claims rows (lease, up to three attempts, per-organization hourly cap),
builds the facts with `engage_flow_ai_facts` — counts, tags, segment names, consents and the step's
goal and options; never names, contact details or ids — and asks OpenRouter to call
`choose_option` with one of the given ids and a short reason. `parseAiChoice` rejects anything
else. `engage_flow_ai_result` stores the outcome and emits `flow.ai_decided`; the journey resumes
on that event. Every outcome is recorded with the model and reason, or a fallback reason:
`not_configured`, `rate_limited`, `invalid_answer`, `error` or `timeout` (the step's own wait, 1–60
minutes, also falls back). Requests for journeys that moved on are expired. The step's detail keeps
`{option, by: ai|fallback, reason?, model?, fallbackReason?}`.

**Results.** `engage_flow_insights` adds `ai`: per AI step and option, journeys that took it, how
many completed and how many the AI chose (the rest were fallbacks). **Journey results** shows an
"AI steps" table, the journey timeline shows "AI chose “Bonus”: <reason>" or the fallback and why,
and AI recommendations get `ai.<node>.<option>.journeys`, `….completion_rate` and
`ai.<node>.fallbacks` metrics. The flow-design assistant knows the new steps and only uses managed
segments for segment changes.

**Demo mode.** Demo journeys answer AI requests at once with a fixed pick per customer and step
(reason "Demo: picked without AI…", model `demo`), every other demo customer has notifications on,
and managed-segment members added by demo flows are kept in the browser so segment sizes update.

**Configuration (worker).** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`;
`OPENROUTER_API_KEY`, `AI_STEP_MODEL` (default `anthropic/claude-haiku-5.5`),
`AI_STEP_TIMEOUT_MS` (20000), `AI_STEP_PER_ORG_HOUR` (500), `AI_STEP_INTERVAL_MS` (5000),
`AI_STEP_BATCH` (10). The API needs only `VAPID_PUBLIC_KEY` to offer push.

**Not in this phase.** `ai.segmentation` and `ai.recommendation` (phase 7). No native mobile push.
Quiet hours and per-customer frequency caps are still not built.

## 10. Phase 7: AI segmentation and AI campaign recommendation

Migration `20261211090000_flows-phase7.sql` (additive; widens `flow_ai_decisions.step`). Two more
AI steps on the phase 6 request queue, with the same rule: the AI only picks one of the options
the organiser listed, from facts that identify nobody, and the fallback is used whenever it can't.

| Step                       | Type                | What it does                                                                                                                                                                        |
| -------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AI segmentation            | `ai.segmentation`   | Puts the customer in one of 2–4 managed segments (`segmentIds`, in order). With `exclusive` (default) it also removes them from the other listed segments. One output, `out`.       |
| AI campaign recommendation | `ai.recommendation` | Picks one of 2–4 of the organization's campaigns (`campaigns`: id, a short path name and a note on when it suits). Each campaign is a path (`a`–`d`), usually leading to a message. |

**Per-option context.** For these steps the worker also calls `engage_flow_ai_option_context`
(worker only), which returns, per option, the segment or campaign name, whether it can be used,
and whether the customer is already in that segment or already joined that campaign. Archived
segments, segments that aren't managed, and campaigns that aren't published or have ended are left
out of the prompt, so the AI can't pick them; an answer naming one is invalid and the fallback is
used. If no option is usable the step falls back (`error`). Segment changes go through the phase 6
`change_segment` effect, so only active managed segments of the organization are ever touched.

**Editor and results.** Segmentation lists managed segments only (it explains how to create them
when there are fewer than two); recommendation lists the organization's non-archived campaigns and
fills the path name from the campaign. Results, the journey timeline ("AI chose “Engaged”…") and
AI recommendation metrics cover both steps, with segment names resolved where the reader may see
segments. The flow-design assistant gets the organization's other draft and published campaigns
(id, name, lifecycle; up to 30) as `otherCampaigns` and rules for both steps.

**Demo mode.** Both steps run in demo journeys with the same instant demo picks as phase 6; demo
campaign ids are mapped to UUIDs like other demo records.

**Not in this phase.** `ai.content` and the other remaining spec steps (a later phase). The AI never
creates segments or campaigns.

## 11. Phase 8: more triggers

Migration `20261212090000_flows-phase8.sql` (additive: new nullable `campaign_flows` columns, new
functions, `engage_flow_event_context` replaced with the same signature). A journey can now start
in five more ways besides joining the campaign.

**One rule for every trigger.** A trigger starts a journey only for someone who joined the
campaign (an active participation) and has no journey in it yet. A run still belongs to exactly
one participation, so each participant goes through a campaign's journey at most once, whatever
starts it. Events that start nothing leave no run behind.

| Step             | Type                | Starts on                                                   | Settings                                                                     |
| ---------------- | ------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Check-in QR scan | `trigger.qr_scan`   | `visit.verified` (a participant scanned a check-in QR code) | `checkpointIds` (empty: any checkpoint in the campaign).                     |
| Manual start     | `trigger.manual`    | `flow.manual_start`, queued by staff                        | None. Staff choose everyone or one segment when they start it.               |
| Scheduled        | `trigger.scheduled` | `flow.scheduled_start`, queued by the worker at `startAt`   | `startAt` (ISO 8601 with offset; required to publish), optional `segmentId`. |
| Webhook          | `trigger.webhook`   | `flow.webhook`, from the organization's system              | None. The campaign's webhook key (below).                                    |
| Purchase         | `trigger.purchase`  | `purchase.recorded`, from the organization's system         | `minAmount` (0: any purchase).                                               |

**How a journey starts now.** `engage_flow_event_context` no longer creates runs. When the
event's customer joined the campaign and has no run, it returns the live flow as `start`; the
worker asks `triggerAccepts(graph, event)` (the trigger's type and its `acceptsStart` check, such
as the checkpoint list or the minimum amount) and only then calls `engage_flow_open_run` (worker
only), which inserts the run (`on conflict (participation_id) do nothing`) and advances it from the
trigger. A run opened but not started (a worker stopped in between) is started by the next event.
Joining the campaign goes through the same path, so `trigger.customer_registered` behaves as before.

**Anonymous scans.** Public `/q/:code` scans are counted without identifying anyone, so they can't
start a personal journey. `trigger.qr_scan` starts on the authenticated check-in scan (a verified
visit). The scan that starts the journey doesn't count towards a later check-in step.

**Manual start.** `POST /campaigns/:id/flow/start` (`campaigns.manage`) with an optional
`segmentId` calls `engage_flow_start_manually`, which checks the live flow starts with
`trigger.manual` (409 `FLOW_NOT_MANUAL`) and emits one `flow.manual_start` per participant without
a journey (and without a pending start), up to 20,000 per call. The event's idempotency key is
`flow.manual_start:<participation>`, so starting again only adds people who joined since. The
editor shows a "Start now" panel on the trigger once the flow is published.

**Scheduled start.** The worker's `flow-timers` job first calls `engage_flow_fire_schedules`
(worker only), which finds live flows whose trigger is `trigger.scheduled` with `startAt` in the
past, emits `flow.scheduled_start` for each participant without a journey (only segment members
when `segmentId` is set) and records the version in `campaign_flows.schedule_fired_version`, so a
schedule fires once per published version. People who join afterwards aren't added; publishing a
new version fires again for everyone still without a journey. The editor shows the time in the
browser's time zone and stores an ISO instant.

**Journey webhook.** Each campaign can have one webhook key. `POST /campaigns/:id/flow/webhook/key`
(`campaigns.manage`) creates a random key (`whk_` + 43 characters), returns it once and stores only
its SHA-256 and last four characters; a new key replaces the old one at once. The organization's
system calls `POST /public/journeys/:id/webhook` with `Authorization: Bearer <key>` and
`{ type: "start" | "purchase", email | customerId, amount?, currency?, orderId? }`. The database
function `engage_flow_webhook` checks the key, that the live trigger matches the call type, and
that the customer joined; a plain call emits `flow.webhook` once per participant, a purchase emits
`purchase.recorded` once per order (`orderId`), so a purchase under the minimum doesn't block a
later, larger one. Responses: 202 `started` / `recorded` / `already_started` / `duplicate`;
401 `FLOW_WEBHOOK_KEY_INVALID` (also for an unknown campaign); 404 `FLOW_WEBHOOK_NOT_PARTICIPANT`;
409 `FLOW_WEBHOOK_WRONG_TRIGGER` or `FLOW_WEBHOOK_NOT_LIVE`. The editor's webhook panel shows the
address, an example body and the key's last four characters, and creates or replaces the key.

**Design assistant.** The AI may use the new triggers when the organiser asks for another start;
otherwise it keeps `trigger.customer_registered`.

**Demo mode.** Demo journeys start from the flow's trigger: a check-in trigger at the customer's
first verified visit (only customers with one), a schedule at its time (none before it, only
segment members when set), and manual, webhook and purchase starts as if everyone who joined had
been started an hour later. Starting by hand and webhook keys need a signed-in workspace.

**Not in this phase.** `trigger.link_click` (needs tracked links) and `trigger.form_submission`
(needs forms) move to a later phase with the rest of the roadmap.

## 12. Phase 9: rewards and codes

Migration `20261213090000_flows-phase9.sql` (additive: the `flow_codes` table, new functions, a
widened check on `flow_reward_grants.reason`, two new overloads whose old signatures now call
them, and create-or-replace of `engage_flow_run_json`, `engage_flow_apply`,
`engage_flow_event_context`, `engage_flow_insights` and `engage_my_flow_journey` with the same
signatures). Nine more steps are live; the remaining 23 planned steps move to phase 10.

| Step             | Type                        | What it does                                                                                                           |
| ---------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Coupon           | `reward.coupon`             | Gives one of the organization's `discount_coupon` or `sponsor` rewards.                                                |
| Discount         | `reward.discount`           | Gives a `discount_coupon` reward (percent or amount off the next purchase).                                            |
| Gift             | `reward.gift`               | Gives a `physical_gift` reward, collected in a shop.                                                                   |
| Digital voucher  | `reward.voucher`            | Gives a `digital` reward; the customer's wallet shows its code.                                                        |
| Prize redemption | `reward.prize_redemption`   | Waits until a reward this journey gave out is redeemed: "Redeemed" or "Not redeemed" (after `timeoutHours`, 1-2160).   |
| Generate code    | `automation.unique_code`    | Creates a code unique in the organization (`PREFIX-7K2M9QXA`, prefix optional), once per journey and step.             |
| Wait until       | `automation.schedule`       | Waits until `until` (ISO 8601 with offset); journeys that arrive later go straight on.                                 |
| Purchase status  | `condition.purchase_status` | "Bought" when the customer has at least `minPurchases` reported purchases in the campaign; can wait `waitHours` first. |
| Track revenue    | `analytics.revenue`         | Records the purchase that moved the journey here (`source: "purchase"`) or a fixed `amount` and `currency`.            |

**Typed reward steps.** Coupon, discount, gift and voucher work like "Unlock reward" (§6): stock,
dates and per-customer limits apply, and the claim's 6-character code is what the customer
shows. The effect carries the allowed reward types; a reward of another type is recorded as
unavailable with reason `wrong_type` and the journey carries on. The editor only offers rewards of
the step's types.

**Prize redemption.** The facts gain `rewardClaims` (rewards this journey gave out and their claim
status; open claims past their expiry count as expired). The step goes straight to "Redeemed"
when the claim is already redeemed, straight to "Not redeemed" when nothing was given or the
claim expired or was cancelled, and otherwise waits for `reward.redeemed` with that reward. A
reward given out earlier in the same pass is pending until the database issues it, so the step
waits for it. Staff redeem rewards without a campaign, so `engage_flow_event_context` routes a
`reward.redeemed` event to the campaign of the journey that issued the claim
(`flow_reward_grants.claim_id`).

**Codes.** `engage_flow_generate_code` (private) inserts into `flow_codes` (unique per run and
step, and per organization). Message text may use `{{code}}`: `engage_flow_apply` fills in the
journey's latest code when it queues the message (empty when there is none), so the worker and
providers never see the placeholder. Participants see their codes on the campaign page; organisers
see them in the journey detail.

**Purchases.** The journey webhook (§11) now records `type: "purchase"` calls whenever the journey
is live, whatever its trigger, and also after the customer's journey started; only plain start
calls still need `trigger.webhook`. The facts gain `purchases` (reported purchases in this
campaign). A purchase may carry `couponCode`: when it matches an open `discount_coupon` or
`sponsor` claim of that customer and the amount meets the reward's `min_spend`, the claim is
redeemed (method `automatic`) and `reward.redeemed` is emitted. The response then includes
`coupon`: `redeemed`, `not_found` or `below_min_spend`.

**Revenue.** `track_revenue` emits `flow.revenue` (amount, currency, order id; keyed per run and
step). `GET /campaigns/:id/flow/stats` adds `revenue` (per currency: amount and journeys; never
converted), `codes` (per step) and `redeemed` per reward step. These are measured values: amounts
the till reported or fixed amounts the organiser set.

**Demo mode.** Demo journeys play the new steps through the engine: every other customer buys a
day after their journey starts, two in three collect a reward two days after getting it, codes
are generated per customer, and revenue adds up in the results.

**Not in this phase.** Outgoing webhook requests, customer updates, location checks, campaign
completion, link and form triggers, games, forms and `ai.content` (phase 10, §13).

## 13. Phase 10: automation and outputs

Migration `20261214090000_flows-phase10.sql` (additive: the `customer_attributes`,
`flow_signing_secrets` and `flow_webhook_requests` tables, new functions, and create-or-replace of
`engage_flow_run_json`, `engage_flow_apply`, `engage_flow_event_context` and
`engage_flow_insights` with the same signatures). Six more steps are live; the remaining 17
planned steps move to phase 11.

| Step               | Type                            | What it does                                                                                                           |
| ------------------ | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Webhook request    | `automation.webhook_request`    | POSTs a signed JSON body to the organiser's https address and waits: "Delivered" or "Failed" (after `timeoutMinutes`). |
| Update customer    | `automation.update_customer`    | Sets or clears up to 5 profile fields and removes tags.                                                                |
| Campaign completed | `condition.campaign_completion` | "Completed" when the customer completed another campaign's journey; can wait `waitHours` (0-2160) for it.              |
| Track engagement   | `analytics.engagement`          | Records a named engagement (`flow.engagement`), counted once per journey.                                              |
| Redirect           | `end.redirect`                  | Ends the journey; the participant's journey card shows a button to an https `url` with `label`.                        |
| AI content         | `ai.content`                    | Sends an SMS, email or push message that AI drafted in the editor and a person approved.                               |

**Outgoing webhooks.** The step emits `call_webhook`; `engage_flow_request_webhook` queues a row in
`flow_webhook_requests` (one per run and step) and the run waits for `flow.webhook_done`. The
worker's `flow-webhooks` job (every `WEBHOOK_INTERVAL_MS`, `WEBHOOK_BATCH` at a time) claims due
requests with `engage_flow_claim_webhooks`, which returns the campaign's secret and the payload;
requests whose run moved on are marked `expired`, and a campaign without a secret fails with
`no_secret`. Each call:

- is a POST of `{id, event, occurredAt, attempt, campaign{id,name}, journey{id,step}, customer{id,
attributes}}`, plus the customer's name, email and phone only when `includeContact` is on and
  the customer is active;
- carries `Engage-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>`,
  `Engage-Event` and `Engage-Delivery` (the request id, for de-duplication);
- must answer 2xx within `WEBHOOK_TIMEOUT_MS` (10 s). 408, 425, 429, 5xx, time-outs and network
  errors are retried (3 attempts, 30 s then 2 min apart); other 4xx are final (`rejected`), and
  3xx are never followed (`redirect`).

`engage_flow_webhook_result` records the outcome and, when it is final, emits `flow.webhook_done`
with `{nodeId, ok, status, reason}`. The worker never logs the address, body or secret, and
ignores response bodies.

**Private networks.** The editor and the engine accept only https addresses on the default port,
without credentials, local names (`localhost`, `.local`, `.internal`…) or private IP literals
(`webhookUrlProblem`). The worker checks again when connecting: a host name that resolves to any
private, loopback, link-local or metadata address is refused (`blocked_address`), which also
covers DNS rebinding.

**Signing secret.** One per campaign (`whsec_` + 32 random bytes, base64url), generated by the API,
shown once and stored in `flow_signing_secrets`, which has no table privileges: only
`engage_flow_signing_secret` (configured, last 4 characters, created) and
`engage_flow_rotate_signing_secret` touch it, both checking `campaigns.manage`. A flow with a
Webhook request step can't be published until the campaign has a secret (an error on the step in
`GET .../flow` and `POST .../flow/publish`).

**Profile fields.** `customer_attributes` holds short key-value pairs per customer (names
`^[a-z][a-z0-9_]{0,39}$`, values one line of up to 100 characters, at most 50 per customer).
Update customer can't change names or contact details. The facts gain `attributes`, and If/else
rules gain `{fact: "attribute", key, op: is | is_not | set | not_set, value}` (case-insensitive).

**Campaign completed.** The facts gain `completedCampaigns`. `engage_flow_event_context` also
routes `flow_run.completed` to the customer's journeys in other campaigns that wait for it.

**AI content.** `POST /campaigns/:id/flow/ai/content` (`campaigns.manage`, the organization's AI
rate limit) sends the channel, the brief and the campaign's name, type and dates to the model,
never customer data. The answer is checked against the channel's length limits and the allowed
placeholders, with one repair round; nothing is saved. The organiser edits the draft and ticks
"approve"; any change to the message clears the approval, and an unapproved step can't be
published. At run time the step sends exactly the approved text with the same consent and opt-out
rules as the message steps (a step that somehow isn't approved is skipped). The step isn't offered
to the flow-design AI.

**Results.** `GET /campaigns/:id/flow/stats` adds `engagement` (journeys per name) and `webhooks`
(delivered, failed and pending per step). The journey detail adds `webhooks` (outcomes only, no
address or body) and the customer's `attributes` (empty without `customers.read`).

**Demo mode.** Demo journeys play the new steps through the engine: webhook calls are shown as
delivered at once (nothing is sent), profile fields and engagement are recorded, and one in three
customers completes the campaign a "Campaign completed" step waits for, 12 hours in.

**Not in this phase.** Link and form triggers, location checks, games, quizzes, polls, forms and the
other planned steps (phase 11, §14).

## 14. Phase 11: forms and questions

Migration `20261215090000_flows-phase11.sql` (additive: the `flow_form_responses` table, new
functions, and create-or-replace of `engage_flow_run_json`, `engage_my_flow_journey` and
`engage_flow_insights` with the same signatures). Nine more steps are live; the remaining 8
planned steps (games, location checks…) move to phase 12.

| Step              | Type                         | What it does                                                                                                         |
| ----------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Tracked link      | `trigger.link_click`         | Starts the journey when a participant opens `/c/:id/go`; can then send them on to an https `url`.                    |
| Form submission   | `trigger.form_submission`    | Starts the journey when the participant sends a start form (up to 10 questions) shown on their journey card.         |
| Registration form | `customer.registration_form` | Asks for the name and, if chosen, an optional or required mobile number; saves them on the customer.                 |
| Phone number      | `customer.phone`             | Asks for a mobile number with its country code.                                                                      |
| Custom form       | `customer.custom_form`       | Up to 10 questions of any kind; answers can be saved as profile fields.                                              |
| Customer profile  | `customer.profile`           | Questions whose answers are always saved as profile fields (`saveAs`).                                               |
| Quiz              | `engagement.quiz`            | Choice questions with a right answer; "Passed" at `passCount` right answers, otherwise "Failed"; can show the score. |
| Poll              | `engagement.poll`            | One question with 2-6 options; can branch by answer (`o1`…`o6`) and save the answer as a profile field.              |
| Survey            | `engagement.survey`          | Ratings, yes / no, choices and short text.                                                                           |

Every form step waits for `flow.form_answered` and has a "No answer" path after `timeoutHours`
(default 168). Registration and phone steps can skip themselves (`skipIfKnown`) when the customer
already has a name or number on file; the facts gain `contact {name, phone}`.

**Answering.** The participant's journey card shows the form of the step their journey waits at
(`next.form`, from `publicForm`: labels, kinds and options only; quiz answers are never sent). A
participant who joined but has no journey yet sees the start form (`status: "not_started"`).
`POST /me/campaigns/:id/journey/answers` checks and scores the answers in the API with
`checkResponse` (required questions, kinds, options, lengths up to 500 characters, phone numbers
normalised to `+` and 8-15 digits) and calls `engage_flow_submit_form`, which checks again that the
journey is waiting at that step on that flow version and that the time hasn't run out, stores one
response per participation and step, saves name, phone and profile fields (at most 50), and
emits `flow.form_answered` (or `flow.form_submitted` for a start form) once, with the step, port,
score and total.

**Tracked link.** `/c/:id/go` (signed in, joined) calls `POST /me/campaigns/:id/journey/link`;
`engage_flow_link_click` emits `flow.link_clicked`, starts the journey once and returns the
step's `url`.

**Privacy.** `flow_form_responses.tally` holds only closed answers (`question=value`, quiz
`question=right|wrong`), which the results count. Free-text answers are only in the journey
detail, readable with `customers.read`.

**Results.** `GET /campaigns/:id/flow/stats` adds `forms` (per step: responses, passed, average
score and the counts of closed answers) and `linkClicks`. The results show option bars, average
ratings and the share of right answers per quiz question; the journey detail adds `answers`.

**Demo mode.** Three in four demo customers answer a form three hours after it opens, quizzes are
answered right three times in four, and journeys with link or form triggers start an hour after
joining.

**Not in this phase.** Games, location checks and the other planned steps (phase 12, §15).

## 15. Phase 12: games and location

Migration `20261216090000_flows-phase12.sql` (additive: the `flow_game_plays` and
`flow_location_checks` tables, new functions, and create-or-replace of `engage_my_flow_journey`
and `engage_flow_insights` with the same signatures). Five more steps are live; the remaining 3
planned steps (referral, contest, WhatsApp OTP) move to phase 13.

| Step           | Type                       | What it does                                                                                                      |
| -------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Spin & win     | `engagement.spin_win`      | A prize wheel: 1-6 prizes with a chance (%) and stock each. Each prize has its own path, plus "No prize".         |
| Scratch card   | `engagement.scratch_card`  | The same draw as a card the participant scratches (or reveals with a button).                                     |
| Treasure hunt  | `engagement.treasure_hunt` | 1-10 clues, each pointing to a campaign checkpoint; a verified visit there solves it. In order or any order.      |
| Challenge      | `engagement.challenge`     | A task with a deadline (1-2160 h): verified visits, different checkpoints, purchases or an amount spent.          |
| Location check | `condition.location`       | The participant shares their position once; "Nearby" when within `radiusMeters` (50-5000) of a chosen checkpoint. |

**Prize draws.** Chances add up to 100% at most; the rest is "No prize". When the participant
plays, `POST /me/campaigns/:id/journey/play` draws with `crypto.randomInt` (`drawPrize`) and calls
`engage_flow_play_game`, which checks the journey waits at that step on that version and hasn't
timed out, serialises plays of the step (an advisory lock), turns a prize that has run out
(`stock`, 0 = no limit, counted over the campaign) into "No prize", records one play per
participation and step, and emits `flow.game_played` with the prize's port. Participants see
prize names only (`publicGame`): never chances or stock. The wheel's segments are equal, so it
doesn't show the odds either; the animation only shows the result the server drew.

**Treasure hunts and challenges** run in the engine on `visit.verified` and `purchase.recorded`.
Hunts remember solved clues in the step's memory; in order, the participant sees only the next
clue. Challenges count each event once (by event id, or by checkpoint for "different
checkpoints"), add up amounts in the chosen currency for "amount spent", and take "Ran out of
time" at the deadline. The journey card shows progress and the deadline.

**Location checks.** `POST /me/campaigns/:id/journey/location` takes the position and its accuracy
(fixes less precise than 1 km are refused, 422 `LOCATION_INACCURATE`). `engage_flow_check_location`
computes the great-circle distance to the step's checkpoints (all active campaign checkpoints
when none are chosen; their locations need a latitude and longitude) and stores only the result
and the distance rounded to 10 m, never the position; the API doesn't log it. With "try again"
on (`untilNear`, the default) a check from too far away isn't recorded and the participant sees
the distance rounded to 100 m; with it off it takes "Not nearby". Phone positions can be faked:
the step's help says not to guard valuable prizes with it alone.

**Results.** `GET /campaigns/:id/flow/stats` adds `games` (per step: plays, plays without a prize
and prizes won per prize) and `locations` (nearby, not nearby). The results show bars per prize
with the stock left; the journey detail lists the prize won and the location result with each
path's label (e.g. "Won: Free coffee"). The participant's milestones add "You won: …",
"…: solved" and "Challenge done: …".

**Demo mode.** Three in four demo customers play a game three hours after it opens (the draw is
fixed per customer and step, and stock runs out), four in five who share a location are nearby,
and demo visits go to the treasure hunt's next checkpoint.

**Not in this phase.** Referral, contest and WhatsApp OTP (phase 13).

## 16. Phase 13: WhatsApp OTP, contests and referrals

Migration `20261217090000_flows-phase13.sql` (additive: the `flow_otp_codes`,
`flow_contest_entries`, `flow_contest_results`, `flow_referral_codes` and `flow_referrals` tables,
new functions, and create-or-replace of `engage_flow_insights` with the same signature). The last
3 planned steps are live; the node library has no planned steps left.

| Step         | Type                    | What it does                                                                                                             |
| ------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| WhatsApp OTP | `customer.whatsapp_otp` | Sends a 6-digit code with an approved WhatsApp template and checks it. Paths: "Verified", "Wrong code", "Didn't verify". |
| Contest      | `engagement.contest`    | A written entry (50-2000 characters) until entries close. Organisers place entries; each placing has its own path.       |
| Referral     | `engagement.referral`   | A personal invite link; "Target reached" once 1-50 friends join through it, optionally "Timed out".                      |

**WhatsApp OTP.** Publishing a flow with this step is refused (`NODE_CHECK`, "needs a WhatsApp
provider") until the API's `WHATSAPP_SENDER` names a real sender. Today the only values are
`none` (the default, which blocks it) and `log` (development only: codes go to the worker log, and
production refuses it), so a real provider is the remaining step before it can go live. The
participant types their number (E.164 after normalising; 422 `OTP_PHONE_INVALID`). The API makes
the code with `crypto.randomInt` and `engage_flow_otp_request` stores a salted SHA-256 hash, the
expiry (5-30 minutes) and the code itself only until the worker claims it. Up to 3 codes per
step, a minute apart (429 `OTP_WAIT` with `retryAfter`, 409 `OTP_TOO_MANY`); a new code replaces
the pending one. The worker's `OtpDispatcher` claims codes (`engage_flow_claim_otps` clears the
plain code as it hands it out), sends the template with the code as its only variable and records
the outcome; a failed send isn't retried, the participant asks for a new code. Neither the code
nor the number is logged. `engage_flow_otp_verify` compares hashes, counts attempts (3-10) and
emits `flow.otp_checked` with `verified` (and saves the number to the customer) or `failed` once
the attempts are used up. Without an answer the step takes "Didn't verify" after `timeoutHours`.

**Contests.** Entries are open until `closesAt` (required to publish). One entry per participant
(409 `CONTEST_ALREADY_ENTERED`), emitted as `flow.contest_entered`; the journey then waits for the
results for up to `resultsDays`. In the campaign's results, "Judge entries" opens the entries
(people with `customers.read` see the text; others see counts). Organisers shortlist and place
entries (`campaigns.manage` and `customers.read`; up to 5 placings, and a placing can go to more than
one entry for a tie). After entries close, "Announce results"
(`engage_flow_contest_announce`, `campaigns.manage`, once per step under an advisory lock) emits
`flow.contest_result` for every entry: the placing's path, or "Not placed". Placings are locked
from then on (409 `CONTEST_ANNOUNCED`); announcing before the close is 409 `CONTEST_OPEN`.
Participants who never entered take "No entry" at the close; entrants not announced by
`resultsDays` take "Not placed".

**Referrals.** `POST /me/campaigns/:id/journey/referral` makes (once) a 12-hex invite code for the
participant and step. The journey card shows the link `/c/<campaign>?ref=<code>` with copy and
share buttons. The campaign page keeps `ref` in session storage through sign-in and sends it with
the join; `engage_flow_referral_credit` counts a friend only when they joined within the last 10
minutes, aren't the referrer, and haven't been counted for anyone before. Each friend emits
`flow.referral_joined` with the referrer's new count, and the step takes "Target reached" at the
target.

**Results.** `GET /campaigns/:id/flow/stats` adds `otp` (per step: codes, delivered, verified,
failed, test-only), `contests` (entries, shortlisted, placed, announced) and `referrals` (links,
friends). The journey detail adds the contest entry with its judging, and the friends who joined.
The participant's milestones add "WhatsApp number verified", "<contest>: <placing>" and
"N friends joined".

**Demo mode.** Demo codes go to the "test log" an hour in and one in seven is entered wrong; three
in four demo customers send a contest entry four hours in (if still open); the organiser's
judging and announcement are kept in this browser and replayed; one in three demo customers
bring the whole referral target and half of the rest one friend, 12 hours apart. Demo publishing
doesn't check for a WhatsApp provider.
