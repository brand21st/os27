"use client";

import Link from "next/link";
import { Controller, useFieldArray, useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Crown, Plus, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  LoyaltyInput,
  type EarningEvent,
  type LoyaltyInputParsed,
  type LoyaltyProgram,
} from "@/lib/dashboard/contracts";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import { programToInput, useLoyaltyProgram, useSaveLoyalty } from "@/lib/dashboard/loyalty-queries";
import { FieldError } from "../network/shared";
import { DemoBadge, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";

const TIER_STYLE = [
  "from-amber-700/15 text-amber-800 dark:text-amber-300",
  "from-slate-400/20 text-slate-700 dark:text-slate-300",
  "from-yellow-400/25 text-yellow-800 dark:text-yellow-300",
];

const EVENTS: Record<EarningEvent, { label: string; help: string; unit: string }> = {
  verified_visit: {
    label: "Verified visit",
    help: "Staff confirm, rotating code or receipt at a location. A plain QR scan doesn’t count.",
    unit: "points per visit",
  },
  verified_purchase: {
    label: "Verified purchase",
    help: "Confirmed by staff or a receipt. Rounded down to whole ₹100.",
    unit: "points per ₹100",
  },
  campaign_joined: {
    label: "Joins a campaign",
    help: "Once per customer per campaign.",
    unit: "points",
  },
  checkpoint_verified: {
    label: "Treasure hunt checkpoint",
    help: "Points are set on each checkpoint.",
    unit: "points",
  },
};

/** Earning rules the API pays out when it doesn't list them (older responses, no programme yet). */
const LIVE_EVENTS: EarningEvent[] = ["verified_visit", "campaign_joined"];

const UNAVAILABLE: Partial<Record<EarningEvent, string>> = {
  verified_purchase: "Not available yet: purchases aren’t recorded.",
};

const DEFAULTS: LoyaltyProgram = {
  name: "Loyalty programme",
  qualifyBy: "lifetime",
  expiry: { enabled: false, months: 12 },
  tiers: [
    { id: "bronze", name: "Bronze", threshold: 0, multiplier: 1, benefits: [], members: null },
    { id: "silver", name: "Silver", threshold: 500, multiplier: 1.1, benefits: [], members: null },
    { id: "gold", name: "Gold", threshold: 1500, multiplier: 1.25, benefits: [], members: null },
  ],
  rules: [
    { event: "verified_visit", enabled: true, points: 50, dailyCap: 200 },
    { event: "verified_purchase", enabled: true, points: 5, dailyCap: null },
    { event: "campaign_joined", enabled: false, points: 25, dailyCap: null },
  ],
  stats: { members: null, pointsIssued30d: null, pointsSpent30d: null, outstanding: null },
  updatedAt: "",
};

function Stat({ label, value, sub }: { label: string; value: number | null; sub: string }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular">
        {value === null ? (
          <span className="text-muted-foreground" title="Available with analytics (M6)">
            —
          </span>
        ) : (
          formatNumber(value)
        )}
      </p>
      <p className="text-xs text-muted-foreground">{sub}</p>
    </div>
  );
}

function Benefits({
  control,
  index,
  register,
}: {
  control: Control<LoyaltyInput>;
  index: number;
  register: ReturnType<typeof useForm<LoyaltyInput, unknown, LoyaltyInputParsed>>["register"];
}) {
  const list = useFieldArray({ control, name: `tiers.${index}.benefits` });
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">Benefits</Label>
      <ul className="space-y-1.5">
        {list.fields.map((f, i) => (
          <li key={f.id} className="flex items-center gap-1">
            <Input
              {...register(`tiers.${index}.benefits.${i}.text`)}
              aria-label={`Benefit ${i + 1}`}
              className="h-8 text-sm"
            />
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Remove benefit ${i + 1}`}
              onClick={() => list.remove(i)}
            >
              <X />
            </Button>
          </li>
        ))}
      </ul>
      {list.fields.length < 8 && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="-ml-2"
          onClick={() => list.append({ text: "" })}
        >
          <Plus /> Add benefit
        </Button>
      )}
    </div>
  );
}

function ProgramForm({ program, isNew }: { program: LoyaltyProgram; isNew: boolean }) {
  const save = useSaveLoyalty();
  const can = useCanWrite("loyalty");
  const { demo } = useWorkspace();
  // Live mode only offers the rules the server can pay out; the rest stay visible but off.
  const available = (e: EarningEvent) =>
    demo || (program.availableEvents ?? LIVE_EVENTS).includes(e);
  const initial = programToInput(program);
  initial.rules = initial.rules.map((r) => (available(r.event) ? r : { ...r, enabled: false }));
  const form = useForm<LoyaltyInput, unknown, LoyaltyInputParsed>({
    resolver: zodResolver(LoyaltyInput),
    defaultValues: initial,
    mode: "onTouched",
  });
  const { control, register, handleSubmit, formState, reset } = form;
  const errors = formState.errors;
  const rules = useWatch({ control, name: "rules" });
  const expiryOn = useWatch({ control, name: "expiryEnabled" });
  const totalMembers = program.tiers.reduce((a, t) => a + (t.members ?? 0), 0);

  const submit = handleSubmit(
    (v) => save.mutate(v, { onSuccess: (p) => reset(programToInput(p)) }),
    () => toast.error("Some fields need attention"),
  );

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <section aria-labelledby="tiers-title" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="tiers-title" className="text-sm font-medium">
              Tiers
            </h2>
            <p className="text-xs text-muted-foreground">
              Customers move up when their earned points pass a threshold. Spending points never
              moves anyone down.
            </p>
          </div>
          <div className="w-full max-w-xs space-y-1.5 sm:w-64">
            <Label htmlFor="l-name" className="text-xs">
              Programme name
            </Label>
            <Input id="l-name" {...register("name")} aria-invalid={!!errors.name} />
            <FieldError message={errors.name?.message} />
          </div>
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          {program.tiers.map((t, i) => {
            const share = totalMembers && t.members !== null ? t.members / totalMembers : null;
            const err = errors.tiers?.[i];
            return (
              <div key={t.id} className="overflow-hidden rounded-lg border bg-card">
                <div className={cn("bg-gradient-to-br to-transparent px-4 py-3", TIER_STYLE[i])}>
                  <p className="flex items-center gap-1.5 text-xs font-medium tracking-wide uppercase">
                    <Crown className="size-3.5" /> Tier {i + 1}
                  </p>
                  <p className="mt-1 text-sm text-foreground">
                    <span className="text-lg font-semibold tabular">
                      {t.members === null ? "—" : formatNumber(t.members)}
                    </span>{" "}
                    members
                    {share !== null && (
                      <span className="text-muted-foreground"> · {Math.round(share * 100)}%</span>
                    )}
                  </p>
                </div>
                <div className="space-y-3 p-4">
                  <div className="space-y-1.5">
                    <Label htmlFor={`t-${i}-name`} className="text-xs">
                      Name
                    </Label>
                    <Input
                      id={`t-${i}-name`}
                      {...register(`tiers.${i}.name`)}
                      aria-invalid={!!err?.name}
                    />
                    <FieldError message={err?.name?.message} />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1.5">
                      <Label htmlFor={`t-${i}-th`} className="text-xs">
                        Points to reach
                      </Label>
                      <Input
                        id={`t-${i}-th`}
                        type="number"
                        min={0}
                        readOnly={i === 0}
                        {...register(`tiers.${i}.threshold`)}
                        aria-invalid={!!err?.threshold}
                      />
                      <FieldError message={err?.threshold?.message} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`t-${i}-mx`} className="text-xs">
                        Points multiplier
                      </Label>
                      <Input
                        id={`t-${i}-mx`}
                        type="number"
                        step="0.05"
                        min={1}
                        {...register(`tiers.${i}.multiplier`)}
                        aria-invalid={!!err?.multiplier}
                      />
                      <FieldError message={err?.multiplier?.message} />
                    </div>
                  </div>
                  <Benefits control={control} index={i} register={register} />
                </div>
              </div>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">
          Benefits you can hand out, like a parade pass, are set up as{" "}
          <Link href="/dashboard/rewards/new" className="text-primary hover:underline">
            loyalty benefit rewards
          </Link>{" "}
          with a tier condition.
        </p>
        {!isNew && (
          <p className="text-xs text-muted-foreground">
            Member counts use the saved thresholds. After you save, the server moves customers
            between tiers from their ledger.
          </p>
        )}
      </section>

      <section aria-labelledby="rules-title" className="rounded-lg border bg-card">
        <header className="border-b px-4 py-3">
          <h2 id="rules-title" className="text-sm font-medium">
            Earning rules
          </h2>
          <p className="text-xs text-muted-foreground">
            Points are added by the server when the activity is verified, then multiplied by the
            customer’s tier.
          </p>
        </header>
        <ul className="divide-y">
          {program.rules.map((r, i) => {
            const meta = EVENTS[r.event];
            const offered = available(r.event);
            const on = offered && rules?.[i]?.enabled;
            const capped = rules?.[i]?.capped;
            const err = errors.rules?.[i];
            return (
              <li key={r.event} className="grid gap-3 px-4 py-3 md:grid-cols-[minmax(0,1fr)_auto]">
                <div className="flex items-start gap-3">
                  <Controller
                    control={control}
                    name={`rules.${i}.enabled`}
                    render={({ field }) => (
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        disabled={!offered}
                        aria-label={`Award points for ${meta.label.toLowerCase()}`}
                        className="mt-0.5"
                      />
                    )}
                  />
                  <div>
                    <p className="text-sm font-medium">{meta.label}</p>
                    <p className="text-xs text-muted-foreground">
                      {offered ? meta.help : (UNAVAILABLE[r.event] ?? "Not available yet.")}
                    </p>
                  </div>
                </div>
                <div className={cn("flex flex-wrap items-start gap-3", !on && "opacity-50")}>
                  <div>
                    <div className="flex items-center gap-2 text-sm">
                      <Input
                        type="number"
                        min={1}
                        className="h-8 w-20"
                        disabled={!on}
                        aria-label={`${meta.label}: ${meta.unit}`}
                        {...register(`rules.${i}.points`)}
                        aria-invalid={!!err?.points}
                      />
                      <span className="text-muted-foreground">{meta.unit}</span>
                    </div>
                    <FieldError message={err?.points?.message} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 text-sm">
                      <Controller
                        control={control}
                        name={`rules.${i}.capped`}
                        render={({ field }) => (
                          <Switch
                            size="sm"
                            checked={field.value}
                            onCheckedChange={field.onChange}
                            disabled={!on}
                            aria-label={`Daily cap for ${meta.label.toLowerCase()}`}
                          />
                        )}
                      />
                      <span className="text-muted-foreground">Cap</span>
                      <Input
                        type="number"
                        min={1}
                        className="h-8 w-20"
                        disabled={!on || !capped}
                        aria-label={`${meta.label}: daily cap`}
                        {...register(`rules.${i}.dailyCap`)}
                        aria-invalid={!!err?.dailyCap}
                      />
                      <span className="text-muted-foreground">a day</span>
                    </div>
                    <FieldError message={err?.dailyCap?.message} />
                  </div>
                </div>
              </li>
            );
          })}
          <li className="flex items-start gap-3 px-4 py-3 text-sm">
            <Crown className="mt-0.5 size-4 text-muted-foreground" />
            <p className="text-muted-foreground">
              Treasure hunt checkpoints award the points set on each checkpoint, in{" "}
              <Link href="/dashboard/treasure-hunts" className="text-primary hover:underline">
                Treasure Hunts
              </Link>
              . Campaign rules can award points too.
            </p>
          </li>
        </ul>
      </section>

      <section aria-labelledby="policy-title" className="rounded-lg border bg-card">
        <header className="border-b px-4 py-3">
          <h2 id="policy-title" className="text-sm font-medium">
            Policy
          </h2>
        </header>
        <div className="grid gap-5 p-4 md:grid-cols-2">
          <div className="space-y-2">
            <p className="text-sm font-medium">Tiers are based on</p>
            <Controller
              control={control}
              name="qualifyBy"
              render={({ field }) => (
                <RadioGroup
                  value={field.value}
                  onValueChange={(v) => field.onChange(v)}
                  aria-label="Tiers are based on"
                  className="gap-2"
                >
                  {[
                    {
                      value: "lifetime",
                      label: "Points earned ever",
                      help: "Once reached, a tier is kept.",
                    },
                    {
                      value: "rolling_12m",
                      label: "Points earned in the last 12 months",
                      help: "Customers drop a tier if they stop earning.",
                    },
                  ].map((o) => (
                    <label
                      key={o.value}
                      className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5"
                    >
                      <RadioGroupItem value={o.value} className="mt-0.5" aria-label={o.label} />
                      <span>
                        <span className="block font-medium">{o.label}</span>
                        <span className="block text-xs text-muted-foreground">{o.help}</span>
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              )}
            />
          </div>
          <div className="space-y-3">
            <Controller
              control={control}
              name="expiryEnabled"
              render={({ field }) => (
                <label className="flex items-start justify-between gap-3 text-sm">
                  <span>
                    <span className="block font-medium">Points expire</span>
                    <span className="block text-xs text-muted-foreground">
                      Unspent points expire after a period with no earning or spending. A daily job
                      checks; each expiry is a ledger entry. Tiers are not affected.
                    </span>
                  </span>
                  <Switch checked={field.value} onCheckedChange={field.onChange} />
                </label>
              )}
            />
            <div className={cn("flex items-center gap-2 text-sm", !expiryOn && "opacity-50")}>
              <span className="text-muted-foreground">After</span>
              <Input
                type="number"
                min={3}
                className="h-8 w-20"
                disabled={!expiryOn}
                aria-label="Months without activity before points expire"
                {...register("expiryMonths")}
                aria-invalid={!!errors.expiryMonths}
              />
              <span className="text-muted-foreground">months without activity</span>
            </div>
            <FieldError message={errors.expiryMonths?.message} />
          </div>
        </div>
      </section>

      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
        Changes apply to points earned from now on. Points already in the ledger are never
        rewritten.
      </p>

      {(formState.isDirty || isNew) && (
        <div className="sticky bottom-0 z-30 -mx-4 border-t bg-background/95 backdrop-blur sm:-mx-6 lg:-mx-8">
          <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-2.5 sm:px-6 lg:px-8">
            <p className="mr-auto text-xs text-muted-foreground">
              {can.allowed ? (isNew ? "Not set up yet" : "Unsaved changes") : can.reason}
            </p>
            {!isNew && (
              <Button type="button" variant="ghost" onClick={() => reset()}>
                Discard
              </Button>
            )}
            <Button type="submit" disabled={!can.allowed || save.isPending}>
              {isNew ? "Set up programme" : "Save changes"}
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}

export function LoyaltyPage() {
  const { demo } = useWorkspace();
  const { data, error, isPending, refetch } = useLoyaltyProgram();
  const program = data ?? DEFAULTS;

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            Loyalty {data ? `· ${data.name}` : ""} {demo && <DemoBadge />}
          </span>
        }
        description={
          data?.updatedAt
            ? `Tiers, benefits and how customers earn points. Last changed ${formatDate(data.updatedAt)}.`
            : "Tiers, benefits and how customers earn points."
        }
        actions={
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href="/dashboard/rewards?view=ledger" />}
          >
            Points ledger
          </Button>
        }
      />
      {isPending ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
          <Skeleton className="h-72" />
        </div>
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/loyalty/program"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Members" value={program.stats.members} sub="Customers with a wallet" />
            <Stat
              label="Points issued · 30d"
              value={program.stats.pointsIssued30d}
              sub="Earned from verified activity"
            />
            <Stat
              label="Points spent · 30d"
              value={program.stats.pointsSpent30d}
              sub="On rewards, after refunds"
            />
            <Stat
              label="Outstanding points"
              value={program.stats.outstanding}
              sub="In wallets, still spendable"
            />
          </div>
          {!data && (
            <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
              No loyalty programme yet. These are suggested settings. Change anything, then set it
              up.
            </p>
          )}
          <ProgramForm key={program.updatedAt} program={program} isNew={!data} />
        </>
      )}
    </div>
  );
}
