"use client";

import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Filter,
  GitBranch,
  MessageCircle,
  Plus,
  Square,
  Trash2,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ACTION_LABEL,
  actionAvailable,
  FIELD_LABEL,
  NUMERIC_FIELDS,
  defaultStep,
  editList,
  removeStep,
  replaceStep,
  stepLabel,
  type AutomationOptions,
} from "@/lib/dashboard/automation-format";
import {
  ACTION_KINDS,
  CONDITION_FIELDS,
  type ConditionRule,
  type WorkflowAction,
  type WorkflowStep,
} from "@/lib/dashboard/contracts";
import { cn } from "@/lib/utils";
import { ANY, Pick } from "./shared";

type SetSteps = (fn: (s: WorkflowStep[]) => WorkflowStep[]) => void;

const ICON: Record<WorkflowStep["type"], typeof Zap> = {
  condition: Filter,
  wait: Clock,
  action: Zap,
  branch: GitBranch,
  end: Square,
};

const int = (s: string) => (s === "" ? NaN : Math.floor(Number(s)));

function RuleEditor({
  rule,
  onChange,
  o,
  id,
}: {
  rule: ConditionRule;
  onChange: (r: ConditionRule) => void;
  o: AutomationOptions;
  id: string;
}) {
  const numeric = NUMERIC_FIELDS.includes(rule.field);
  return (
    <div className="grid gap-2 sm:grid-cols-[1fr_8rem_1fr]">
      <Pick
        aria-label="Field"
        value={rule.field}
        onChange={(field) =>
          onChange({
            field,
            op: NUMERIC_FIELDS.includes(field) ? "gte" : "is",
            value: field === "whatsapp_consent" ? "yes" : "",
          })
        }
        items={CONDITION_FIELDS.map((f) => ({ value: f, label: FIELD_LABEL[f] }))}
      />
      <Pick
        aria-label="Comparison"
        value={rule.op}
        onChange={(op) => onChange({ ...rule, op })}
        items={
          numeric
            ? [
                { value: "gte", label: "at least" },
                { value: "lte", label: "at most" },
              ]
            : [
                { value: "is", label: "is" },
                { value: "is_not", label: "is not" },
              ]
        }
      />
      {numeric ? (
        <Input
          aria-label="Value"
          id={id}
          type="number"
          min={0}
          inputMode="numeric"
          value={rule.value}
          onChange={(e) => onChange({ ...rule, value: e.target.value.replace(/[^\d]/g, "") })}
        />
      ) : rule.field === "loyalty_tier" ? (
        <Pick
          aria-label="Tier"
          value={rule.value || ANY}
          onChange={(v) => onChange({ ...rule, value: v === ANY ? "" : v })}
          items={[
            { value: ANY, label: "Choose a tier" },
            ...o.tiers.map((t) => ({ value: t, label: t })),
          ]}
        />
      ) : rule.field === "whatsapp_consent" ? (
        <Pick
          aria-label="Consent"
          value={rule.value || "yes"}
          onChange={(value) => onChange({ ...rule, value })}
          items={[
            { value: "yes", label: "given" },
            { value: "no", label: "not given" },
          ]}
        />
      ) : (
        <Input
          aria-label="Tag"
          id={id}
          maxLength={40}
          placeholder="tag name"
          value={rule.value}
          onChange={(e) => onChange({ ...rule, value: e.target.value.trim() })}
        />
      )}
    </div>
  );
}

function ActionEditor({
  action: a,
  onChange,
  o,
  id,
}: {
  action: WorkflowAction;
  onChange: (a: WorkflowAction) => void;
  o: AutomationOptions;
  id: string;
}) {
  switch (a.kind) {
    case "award_points":
      return (
        <div className="grid gap-2 sm:grid-cols-[8rem_1fr]">
          <div className="space-y-1">
            <Label htmlFor={`${id}-pts`}>Points</Label>
            <Input
              id={`${id}-pts`}
              type="number"
              min={1}
              max={10000}
              inputMode="numeric"
              value={Number.isFinite(a.points) ? a.points : ""}
              onChange={(e) => onChange({ ...a, points: Math.min(10000, int(e.target.value)) })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-why`}>Reason shown in their history</Label>
            <Input
              id={`${id}-why`}
              maxLength={60}
              value={a.reason}
              onChange={(e) => onChange({ ...a, reason: e.target.value })}
            />
          </div>
        </div>
      );
    case "assign_tag":
    case "add_to_segment": {
      const key = a.kind === "assign_tag" ? "tag" : "segment";
      return (
        <div className="space-y-1">
          <Label htmlFor={`${id}-name`}>{a.kind === "assign_tag" ? "Tag" : "Segment"}</Label>
          <Input
            id={`${id}-name`}
            maxLength={40}
            value={a.kind === "assign_tag" ? a.tag : a.segment}
            onChange={(e) => onChange({ ...a, [key]: e.target.value } as WorkflowAction)}
          />
        </div>
      );
    }
    case "generate_coupon":
      return (
        <div className="space-y-1">
          <Label htmlFor={`${id}-cp`}>Coupon</Label>
          <Pick
            id={`${id}-cp`}
            value={a.couponId ?? ANY}
            onChange={(v) => onChange({ ...a, couponId: v === ANY ? null : v })}
            items={[
              { value: ANY, label: "Choose a coupon" },
              ...o.coupons.map((c) => ({
                value: c.id,
                label: c.status === "active" ? c.name : `${c.name} (${c.status})`,
              })),
            ]}
          />
          <p className="text-xs text-muted-foreground">
            Each customer gets their own single-use code from this coupon.
          </p>
        </div>
      );
    case "trigger_campaign":
      return (
        <div className="space-y-1">
          <Label htmlFor={`${id}-cmp`}>Campaign</Label>
          <Pick
            id={`${id}-cmp`}
            value={a.campaignId ?? ANY}
            onChange={(v) => onChange({ ...a, campaignId: v === ANY ? null : v })}
            items={[
              { value: ANY, label: "Choose a campaign" },
              ...o.campaigns
                .filter((c) => ["active", "scheduled"].includes(c.status))
                .map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
          <p className="text-xs text-muted-foreground">
            Only running or scheduled campaigns can take new entrants.
          </p>
        </div>
      );
    case "send_whatsapp": {
      const approved = o.templates.filter((t) => t.status === "approved");
      const others = o.templates.filter((t) => t.status !== "approved");
      const chosen = o.templates.find((t) => t.id === a.templateId);
      return (
        <div className="space-y-2">
          {!o.integrations.whatsapp && (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-200">
              WhatsApp messaging is coming soon. You can plan this step now, but the workflow can’t
              be switched on while it’s here.
            </p>
          )}
          <div className="space-y-1">
            <Label htmlFor={`${id}-tpl`}>Approved template</Label>
            <Pick
              id={`${id}-tpl`}
              value={a.templateId ?? ANY}
              onChange={(v) => onChange({ ...a, templateId: v === ANY ? null : v })}
              items={[
                {
                  value: ANY,
                  label: approved.length ? "Choose a template" : "No approved templates",
                },
                ...approved.map((t) => ({ value: t.id, label: t.name })),
              ]}
            />
          </div>
          {chosen && (
            <p className="rounded-md bg-muted px-2.5 py-1.5 text-xs whitespace-pre-line">
              {chosen.preview}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Sent only to customers who agreed to WhatsApp messages; everyone else skips this step.
            {others.length > 0 &&
              ` Not available until WhatsApp approves them: ${others
                .map((t) => `${t.name} (${t.status})`)
                .join(", ")}.`}
          </p>
        </div>
      );
    }
  }
}

function StepEditor({
  step,
  set,
  o,
}: {
  step: WorkflowStep;
  set: (s: WorkflowStep) => void;
  o: AutomationOptions;
}) {
  const id = `step-${step.id}`;
  switch (step.type) {
    case "condition":
    case "branch":
      return (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">
            {step.type === "condition"
              ? "Customers who don’t match stop here."
              : "Matching customers take the yes path, everyone else the no path."}
          </p>
          <RuleEditor rule={step.rule} onChange={(rule) => set({ ...step, rule })} o={o} id={id} />
        </div>
      );
    case "wait":
      return (
        <div className="grid grid-cols-[8rem_10rem] gap-2">
          <Input
            aria-label="How long"
            type="number"
            min={1}
            max={365}
            inputMode="numeric"
            value={Number.isFinite(step.amount) ? step.amount : ""}
            onChange={(e) => set({ ...step, amount: Math.min(365, int(e.target.value)) })}
          />
          <Pick
            aria-label="Unit"
            value={step.unit}
            onChange={(unit) => set({ ...step, unit })}
            items={[
              { value: "minutes", label: "minutes" },
              { value: "hours", label: "hours" },
              { value: "days", label: "days" },
            ]}
          />
        </div>
      );
    case "action":
      return (
        <ActionEditor
          action={step.action}
          onChange={(action) => set({ ...step, action })}
          o={o}
          id={id}
        />
      );
    case "end":
      return <p className="text-xs text-muted-foreground">Nothing after this runs on this path.</p>;
  }
}

function AddStep({
  onAdd,
  o,
  label = "Add step",
}: {
  onAdd: (s: WorkflowStep) => void;
  o: AutomationOptions;
  label?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button size="sm" variant="outline" className="border-dashed" />}
      >
        <Plus /> {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Logic</DropdownMenuLabel>
          <DropdownMenuItem onClick={() => onAdd(defaultStep("condition"))}>
            <Filter /> Condition
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onAdd(defaultStep("branch"))}>
            <GitBranch /> Branch (yes / no)
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onAdd(defaultStep("wait"))}>
            <Clock /> Wait
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onAdd(defaultStep("end"))}>
            <Square /> End
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Actions</DropdownMenuLabel>
          {ACTION_KINDS.map((k) => (
            <DropdownMenuItem key={k} onClick={() => onAdd(defaultStep("action", k))}>
              {k === "send_whatsapp" ? <MessageCircle /> : <Zap />} {ACTION_LABEL[k]}
              {!actionAvailable(k, o) && (
                <span className="ml-auto text-xs text-muted-foreground">Coming soon</span>
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function StepList({
  steps,
  listId,
  setSteps,
  o,
  readOnly,
  open,
  setOpen,
}: {
  steps: WorkflowStep[];
  listId: string;
  setSteps: SetSteps;
  o: AutomationOptions;
  readOnly: boolean;
  open: string | null;
  setOpen: (id: string | null) => void;
}) {
  const move = (i: number, d: -1 | 1) =>
    setSteps((all) =>
      editList(all, listId, (l) => {
        const c = [...l];
        [c[i], c[i + d]] = [c[i + d], c[i]];
        return c;
      }),
    );
  const ended = steps[steps.length - 1]?.type === "end";

  return (
    <ol className="space-y-2">
      {steps.map((s, i) => {
        const Icon = ICON[s.type];
        const editing = !readOnly && open === s.id;
        return (
          <li key={s.id} className="space-y-2">
            <div className={cn("rounded-lg border bg-card", editing && "ring-2 ring-ring/30")}>
              <div className="flex items-center gap-2 p-2 pl-3">
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => setOpen(editing ? null : s.id)}
                  className="min-w-0 flex-1 truncate text-left text-sm disabled:cursor-default"
                  aria-expanded={readOnly ? undefined : editing}
                >
                  {stepLabel(s, o)}
                  {s.type === "action" && !actionAvailable(s.action.kind, o) && (
                    <span className="ml-2 text-xs text-amber-700 dark:text-amber-300">
                      Coming soon
                    </span>
                  )}
                </button>
                {!readOnly && (
                  <div className="flex shrink-0 items-center">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Move up"
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Move down"
                      disabled={i === steps.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Remove step"
                      onClick={() => setSteps((all) => removeStep(all, s.id))}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                )}
              </div>
              {editing && (
                <div className="border-t p-3">
                  <StepEditor
                    step={s}
                    set={(next) => setSteps((all) => replaceStep(all, next))}
                    o={o}
                  />
                </div>
              )}
            </div>
            {s.type === "branch" && (
              <div className="grid gap-3 border-l-2 border-dashed pl-3 sm:ml-4 md:grid-cols-2">
                {(["yes", "no"] as const).map((path) => (
                  <div key={path} className="space-y-2">
                    <p className="text-xs font-medium text-muted-foreground uppercase">
                      {path === "yes" ? "Yes" : "No"}
                    </p>
                    <StepList
                      steps={s[path]}
                      listId={`${s.id}:${path}`}
                      setSteps={setSteps}
                      o={o}
                      readOnly={readOnly}
                      open={open}
                      setOpen={setOpen}
                    />
                  </div>
                ))}
              </div>
            )}
          </li>
        );
      })}
      {!readOnly && !ended && (
        <li>
          <AddStep
            o={o}
            onAdd={(step) => {
              setSteps((all) => editList(all, listId, (l) => [...l, step]));
              setOpen(step.type === "end" ? null : step.id);
            }}
          />
        </li>
      )}
      {readOnly && steps.length === 0 && (
        <li className="text-xs text-muted-foreground">No steps: the workflow ends here.</li>
      )}
    </ol>
  );
}

export function StepTree(props: {
  steps: WorkflowStep[];
  setSteps: SetSteps;
  o: AutomationOptions;
  readOnly: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  return <StepList {...props} listId="root" open={open} setOpen={setOpen} />;
}
