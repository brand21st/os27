"use client";

import {
  describeSegment,
  SEGMENT_MAX_RULES,
  SegmentDefinition,
  type SegmentRule,
  segmentConsentPurposes,
} from "@engage/flows";
import {
  ArrowLeft,
  Archive,
  ListPlus,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/dashboard/api";
import { formatNumber } from "@/lib/dashboard/format";
import {
  type Segment,
  useSaveSegment,
  useSegmentAccess,
  useSegmentPreview,
  useSegments,
} from "@/lib/dashboard/segment-queries";
import { cn } from "@/lib/utils";
import { DemoBadge, EmptyState, PageHeader, PermissionDenied, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";

const selectClass =
  "h-8 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive";

type Field = SegmentRule["field"];

const FIELDS: { value: Field; label: string }[] = [
  { value: "verified_visits", label: "Verified visits" },
  { value: "points_balance", label: "Points balance" },
  { value: "campaigns_joined", label: "Campaigns joined" },
  { value: "last_active_days", label: "Last active" },
  { value: "consent", label: "Marketing consent" },
  { value: "has_tag", label: "Tag" },
];

const OPS: Record<Field, { value: string; label: string }[]> = {
  verified_visits: [
    { value: "gte", label: "at least" },
    { value: "lte", label: "at most" },
  ],
  points_balance: [
    { value: "gte", label: "at least" },
    { value: "lte", label: "at most" },
  ],
  campaigns_joined: [
    { value: "gte", label: "at least" },
    { value: "lte", label: "at most" },
  ],
  last_active_days: [
    { value: "within", label: "within the last" },
    { value: "not_within", label: "not in the last" },
  ],
  consent: [
    { value: "is", label: "allows" },
    { value: "is_not", label: "doesn’t allow" },
  ],
  has_tag: [
    { value: "is", label: "has" },
    { value: "is_not", label: "doesn’t have" },
  ],
};

const CONSENT_LABEL: Record<(typeof segmentConsentPurposes)[number], string> = {
  marketing_email: "Email marketing",
  marketing_sms: "SMS marketing",
  marketing_whatsapp: "WhatsApp marketing",
  analytics: "Analytics",
};

function defaultRule(field: Field): SegmentRule {
  switch (field) {
    case "verified_visits":
    case "campaigns_joined":
      return { field, op: "gte", value: 1 };
    case "points_balance":
      return { field, op: "gte", value: 100 };
    case "last_active_days":
      return { field, op: "within", value: 30 };
    case "consent":
      return { field, op: "is", value: "marketing_email" };
    case "has_tag":
      return { field, op: "is", value: "" };
  }
}

/* ---------- page ---------- */

export function SegmentsPage() {
  const { demo } = useWorkspace();
  const { canRead, canManage } = useSegmentAccess();
  const [status, setStatus] = useState<"active" | "archived">("active");
  const segments = useSegments(status);
  const [editing, setEditing] = useState<Segment | "new" | null>(null);

  if (!canRead) return <PermissionDenied />;

  return (
    <div className="space-y-5">
      <Link
        href="/dashboard/customers"
        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Customers
      </Link>
      <PageHeader
        title={<span className="flex items-center gap-2">Segments {demo && <DemoBadge />}</span>}
        description="Saved groups of customers, defined by rules or filled by journey steps. Use them in journey flows to treat groups differently. Only counts are shown here, never who is in a segment."
        actions={
          canManage ? (
            <Button size="sm" onClick={() => setEditing("new")}>
              <Plus /> New segment
            </Button>
          ) : null
        }
      />

      <div className="flex gap-1" role="tablist" aria-label="Segment status">
        {(["active", "archived"] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={status === s}
            onClick={() => setStatus(s)}
            className={cn(
              "rounded-lg px-3 py-1.5 text-sm",
              status === s ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted/60",
            )}
          >
            {s === "active" ? "Active" : "Archived"}
          </button>
        ))}
      </div>

      {segments.isPending ? (
        <div className="grid gap-3 md:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : segments.isError ? (
        <QueryErrorState error={segments.error} onRetry={() => void segments.refetch()} />
      ) : segments.data.length === 0 ? (
        <EmptyState
          title={status === "active" ? "No segments yet" : "No archived segments"}
          actions={
            status === "active" && canManage ? (
              <Button size="sm" onClick={() => setEditing("new")}>
                <Plus /> New segment
              </Button>
            ) : null
          }
        >
          {status === "active"
            ? "Group customers by visits, points, consent, tags or recent activity, then branch on the group in a journey flow."
            : "Archived segments match nobody. Restore one to use it again."}
        </EmptyState>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {segments.data.map((s) => (
            <SegmentCard
              key={s.id}
              segment={s}
              canManage={canManage}
              onEdit={() => setEditing(s)}
            />
          ))}
        </ul>
      )}

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "New segment" : "Edit segment"}</DialogTitle>
            <DialogDescription>
              {editing !== "new" && editing?.kind === "managed"
                ? "Journey steps add customers to this segment and remove them."
                : "Rule segments match customers on their activity across all of this organization’s campaigns, at the moment a journey checks."}
            </DialogDescription>
          </DialogHeader>
          {editing !== null && (
            <SegmentForm
              key={editing === "new" ? "new" : editing.id}
              segment={editing === "new" ? null : editing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SegmentCard({
  segment: s,
  canManage,
  onEdit,
}: {
  segment: Segment;
  canManage: boolean;
  onEdit: () => void;
}) {
  const save = useSaveSegment();
  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-start gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet-soft text-violet">
          {s.kind === "managed" ? <ListPlus className="size-4" /> : <Users className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 font-medium">
            <span className="truncate">{s.name}</span>
            {s.kind === "managed" ? (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">
                Filled by journeys
              </span>
            ) : null}
          </p>
          <p className="text-xs text-muted-foreground">{s.summary}</p>
          {s.description ? <p className="mt-1 text-xs">{s.description}</p> : null}
        </div>
        {s.size !== null ? (
          <div className="shrink-0 text-right">
            <p className="text-lg font-semibold tabular-nums">{formatNumber(s.size)}</p>
            <p className="text-[11px] text-muted-foreground">customers now</p>
          </div>
        ) : null}
      </div>
      {canManage ? (
        <div className="flex gap-2">
          {s.status === "active" ? (
            <>
              <Button size="sm" variant="outline" onClick={onEdit}>
                <Pencil /> Edit
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={save.isPending}
                onClick={() => save.mutate({ id: s.id, status: "archived" })}
              >
                <Archive /> Archive
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={save.isPending}
              onClick={() => save.mutate({ id: s.id, status: "active" })}
            >
              <RotateCcw /> Restore
            </Button>
          )}
        </div>
      ) : null}
      {save.isError ? (
        <p className="text-xs text-destructive" role="alert">
          {errorText(save.error)}
        </p>
      ) : null}
    </li>
  );
}

/* ---------- editor ---------- */

function SegmentForm({ segment, onDone }: { segment: Segment | null; onDone: () => void }) {
  const save = useSaveSegment();
  const [name, setName] = useState(segment?.name ?? "");
  const [description, setDescription] = useState(segment?.description ?? "");
  const [kind, setKind] = useState<"rules" | "managed">(segment?.kind ?? "rules");
  const managed = kind === "managed";
  const [match, setMatch] = useState<"all" | "any">(segment?.definition?.match ?? "all");
  const [rules, setRules] = useState<SegmentRule[]>(
    segment?.definition?.rules ?? [defaultRule("verified_visits")],
  );
  const definition = { match, rules };
  const parsed = SegmentDefinition.safeParse(definition);
  const deferred = useDeferredValue(managed ? null : definition);
  const preview = useSegmentPreview(deferred);
  const nameOk = name.trim().length >= 2 && name.trim().length <= 60;
  const ready = nameOk && (managed || parsed.success);

  const setRule = (i: number, rule: SegmentRule) =>
    setRules((rs) => rs.map((r, j) => (j === i ? rule : r)));

  const submit = () => {
    if (!ready) return;
    save.mutate(
      {
        ...(segment && { id: segment.id }),
        name: name.trim(),
        description: description.trim() || null,
        // The kind is fixed once created; managed segments never send rules.
        ...(!segment && { kind }),
        ...(!managed && parsed.success && { definition: parsed.data }),
      },
      { onSuccess: onDone },
    );
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {!segment ? (
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">Who is in it</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(
              [
                ["rules", "Customers matching rules", "Checked when a journey looks."],
                ["managed", "Customers journeys add", "“Add to segment” steps fill it."],
              ] as const
            ).map(([value, title, hint]) => (
              <label
                key={value}
                className={cn(
                  "flex cursor-pointer gap-2 rounded-lg border p-2.5 text-sm",
                  kind === value && "border-primary bg-primary/5",
                )}
              >
                <input
                  type="radio"
                  name="segment-kind"
                  value={value}
                  checked={kind === value}
                  onChange={() => setKind(value)}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-medium">{title}</span>
                  <span className="block text-xs text-muted-foreground">{hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      <div className={cn("grid gap-3", !managed && "sm:grid-cols-2")}>
        <div className="space-y-1.5">
          <Label htmlFor="segment-name">Name</Label>
          <Input
            id="segment-name"
            value={name}
            maxLength={60}
            placeholder="Regulars"
            aria-invalid={(name.length > 0 && !nameOk) || undefined}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        {managed ? null : (
          <div className="space-y-1.5">
            <Label htmlFor="segment-match">Customers who match</Label>
            <select
              id="segment-match"
              className={cn(selectClass, "w-full")}
              value={match}
              onChange={(e) => setMatch(e.target.value as "all" | "any")}
            >
              <option value="all">All of the rules</option>
              <option value="any">Any of the rules</option>
            </select>
          </div>
        )}
      </div>

      {managed ? (
        <p className="rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
          This segment has no rules. Use “Add to segment” or “Move between segments” steps in a
          journey flow to add customers and remove them.
        </p>
      ) : (
        <>
          <div className="space-y-2">
            <Label>Rules</Label>
            <ul className="space-y-2">
              {rules.map((r, i) => (
                <RuleRow
                  key={i}
                  rule={r}
                  canRemove={rules.length > 1}
                  onChange={(next) => setRule(i, next)}
                  onRemove={() => setRules((rs) => rs.filter((_, j) => j !== i))}
                />
              ))}
            </ul>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={rules.length >= SEGMENT_MAX_RULES}
              onClick={() => setRules((rs) => [...rs, defaultRule("points_balance")])}
            >
              <Plus /> Add rule
            </Button>
          </div>

          <div className="rounded-lg bg-muted/60 p-3 text-sm" aria-live="polite">
            {parsed.success ? (
              <>
                <p className="text-xs text-muted-foreground">{describeSegment(parsed.data)}.</p>
                <p className="mt-1 flex items-center gap-2">
                  {preview.isFetching && !preview.data ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : null}
                  {preview.data ? (
                    <>
                      <span className="font-semibold tabular-nums">
                        {formatNumber(preview.data.matching)}
                      </span>{" "}
                      of {formatNumber(preview.data.total)} customers match right now
                    </>
                  ) : preview.isError ? (
                    <span className="text-destructive">The count couldn’t be loaded.</span>
                  ) : null}
                </p>
              </>
            ) : (
              <p className="text-xs text-amber-700">
                {parsed.error.issues[0]?.message ??
                  "Finish the rules to see how many customers match."}
              </p>
            )}
          </div>
        </>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="segment-description">Description (optional)</Label>
        <Textarea
          id="segment-description"
          rows={2}
          maxLength={300}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      {save.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {errorText(save.error)}
        </p>
      ) : null}

      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={!ready || save.isPending}>
          {save.isPending ? <Loader2 className="animate-spin" /> : null}
          {segment ? "Save segment" : "Create segment"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function RuleRow({
  rule,
  canRemove,
  onChange,
  onRemove,
}: {
  rule: SegmentRule;
  canRemove: boolean;
  onChange: (r: SegmentRule) => void;
  onRemove: () => void;
}) {
  const fieldLabel = FIELDS.find((f) => f.value === rule.field)?.label ?? rule.field;
  let value: React.ReactNode;
  if (rule.field === "consent") {
    value = (
      <select
        className={cn(selectClass, "min-w-0 flex-1")}
        aria-label={`${fieldLabel} value`}
        value={rule.value}
        onChange={(e) =>
          onChange({ ...rule, value: e.target.value as (typeof segmentConsentPurposes)[number] })
        }
      >
        {segmentConsentPurposes.map((p) => (
          <option key={p} value={p}>
            {CONSENT_LABEL[p]}
          </option>
        ))}
      </select>
    );
  } else if (rule.field === "has_tag") {
    value = (
      <Input
        className="h-8 min-w-0 flex-1"
        aria-label={`${fieldLabel} value`}
        placeholder="festival-finisher"
        value={rule.value}
        maxLength={40}
        onChange={(e) => onChange({ ...rule, value: e.target.value.toLowerCase() })}
      />
    );
  } else {
    value = (
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <Input
          className="h-8 w-24"
          type="number"
          min={rule.field === "last_active_days" ? 1 : 0}
          aria-label={`${fieldLabel} value`}
          value={Number.isFinite(rule.value) ? rule.value : ""}
          onChange={(e) =>
            onChange({ ...rule, value: e.target.value === "" ? NaN : Number(e.target.value) })
          }
        />
        {rule.field === "last_active_days" ? (
          <span className="text-xs text-muted-foreground">days</span>
        ) : null}
      </span>
    );
  }
  return (
    <li className="flex flex-wrap items-center gap-1.5 rounded-lg border p-2 sm:flex-nowrap">
      <select
        className={cn(selectClass, "w-40")}
        aria-label="Rule field"
        value={rule.field}
        onChange={(e) => onChange(defaultRule(e.target.value as Field))}
      >
        {FIELDS.map((f) => (
          <option key={f.value} value={f.value}>
            {f.label}
          </option>
        ))}
      </select>
      <select
        className={cn(selectClass, "w-36")}
        aria-label={`${fieldLabel} condition`}
        value={rule.op}
        onChange={(e) => onChange({ ...rule, op: e.target.value } as SegmentRule)}
      >
        {OPS[rule.field].map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {value}
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        disabled={!canRemove}
        aria-label={`Remove ${fieldLabel} rule`}
        onClick={onRemove}
      >
        <Trash2 />
      </Button>
    </li>
  );
}

function errorText(error: unknown) {
  if (error instanceof ApiError && error.code === "SEGMENT_NAME_TAKEN") {
    return "There’s already a segment with that name.";
  }
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}
