"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, Gift, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/dashboard/api";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  LOYALTY_TIERS,
  RewardInput,
  type EligibilityCondition,
  type EligibilityRule,
  type Reward,
  type RewardInputParsed,
  type RewardType,
} from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { useLocations } from "@/lib/dashboard/network-queries";
import {
  rewardToInput,
  useEligibilityRefs,
  useReward,
  useSaveReward,
} from "@/lib/dashboard/reward-queries";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { FieldError } from "../network/shared";
import {
  CONDITIONS,
  FilterSelect,
  REWARD_TYPE_ORDER,
  REWARD_TYPES,
  RewardStatusBadge,
  ruleText,
  valueText,
} from "./shared";

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-title`} className="rounded-lg border bg-card">
      <header className="border-b px-4 py-3">
        <h2 id={`${id}-title`} className="text-sm font-medium">
          {title}
        </h2>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </header>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  );
}

const CONDITION_ITEMS = (Object.keys(CONDITIONS) as EligibilityCondition[]).map((c) => ({
  value: c,
  label: CONDITIONS[c].label,
}));
/** Conditions the server's rule engine evaluates today; the others need purchases, hunts or tiers. */
const LIVE_CONDITIONS = new Set<EligibilityCondition>([
  "points_balance",
  "verified_visits",
  "unique_businesses",
  "campaign_joined",
]);
const TIER_ITEMS = LOYALTY_TIERS.map((t) => ({
  value: t,
  label: `${t[0].toUpperCase()}${t.slice(1)}`,
}));

const n = (v: unknown) => Number(v) || 0;

function Field({
  id,
  label,
  help,
  error,
  children,
}: {
  id?: string;
  label: string;
  help?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
      <FieldError message={error} />
    </div>
  );
}

function RewardForm({ reward }: { reward: Reward | null }) {
  const router = useRouter();
  const { demo } = useWorkspace();
  const save = useSaveReward();
  const can = useCanWrite("rewards");
  const refs = useEligibilityRefs();
  const locations = useLocations({ q: "", businessId: "all", status: "active" });

  const form = useForm<RewardInput, unknown, RewardInputParsed>({
    resolver: zodResolver(RewardInput),
    defaultValues: rewardToInput(reward),
    mode: "onTouched",
  });
  const { control, register, handleSubmit, setValue, formState } = form;
  const errors = formState.errors;
  const rules = useFieldArray({ control, name: "rules" });
  const v = useWatch({ control });
  const type = (v.type ?? "physical_gift") as RewardType;
  const fulfilment = type === "points" ? "automatic" : v.fulfilment;
  const held = reward
    ? reward.inventory.reserved + reward.inventory.claimed + reward.inventory.redeemed
    : 0;

  const refItems = (t: EligibilityCondition) =>
    t === "campaign_joined"
      ? (refs.data?.campaigns ?? []).map((c) => ({ value: c.id, label: c.name }))
      : t === "hunt_completed"
        ? (refs.data?.hunts ?? []).map((h) => ({ value: h.id, label: h.name }))
        : TIER_ITEMS;

  const refName = (t: EligibilityCondition, id: string) =>
    refItems(t).find((x) => x.value === id)?.label ?? null;

  const previewRules: EligibilityRule[] = (v.rules ?? []).flatMap((r) =>
    r?.type
      ? [
          {
            type: r.type,
            min: n(r.min),
            days: n(r.days) || null,
            refId: r.refId ?? null,
            refName: r.refId ? refName(r.type, r.refId) : null,
          },
        ]
      : [],
  );

  const submit = handleSubmit(
    (input) => {
      if (reward && !input.unlimited && input.total < held) {
        form.setError("total", {
          message: `At least ${formatNumber(held)}: that many are already reserved, claimed or redeemed.`,
        });
        return;
      }
      save.mutate(
        { id: reward?.id, input },
        { onSuccess: (r) => router.push(`/dashboard/rewards/${r.id}`) },
      );
    },
    () => toast.error("Some fields need attention"),
  );

  const back = reward ? `/dashboard/rewards/${reward.id}` : "/dashboard/rewards";

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <Link
        href={back}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> {reward ? reward.name : "Rewards"}
      </Link>
      <div className="space-y-1">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
          {reward ? "Edit reward" : "Create a reward"}
          {reward && <RewardStatusBadge status={reward.status} />}
          {demo && <DemoBadge />}
        </h1>
        <p className="text-sm text-muted-foreground">
          Choose what customers get, how much stock there is and who is allowed to claim it.
        </p>
      </div>
      {reward && reward.status !== "draft" && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
          This reward is {reward.status}. Changes apply to new claims. Existing claims keep the
          terms they were made under.
        </p>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-5">
          <Section id="basics" title="Basics">
            <Field id="r-name" label="Reward name" error={errors.name?.message}>
              <Input id="r-name" {...register("name")} aria-invalid={!!errors.name} />
            </Field>
            <Field
              id="r-desc"
              label="Description"
              help="Shown to customers on the reward."
              error={errors.description?.message}
            >
              <Textarea id="r-desc" rows={2} {...register("description")} />
            </Field>
            <Controller
              control={control}
              name="type"
              render={({ field }) => (
                <RadioGroup
                  value={field.value}
                  onValueChange={(t) => {
                    field.onChange(t);
                    if (t === "digital") setValue("fulfilment", "digital");
                    if (t === "physical_gift" || t === "loyalty_benefit")
                      setValue("fulfilment", "pickup");
                  }}
                  aria-label="Reward type"
                  className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
                >
                  {REWARD_TYPE_ORDER.map((t) => {
                    const { label, help, icon: Icon } = REWARD_TYPES[t];
                    return (
                      <label
                        key={t}
                        className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5"
                      >
                        <RadioGroupItem value={t} className="mt-0.5" aria-label={label} />
                        <span>
                          <span className="flex items-center gap-1.5 font-medium">
                            <Icon className="size-3.5 text-muted-foreground" /> {label}
                          </span>
                          <span className="block text-xs text-muted-foreground">{help}</span>
                        </span>
                      </label>
                    );
                  })}
                </RadioGroup>
              )}
            />
          </Section>

          {(type === "discount_coupon" || type === "points" || type === "sponsor") && (
            <Section id="value" title="What the customer gets">
              {type === "discount_coupon" && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Discount">
                    <Controller
                      control={control}
                      name="discountKind"
                      render={({ field }) => (
                        <FilterSelect
                          label="Discount kind"
                          value={field.value}
                          onChange={field.onChange}
                          items={[
                            { value: "percent", label: "Percent off" },
                            { value: "amount", label: "Amount off (₹)" },
                          ]}
                          className="h-9 w-full"
                        />
                      )}
                    />
                  </Field>
                  <Field id="r-dv" label="Value" error={errors.discountValue?.message}>
                    <Input
                      id="r-dv"
                      type="number"
                      min={0}
                      {...register("discountValue")}
                      aria-invalid={!!errors.discountValue}
                    />
                  </Field>
                  <Field id="r-min" label="Minimum spend (₹)" help="0 for no minimum.">
                    <Input id="r-min" type="number" min={0} {...register("minSpend")} />
                  </Field>
                </div>
              )}
              {type === "points" && (
                <Field
                  id="r-pa"
                  label="Points added"
                  help="Added to the wallet as a ledger entry when claimed."
                  error={errors.pointsAmount?.message}
                >
                  <Input
                    id="r-pa"
                    type="number"
                    min={1}
                    className="sm:w-40"
                    {...register("pointsAmount")}
                    aria-invalid={!!errors.pointsAmount}
                  />
                </Field>
              )}
              {type === "sponsor" && (
                <Field
                  id="r-sp"
                  label="Sponsor"
                  help="Sponsor accounts arrive with the Sponsors module. For now, type the name."
                  error={errors.sponsor?.message}
                >
                  <Input id="r-sp" {...register("sponsor")} aria-invalid={!!errors.sponsor} />
                </Field>
              )}
            </Section>
          )}

          <Section
            id="fulfilment"
            title="How it’s redeemed"
            description="Every claim gets a single-use token. It can only be redeemed once."
          >
            {type === "points" ? (
              <p className="text-sm text-muted-foreground">
                Points rewards are applied automatically when claimed.
              </p>
            ) : (
              <>
                <Controller
                  control={control}
                  name="fulfilment"
                  render={({ field }) => (
                    <RadioGroup
                      value={field.value}
                      onValueChange={(f) => field.onChange(f)}
                      aria-label="Fulfilment"
                      className="grid gap-2 sm:grid-cols-2"
                    >
                      {[
                        {
                          value: "pickup",
                          label: "In person",
                          help: "Staff scan the customer’s token at a location.",
                        },
                        {
                          value: "digital",
                          label: "In the app",
                          help: "Delivered as soon as it’s claimed.",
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
                {fulfilment === "pickup" && (
                  <>
                    <Field label="Redeem at" error={errors.redeemAt?.message}>
                      {locations.isPending ? (
                        <Skeleton className="h-16" />
                      ) : (
                        <Controller
                          control={control}
                          name="redeemAt"
                          render={({ field }) => (
                            <ul className="grid gap-2 sm:grid-cols-2">
                              {(locations.data ?? []).map((l) => (
                                <li key={l.id}>
                                  <label className="flex cursor-pointer items-center gap-2.5 rounded-md border p-2.5 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5">
                                    <Checkbox
                                      checked={field.value.includes(l.id)}
                                      onCheckedChange={(on) =>
                                        field.onChange(
                                          on
                                            ? [...field.value, l.id]
                                            : field.value.filter((x) => x !== l.id),
                                        )
                                      }
                                    />
                                    <span className="min-w-0 flex-1 truncate">{l.name}</span>
                                    {l.businessName !== l.name && (
                                      <span className="truncate text-xs text-muted-foreground">
                                        {l.businessName}
                                      </span>
                                    )}
                                  </label>
                                </li>
                              ))}
                            </ul>
                          )}
                        />
                      )}
                    </Field>
                    <Field
                      id="r-valid"
                      label="Claim valid for (days)"
                      help="After this, an unredeemed claim expires and the item goes back to stock."
                      error={errors.claimValidDays?.message}
                    >
                      <Input
                        id="r-valid"
                        type="number"
                        min={1}
                        className="sm:w-40"
                        {...register("claimValidDays")}
                        aria-invalid={!!errors.claimValidDays}
                      />
                    </Field>
                  </>
                )}
              </>
            )}
          </Section>

          <Section id="inventory" title="Inventory and limits">
            <Controller
              control={control}
              name="unlimited"
              render={({ field }) => (
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span>
                    <span className="block font-medium">Unlimited stock</span>
                    <span className="block text-xs text-muted-foreground">
                      For digital rewards and points that can’t run out.
                    </span>
                  </span>
                  <Switch checked={field.value} onCheckedChange={field.onChange} />
                </label>
              )}
            />
            <div className="grid gap-3 sm:grid-cols-3">
              {!v.unlimited && (
                <Field
                  id="r-total"
                  label="Total stock"
                  help={
                    reward
                      ? `${formatNumber(held)} already reserved, claimed or redeemed. Use Adjust stock on the reward for day-to-day changes.`
                      : undefined
                  }
                  error={errors.total?.message}
                >
                  <Input
                    id="r-total"
                    type="number"
                    min={held}
                    {...register("total")}
                    aria-invalid={!!errors.total}
                  />
                </Field>
              )}
              <Field
                id="r-cost"
                label="Points to claim"
                help="0 makes it free once eligible."
                error={errors.pointsCost?.message}
              >
                <Input
                  id="r-cost"
                  type="number"
                  min={0}
                  {...register("pointsCost")}
                  aria-invalid={!!errors.pointsCost}
                />
              </Field>
              <Field
                id="r-limit"
                label="Claims per customer"
                error={errors.perCustomerLimit?.message}
              >
                <Input
                  id="r-limit"
                  type="number"
                  min={1}
                  {...register("perCustomerLimit")}
                  aria-invalid={!!errors.perCustomerLimit}
                />
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="r-from" label="Claimable from" help="Leave empty to start when live.">
                <Input id="r-from" type="date" {...register("validFrom")} />
              </Field>
              <Field id="r-until" label="Claimable until" error={errors.validUntil?.message}>
                <Input
                  id="r-until"
                  type="date"
                  {...register("validUntil")}
                  aria-invalid={!!errors.validUntil}
                />
              </Field>
            </div>
          </Section>

          <Section
            id="eligibility"
            title="Eligibility rules"
            description="Who is allowed to claim. Checked by the server from verified activity at the moment of the claim."
          >
            {rules.fields.length > 1 && (
              <Controller
                control={control}
                name="match"
                render={({ field }) => (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    Customers must meet
                    <FilterSelect
                      label="Match"
                      value={field.value}
                      onChange={field.onChange}
                      items={[
                        { value: "all", label: "all of these" },
                        { value: "any", label: "any of these" },
                      ]}
                      className="w-36"
                    />
                  </div>
                )}
              />
            )}
            {rules.fields.length === 0 && (
              <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
                No conditions: every customer can claim, up to the per-customer limit.
              </p>
            )}
            <ol className="space-y-2">
              {rules.fields.map((f, i) => {
                const t = (v.rules?.[i]?.type ?? f.type) as EligibilityCondition;
                const kind = CONDITIONS[t].kind;
                const err = errors.rules?.[i];
                return (
                  <li key={f.id} className="rounded-md border p-3">
                    <div className="flex flex-wrap items-start gap-2">
                      <Controller
                        control={control}
                        name={`rules.${i}.type`}
                        render={({ field }) => (
                          <FilterSelect
                            label={`Condition ${i + 1}`}
                            value={field.value}
                            onChange={(next) => {
                              field.onChange(next);
                              setValue(`rules.${i}.refId`, "");
                              setValue(`rules.${i}.min`, 1);
                            }}
                            items={
                              demo
                                ? CONDITION_ITEMS
                                : CONDITION_ITEMS.filter(
                                    (c) => LIVE_CONDITIONS.has(c.value) || c.value === field.value,
                                  )
                            }
                            className="h-9 w-56"
                          />
                        )}
                      />
                      {kind === "ref" ? (
                        <div className="min-w-48 flex-1">
                          <Controller
                            control={control}
                            name={`rules.${i}.refId`}
                            render={({ field }) => (
                              <FilterSelect
                                label={CONDITIONS[t].label}
                                value={field.value || "_"}
                                onChange={(x) => field.onChange(x === "_" ? "" : x)}
                                items={[
                                  {
                                    value: "_",
                                    label:
                                      t === "loyalty_tier"
                                        ? "Choose a tier"
                                        : t === "hunt_completed"
                                          ? "Choose a hunt"
                                          : "Choose a campaign",
                                  },
                                  ...refItems(t),
                                ]}
                                className="h-9 w-full"
                              />
                            )}
                          />
                          <FieldError message={err?.refId?.message} />
                        </div>
                      ) : (
                        <>
                          <div className="w-28">
                            <Input
                              type="number"
                              min={1}
                              aria-label={`Minimum ${CONDITIONS[t].unit}`}
                              {...register(`rules.${i}.min`)}
                              aria-invalid={!!err?.min}
                            />
                            <FieldError message={err?.min?.message} />
                          </div>
                          <span className="pt-2 text-sm text-muted-foreground">
                            {CONDITIONS[t].unit} or more
                          </span>
                          {kind === "window" && (
                            <span className="flex items-center gap-2 text-sm text-muted-foreground">
                              in the last
                              <Input
                                type="number"
                                min={0}
                                className="w-20"
                                aria-label="Days to look back (0 for all time)"
                                {...register(`rules.${i}.days`)}
                              />
                              days
                            </span>
                          )}
                        </>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="ml-auto"
                        aria-label={`Remove condition ${i + 1}`}
                        onClick={() => rules.remove(i)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>
            {rules.fields.length < 8 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  rules.append({ type: "verified_visits", min: 1, days: 30, refId: "" })
                }
              >
                <Plus /> Add condition
              </Button>
            )}
            {kindHint(v.rules?.some((r) => r?.type === "verified_visits"))}
          </Section>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-16">
          <section className="rounded-lg border bg-card p-4">
            <h2 className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              What customers see
            </h2>
            <div className="space-y-2 rounded-lg border bg-background p-3">
              <p className="font-medium">{v.name || "Reward name"}</p>
              <p className="text-sm text-primary">
                {valueText({
                  type,
                  discount:
                    type === "discount_coupon"
                      ? {
                          kind: v.discountKind ?? "percent",
                          value: n(v.discountValue),
                          minSpend: n(v.minSpend) || null,
                        }
                      : null,
                  pointsAmount: n(v.pointsAmount),
                  sponsor: v.sponsor || null,
                })}
              </p>
              {v.description && <p className="text-xs text-muted-foreground">{v.description}</p>}
              <p className="text-xs">
                {n(v.pointsCost) ? `${formatNumber(n(v.pointsCost))} points` : "Free"}
                {!v.unlimited && n(v.total) > 0 && ` · ${formatNumber(n(v.total))} in stock`}
              </p>
              {previewRules.length > 0 && (
                <div className="border-t pt-2 text-xs">
                  <p className="text-muted-foreground">
                    {previewRules.length > 1
                      ? v.match === "any"
                        ? "Meet any of:"
                        : "Meet all of:"
                      : "To claim:"}
                  </p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {previewRules.map((r, i) => (
                      <li key={i}>{ruleText(r)}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
            Saving changes the reward’s settings only. Claims, stock and points are changed by the
            server in single transactions.
          </p>
        </aside>
      </div>

      <div className="sticky bottom-0 z-30 -mx-4 border-t bg-background/95 backdrop-blur sm:-mx-6 lg:-mx-8">
        <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-2.5 sm:px-6 lg:px-8">
          {!can.allowed && <p className="mr-auto text-xs text-muted-foreground">{can.reason}</p>}
          <Button type="button" variant="ghost" nativeButton={false} render={<Link href={back} />}>
            Cancel
          </Button>
          <Button type="submit" disabled={!can.allowed || save.isPending}>
            {reward ? "Save changes" : "Save as draft"}
          </Button>
        </div>
      </div>
    </form>
  );
}

function kindHint(show: boolean | undefined) {
  if (!show) return null;
  return (
    <p className="text-xs text-muted-foreground">
      Visits count only when verified at a location (staff, rotating code or receipt), never from a
      plain QR scan. Use 0 days for all time.
    </p>
  );
}

export function RewardBuilder() {
  const { id } = useParams<{ id?: string }>();
  const { data, error, isPending, refetch } = useReward(id);

  if (!id) return <RewardForm reward={null} />;
  if (isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-96" />
      </div>
    );
  }
  if (error) {
    if (error instanceof ApiError && error.status === 404)
      return (
        <StatePanel icon={<Gift />} title="Reward not found" className="py-16">
          <Link href="/dashboard/rewards" className="text-primary hover:underline">
            Back to rewards
          </Link>
        </StatePanel>
      );
    return (
      <QueryErrorState
        error={error}
        endpoint={`GET /api/v1/rewards/${id}`}
        onRetry={() => refetch()}
        className="py-16"
      />
    );
  }
  if (data.status === "archived")
    return (
      <StatePanel icon={<Gift />} title="This reward is archived" className="py-16">
        Archived rewards can’t be edited.{" "}
        <Link href={`/dashboard/rewards/${data.id}`} className="text-primary hover:underline">
          View it
        </Link>
      </StatePanel>
    );
  return <RewardForm key={data.id} reward={data} />;
}
