"use client";

import { type ConfigField, type FlowIssue, type Rule } from "@engage/flows";
import { AlertCircle, AlertTriangle, Copy, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { StepIcon } from "./flow-icons";
import { CATEGORY_STYLE, def, portsOf, type StepNode } from "./flow-model";
import {
  AiFallbackPicker,
  AiOptionsEditor,
  CampaignOptionsEditor,
  MessageVariantsEditor,
  SegmentListEditor,
  withFallback,
} from "./ai-step-editors";
import { AiContentEditor, AttributesEditor, CampaignPicker } from "./automation-editors";
import { OptionsEditor, QuestionsEditor } from "./form-editors";
import { CluesEditor, PrizesEditor } from "./game-editors";
import { CheckpointPicker, RewardPicker, SegmentPicker, VariantsEditor } from "./step-pickers";
import { TriggerPanel } from "./trigger-panels";

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

/** Settings for the selected step, generated from its registry definition. */
export function NodeSettings({
  campaignId,
  node,
  readOnly,
  onChange,
  onDelete,
  onDuplicate,
  onClose,
}: {
  campaignId: string;
  node: StepNode;
  readOnly: boolean;
  onChange: (patch: { label?: string; config?: Record<string, unknown> }) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onClose: () => void;
}) {
  const d = def(node.data.type);
  const issues = node.data.issues;
  const fieldIssue = (key: string) =>
    issues.find((i) => i.path === key || i.path?.startsWith(`${key}.`));
  const set = (key: string, value: unknown) =>
    onChange({ config: { ...node.data.config, [key]: value } });

  return (
    <aside
      className="flex h-full w-80 shrink-0 flex-col border-l bg-card"
      aria-label="Step settings"
    >
      <div className="flex items-start gap-2.5 border-b p-4">
        {d && (
          <span
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-lg",
              CATEGORY_STYLE[d.category].chip,
            )}
          >
            <StepIcon name={d.icon} category={d.category} className="size-4" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{d?.title ?? node.data.type}</p>
          <p className="text-xs text-muted-foreground">{d?.description}</p>
        </div>
        <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label="Close settings">
          <X />
        </Button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {issues.length > 0 && (
          <ul className="space-y-1.5">
            {issues.map((i, n) => (
              <IssueLine key={n} issue={i} />
            ))}
          </ul>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="step-label">Name on canvas</Label>
          <Input
            id="step-label"
            value={node.data.label ?? ""}
            placeholder={d?.title}
            maxLength={80}
            disabled={readOnly}
            onChange={(e) => onChange({ label: e.target.value || undefined })}
          />
        </div>

        {d?.availability === "planned" && (
          <p className="rounded-lg bg-amber-500/10 p-3 text-xs text-amber-800">
            This step is planned for phase {d.phase}. You can sketch with it, but a flow that uses
            it can’t be published until it ships.
          </p>
        )}

        {d?.availability === "live" &&
          d.fields.map((f) => (
            <Field
              key={f.key}
              campaignId={campaignId}
              field={f}
              value={node.data.config[f.key]}
              config={node.data.config}
              nodeType={node.data.type}
              issue={fieldIssue(f.key)}
              disabled={readOnly}
              onChange={(v) => set(f.key, v)}
              onConfig={(config) => onChange({ config })}
            />
          ))}

        {d?.availability === "live" && (
          <TriggerPanel campaignId={campaignId} nodeType={node.data.type} readOnly={readOnly} />
        )}

        {d?.availability === "live" && !d.terminal && (
          <div className="space-y-1">
            <p className="text-xs font-medium">Paths out</p>
            <ul className="flex flex-wrap gap-1.5">
              {portsOf(node.data).map((p) => (
                <li key={p.id} className="rounded-md bg-muted px-2 py-0.5 text-xs">
                  {p.label}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {!readOnly && (
        <div className="flex gap-2 border-t p-3">
          <Button
            size="sm"
            variant="outline"
            onClick={onDuplicate}
            disabled={d?.category === "trigger"}
          >
            <Copy /> Duplicate
          </Button>
          <Button size="sm" variant="destructive" onClick={onDelete}>
            <Trash2 /> Delete
          </Button>
        </div>
      )}
    </aside>
  );
}

export function IssueLine({ issue, onSelect }: { issue: FlowIssue; onSelect?: () => void }) {
  const Icon = issue.level === "error" ? AlertCircle : AlertTriangle;
  return (
    <li>
      <button
        type="button"
        disabled={!onSelect}
        onClick={onSelect}
        className={cn(
          "flex w-full items-start gap-2 rounded-lg p-2 text-left text-xs",
          issue.level === "error"
            ? "bg-destructive/10 text-destructive"
            : "bg-amber-500/10 text-amber-800",
          onSelect && "hover:underline",
        )}
      >
        <Icon className="mt-px size-3.5 shrink-0" />
        <span>{issue.message}</span>
      </button>
    </li>
  );
}

/** An ISO instant as a `datetime-local` value in the browser's time zone. */
function toLocalInput(value: unknown): string {
  if (typeof value !== "string" || !value) return "";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "";
  const local = new Date(at.getTime() - at.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function Field({
  campaignId,
  field,
  value,
  config,
  nodeType,
  issue,
  disabled,
  onChange,
  onConfig,
}: {
  campaignId: string;
  field: ConfigField;
  value: unknown;
  /** The whole step config, for fields that depend on others (the AI fallback). */
  config: Record<string, unknown>;
  nodeType: string;
  issue?: FlowIssue;
  disabled: boolean;
  onChange: (v: unknown) => void;
  onConfig: (config: Record<string, unknown>) => void;
}) {
  const id = `field-${field.key}`;
  const invalid = issue?.level === "error";
  let control: React.ReactNode;
  switch (field.kind) {
    case "text":
      if (field.multiline) {
        control = (
          <Textarea
            id={id}
            rows={6}
            value={typeof value === "string" ? value : ""}
            placeholder={field.placeholder}
            aria-invalid={invalid || undefined}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          />
        );
        break;
      }
      control = (
        <Input
          id={id}
          value={typeof value === "string" ? value : ""}
          placeholder={field.placeholder}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      );
      break;
    case "datetime":
      // Shown in the browser's time zone, stored as an ISO 8601 instant.
      control = (
        <Input
          id={id}
          type="datetime-local"
          value={toLocalInput(value)}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          onChange={(e) => {
            const at = e.target.value ? new Date(e.target.value) : null;
            onChange(at && !Number.isNaN(at.getTime()) ? at.toISOString() : "");
          }}
        />
      );
      break;
    case "number":
      control = (
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={field.min}
          max={field.max}
          value={typeof value === "number" ? value : value === null ? "" : String(value ?? "")}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        />
      );
      break;
    case "boolean":
      control = (
        <input
          id={id}
          type="checkbox"
          className="size-4"
          checked={value === true}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
      );
      break;
    case "select":
      control = (
        <select
          id={id}
          className={selectClass}
          value={typeof value === "string" ? value : ""}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        >
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
      break;
    case "list":
      control = (
        <Input
          id={id}
          value={Array.isArray(value) ? value.join(", ") : ""}
          placeholder={field.placeholder ? `${field.placeholder}, …` : "Comma-separated"}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          onChange={(e) => {
            const parts = e.target.value
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            // Numeric lists (days of week) stay numbers.
            onChange(
              parts.every((p) => /^\d+$/.test(p)) && field.key === "daysOfWeek"
                ? parts.map(Number)
                : parts,
            );
          }}
        />
      );
      break;
    case "reward":
      control = (
        <RewardPicker
          id={id}
          value={value}
          invalid={invalid}
          disabled={disabled}
          rewardTypes={field.rewardTypes}
          onChange={onChange}
        />
      );
      break;
    case "checkpoints":
      control = (
        <CheckpointPicker
          campaignId={campaignId}
          value={value}
          disabled={disabled}
          onChange={onChange}
        />
      );
      break;
    case "segment":
      control = (
        <SegmentPicker
          id={id}
          value={value}
          invalid={invalid}
          disabled={disabled}
          managedOnly={field.managedOnly}
          optional={field.optional}
          onChange={onChange}
        />
      );
      break;
    case "variants":
      control = <VariantsEditor value={value} disabled={disabled} onChange={onChange} />;
      break;
    case "ai_options":
      control = (
        <AiOptionsEditor
          value={value}
          disabled={disabled}
          onChange={(list) => onConfig(withFallback(config, "options", list))}
        />
      );
      break;
    case "message_variants":
      control = (
        <MessageVariantsEditor
          value={value}
          channel={config.channel === "email" || config.channel === "push" ? config.channel : "sms"}
          disabled={disabled}
          onChange={(list) => onConfig(withFallback(config, "variants", list))}
        />
      );
      break;
    case "segments":
      control = (
        <SegmentListEditor
          value={value}
          disabled={disabled}
          onChange={(list) => onConfig(withFallback(config, "segmentIds", list))}
        />
      );
      break;
    case "ai_campaigns":
      control = (
        <CampaignOptionsEditor
          campaignId={campaignId}
          value={value}
          disabled={disabled}
          onChange={(list) => onConfig(withFallback(config, "campaigns", list))}
        />
      );
      break;
    case "ai_fallback":
      control = (
        <AiFallbackPicker
          id={id}
          nodeType={nodeType}
          config={config}
          invalid={invalid}
          disabled={disabled}
          onChange={onChange}
        />
      );
      break;
    case "campaign":
      control = (
        <CampaignPicker
          id={id}
          campaignId={campaignId}
          value={value}
          invalid={invalid}
          disabled={disabled}
          onChange={onChange}
        />
      );
      break;
    case "attributes":
      control = <AttributesEditor value={value} disabled={disabled} onChange={onChange} />;
      break;
    case "questions":
      control = (
        <QuestionsEditor
          variant={field.variant}
          value={value}
          disabled={disabled}
          onChange={onChange}
        />
      );
      break;
    case "options":
      control = (
        <OptionsEditor
          value={value}
          max={field.max}
          label="Option"
          disabled={disabled}
          onChange={(options) => onChange(options)}
        />
      );
      break;
    case "prizes":
      control = <PrizesEditor value={value} disabled={disabled} onChange={onChange} />;
      break;
    case "clues":
      control = (
        <CluesEditor
          campaignId={campaignId}
          value={value}
          disabled={disabled}
          onChange={onChange}
        />
      );
      break;
    case "ai_content":
      // Has its own labels: channel, brief, subject, message and approval.
      return (
        <AiContentEditor
          campaignId={campaignId}
          config={config}
          disabled={disabled}
          onConfig={onConfig}
        />
      );
    case "rules":
      control = (
        <RulesEditor
          value={Array.isArray(value) ? (value as Rule[]) : []}
          disabled={disabled}
          onChange={onChange}
        />
      );
      break;
  }
  return (
    <div
      className={cn("space-y-1.5", field.kind === "boolean" && "flex items-center gap-2 space-y-0")}
    >
      {field.kind === "boolean" ? (
        <>
          {control}
          <Label htmlFor={id}>{field.label}</Label>
        </>
      ) : (
        <>
          <Label htmlFor={id}>{field.label}</Label>
          {control}
        </>
      )}
      {field.help && field.kind !== "boolean" && (
        <p className="text-[11px] text-muted-foreground">{field.help}</p>
      )}
      {issue && (
        <p className={cn("text-[11px]", invalid ? "text-destructive" : "text-amber-700")}>
          {issue.message}
        </p>
      )}
    </div>
  );
}

const FACTS: { value: Rule["fact"]; label: string }[] = [
  { value: "points_balance", label: "Points balance" },
  { value: "verified_visits", label: "Verified visits" },
  { value: "unique_checkpoints", label: "Checkpoints visited" },
  { value: "unique_businesses", label: "Shops visited" },
  { value: "has_tag", label: "Customer tag" },
  { value: "attribute", label: "Profile field" },
];

const ruleFor = (fact: Rule["fact"]): Rule =>
  fact === "has_tag"
    ? { fact, op: "is", value: "vip" }
    : fact === "attribute"
      ? { fact, key: "tier", op: "is", value: "gold" }
      : { fact, op: "gte", value: 1 };

function RulesEditor({
  value,
  disabled,
  onChange,
}: {
  value: Rule[];
  disabled: boolean;
  onChange: (v: Rule[]) => void;
}) {
  const update = (i: number, rule: Rule) => onChange(value.map((r, n) => (n === i ? rule : r)));
  return (
    <div className="space-y-2">
      {value.map((r, i) => (
        <div key={i} className="space-y-1.5 rounded-lg border p-2">
          <div className="flex gap-1.5">
            <select
              className={selectClass}
              value={r.fact}
              disabled={disabled}
              aria-label="Fact"
              onChange={(e) => {
                update(i, ruleFor(e.target.value as Rule["fact"]));
              }}
            >
              {FACTS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
            <Button
              size="icon-sm"
              variant="ghost"
              disabled={disabled || value.length <= 1}
              onClick={() => onChange(value.filter((_, n) => n !== i))}
              aria-label="Remove rule"
            >
              <X />
            </Button>
          </div>
          {r.fact === "attribute" && (
            <Input
              value={r.key}
              disabled={disabled}
              aria-label="Profile field name"
              placeholder="tier"
              className="font-mono text-xs"
              onChange={(e) =>
                update(i, { ...r, key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })
              }
            />
          )}
          <div className="flex gap-1.5">
            <select
              className={cn(selectClass, "w-24")}
              value={r.op}
              disabled={disabled}
              aria-label="Comparison"
              onChange={(e) => update(i, { ...r, op: e.target.value } as Rule)}
            >
              {r.fact === "has_tag" ? (
                <>
                  <option value="is">is</option>
                  <option value="is_not">is not</option>
                </>
              ) : r.fact === "attribute" ? (
                <>
                  <option value="is">is</option>
                  <option value="is_not">is not</option>
                  <option value="set">has a value</option>
                  <option value="not_set">is empty</option>
                </>
              ) : (
                <>
                  <option value="gte">at least</option>
                  <option value="lte">at most</option>
                  <option value="eq">exactly</option>
                </>
              )}
            </select>
            {!(r.fact === "attribute" && (r.op === "set" || r.op === "not_set")) && (
              <Input
                value={String(r.value)}
                disabled={disabled}
                aria-label="Value"
                inputMode={typeof r.value === "number" ? "numeric" : "text"}
                onChange={(e) =>
                  update(i, {
                    ...r,
                    value:
                      typeof r.value === "number" ? Number(e.target.value || 0) : e.target.value,
                  } as Rule)
                }
              />
            )}
          </div>
        </div>
      ))}
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || value.length >= 10}
        onClick={() => onChange([...value, { fact: "points_balance", op: "gte", value: 100 }])}
      >
        <Plus /> Add rule
      </Button>
    </div>
  );
}
