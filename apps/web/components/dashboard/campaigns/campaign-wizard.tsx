"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { Controller, useForm, useWatch, type FieldPath } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, ArrowRight, Check, Construction, MapPin, Rocket, Save } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CAMPAIGN_TYPES, CAMPAIGN_TYPE_BY_ID } from "@/lib/dashboard/campaign-types";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { FieldError } from "../network/shared";
import {
  CAMPAIGN_OBJECTIVES,
  CampaignConfig,
  CampaignType,
  type CampaignConfigInput,
  type CampaignDetail,
} from "@/lib/dashboard/contracts";
import { useSaveCampaignConfig } from "@/lib/dashboard/campaign-queries";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import { useCreateCampaign } from "@/lib/dashboard/queries";
import { useRewards } from "@/lib/dashboard/reward-queries";
import { useQrOptions } from "../qr/qr-form";
import { DemoBadge, PageHeader, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";

type Field = FieldPath<CampaignConfigInput>;

const STEPS: { title: string; fields: Field[] }[] = [
  { title: "Objective", fields: ["objective"] },
  { title: "Campaign type", fields: ["type"] },
  { title: "Audience", fields: ["audience"] },
  { title: "Rules", fields: ["name", "rules"] },
  { title: "Locations", fields: ["locationIds"] },
  { title: "Rewards", fields: ["rewards"] },
  { title: "Branding", fields: ["branding"] },
  { title: "Review & publish", fields: [] },
];

/** Types that need setup outside the wizard before they can go live. */
const SETUP_FIRST: Record<string, string> = {
  scan_and_win: "add prizes on its Setup tab",
  spin_and_win: "add prizes on its Setup tab",
  coupon: "link a coupon to it from Coupons",
};

const VERIFICATION = [
  { value: "merchant_confirm", label: "Merchant confirms on their device" },
  { value: "rotating_qr", label: "Rotating checkpoint code (60–120 s)" },
  { value: "purchase_receipt", label: "Purchase receipt" },
] as const;

const AUDIENCE = [
  { value: "everyone", label: "Everyone", hint: "Anyone who scans or follows the link." },
  { value: "new", label: "New customers", hint: "People with no earlier verified visit." },
  {
    value: "returning",
    label: "Returning customers",
    hint: "People with at least one verified visit.",
  },
  {
    value: "segment",
    label: "A saved segment",
    hint: "Segments arrive with the customer module (M3+).",
    disabled: true,
  },
] as const;

function ChoiceCard({
  selected,
  disabled,
  onSelect,
  title,
  hint,
  icon,
  badge,
}: {
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  title: string;
  hint?: string;
  icon?: React.ReactNode;
  badge?: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-disabled={disabled}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex items-start gap-3 rounded-lg border bg-card p-3 text-left outline-none transition-colors hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-55",
        selected && "border-primary ring-1 ring-primary",
      )}
    >
      {icon ? <span className="mt-0.5 text-muted-foreground [&_svg]:size-4">{icon}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-sm font-medium">
          {title}
          {badge ? (
            <span className="rounded border px-1 text-[10px] font-normal text-muted-foreground">
              {badge}
            </span>
          ) : null}
        </span>
        {hint ? <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span> : null}
      </span>
      {selected && <Check className="size-4 text-primary" />}
    </button>
  );
}

/** `YYYY-MM-DD` in the user's own timezone (toISOString would give the UTC day). */
function today(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function configFromSummary(c: CampaignDetail): CampaignConfigInput {
  return {
    schemaVersion: 1,
    objective: undefined as unknown as CampaignConfigInput["objective"],
    type: c.type,
    name: c.name,
    audience: { scope: "everyone", requireMarketingConsent: true },
    rules: {
      startsAt: c.startsAt ?? "",
      endsAt: c.endsAt ?? "",
      maxParticipationsPerCustomer: 1,
      verification: "merchant_confirm",
    },
    locationIds: [],
    rewards: { pointsPerAction: 10, rewardIds: [] },
    branding: { headline: "", accentColor: "#7B61FF" },
  };
}

/** Create a campaign, or (with `campaign`) edit it and save the result as a new version. */
export function CampaignWizard({ campaign }: { campaign?: CampaignDetail }) {
  const router = useRouter();
  const params = useSearchParams();
  const { demo } = useWorkspace();
  const can = useCanWrite("campaigns");
  const create = useCreateCampaign();
  const save = useSaveCampaignConfig();
  const editing = !!campaign;
  const pending = create.isPending || save.isPending;
  const [step, setStep] = useState(0);
  const options = useQrOptions();
  const rewards = useRewards({ q: "", type: "all", status: "all" });

  const templateParam = CampaignType.safeParse(params.get("template"));
  const template = templateParam.success ? templateParam.data : undefined;
  const usableType = (t: (typeof CAMPAIGN_TYPES)[number]) => demo || t.engineLive;

  const form = useForm<CampaignConfigInput, unknown, CampaignConfig>({
    resolver: zodResolver(CampaignConfig),
    mode: "onTouched",
    defaultValues: campaign
      ? (campaign.config ?? configFromSummary(campaign))
      : {
          schemaVersion: 1,
          objective: undefined,
          // Demo mode resolves after hydration, so usability is checked when the step is submitted.
          type: template,
          name: template ? `${CAMPAIGN_TYPE_BY_ID[template].label} campaign` : "",
          audience: { scope: "everyone", requireMarketingConsent: true },
          rules: {
            startsAt: today(1),
            endsAt: today(15),
            maxParticipationsPerCustomer: 1,
            verification: "merchant_confirm",
          },
          locationIds: [],
          rewards: { pointsPerAction: 10, rewardIds: [] },
          branding: { headline: "", accentColor: "#7B61FF" },
        },
  });
  const backHref = campaign ? `/dashboard/campaigns/${campaign.id}` : "/dashboard/campaigns";
  const { control, register, formState, trigger, handleSubmit } = form;
  const values = useWatch({ control }) as CampaignConfigInput;
  const errors = formState.errors;
  const last = step === STEPS.length - 1;

  const panelRef = useRef<HTMLDivElement>(null);
  const next = async () => {
    const ok = await trigger(STEPS[step].fields, { shouldFocus: true });
    // Choice cards have no ref for react-hook-form to focus, so move focus to the step's first
    // invalid field or choice, otherwise it stays on Continue and the error is easy to miss.
    if (!ok) {
      const panel = panelRef.current;
      if (panel && !panel.contains(document.activeElement))
        panel
          .querySelector<HTMLElement>(
            '[aria-invalid="true"], [role="radio"][aria-checked="true"], [role="radio"]:not([disabled])',
          )
          ?.focus();
    }
    const type = form.getValues("type");
    if (ok && step === 1 && type && !usableType(CAMPAIGN_TYPE_BY_ID[type])) {
      form.setError("type", {
        message: `The ${CAMPAIGN_TYPE_BY_ID[type].label} engine isn't live yet`,
      });
      return;
    }
    if (ok) setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };

  const submit = (publish: boolean) =>
    handleSubmit(
      (config) =>
        campaign
          ? save.mutate(
              { id: campaign.id, baseVersion: campaign.configVersion, config },
              { onSuccess: () => router.push(backHref) },
            )
          : create.mutate(
              { config, publish },
              { onSuccess: (c) => router.push(`/dashboard/campaigns/${c.id}`) },
            ),
      // Jump to the first step with a problem, so it isn't hidden on an earlier step.
      (errs) => {
        const first = STEPS.findIndex((st) =>
          st.fields.some((f) =>
            f.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], errs),
          ),
        );
        if (first >= 0) setStep(first);
      },
    )();

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {campaign ? `Edit ${campaign.name}` : "Create campaign"} {demo && <DemoBadge />}
          </span>
        }
        description={
          campaign
            ? `Currently version ${campaign.configVersion}. Saving writes version ${campaign.configVersion + 1}; points and visits already recorded keep the version they ran under.`
            : "Campaign settings are saved as a versioned configuration, so published campaigns never change underneath customers."
        }
        actions={
          <Button size="sm" variant="ghost" nativeButton={false} render={<Link href={backHref} />}>
            Cancel
          </Button>
        }
      />

      {!demo && !CAMPAIGN_TYPES.some((t) => t.engineLive) && (
        <StatePanel
          icon={<Construction />}
          title="No campaign engine is live yet"
          className="items-start py-4 text-left sm:flex-row sm:items-center"
        >
          You can look through every step, but types can’t be selected and nothing can be saved
          until the campaign API ships (M4). Turn on demo mode from the profile menu to try the full
          flow.
        </StatePanel>
      )}

      <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
        <ol className="flex gap-1 overflow-x-auto lg:flex-col" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s.title} className="shrink-0">
              <button
                type="button"
                onClick={() => (editing || i < step) && setStep(i)}
                disabled={!editing && i > step}
                aria-current={i === step ? "step" : undefined}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  i === step ? "bg-muted font-medium" : "text-muted-foreground",
                  (editing || i < step) && i !== step && "hover:bg-muted",
                )}
              >
                <span
                  className={cn(
                    "grid size-5 shrink-0 place-items-center rounded-full border text-[10px] tabular",
                    i < step && "border-primary bg-primary text-primary-foreground",
                    i === step && "border-primary text-primary",
                  )}
                >
                  {i < step ? <Check className="size-3" /> : i + 1}
                </span>
                <span className="whitespace-nowrap">{s.title}</span>
              </button>
            </li>
          ))}
        </ol>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!last) void next();
          }}
          className="min-w-0 rounded-lg border bg-card"
          noValidate
        >
          <div className="border-b px-5 py-3">
            <p className="text-xs text-muted-foreground">
              Step {step + 1} of {STEPS.length}
            </p>
            <h2 className="text-base font-semibold">{STEPS[step].title}</h2>
          </div>

          <div ref={panelRef} className="space-y-4 p-5">
            {step === 0 && (
              <Controller
                control={control}
                name="objective"
                render={({ field }) => (
                  <div
                    role="radiogroup"
                    aria-label="Objective"
                    className="grid gap-2 sm:grid-cols-2"
                  >
                    {CAMPAIGN_OBJECTIVES.map((o) => (
                      <ChoiceCard
                        key={o.value}
                        selected={field.value === o.value}
                        onSelect={() => field.onChange(o.value)}
                        title={o.label}
                        hint={o.hint}
                      />
                    ))}
                    <div className="sm:col-span-2">
                      <FieldError message={errors.objective && "Choose an objective"} />
                    </div>
                  </div>
                )}
              />
            )}

            {step === 1 && (
              <Controller
                control={control}
                name="type"
                render={({ field }) => (
                  <div
                    role="radiogroup"
                    aria-label="Campaign type"
                    className="grid gap-2 sm:grid-cols-2"
                  >
                    {CAMPAIGN_TYPES.map((t) => {
                      const Icon = t.icon;
                      return (
                        <ChoiceCard
                          key={t.type}
                          selected={field.value === t.type}
                          disabled={editing ? t.type !== campaign.type : !usableType(t)}
                          onSelect={() => field.onChange(t.type)}
                          title={t.label}
                          hint={t.description}
                          icon={<Icon />}
                          badge={t.engineLive ? undefined : demo ? "Demo" : t.milestone}
                        />
                      );
                    })}
                    {editing && (
                      <p className="text-xs text-muted-foreground sm:col-span-2">
                        The type can’t change after a campaign is created, because customers’
                        progress is tied to it. Create a new campaign to use a different type.
                      </p>
                    )}
                    <div className="sm:col-span-2">
                      <FieldError
                        message={
                          errors.type &&
                          (errors.type.type === "manual"
                            ? errors.type.message
                            : "Choose a campaign type")
                        }
                      />
                    </div>
                  </div>
                )}
              />
            )}

            {step === 2 && (
              <>
                <Controller
                  control={control}
                  name="audience.scope"
                  render={({ field }) => (
                    <div
                      role="radiogroup"
                      aria-label="Audience"
                      className="grid gap-2 sm:grid-cols-2"
                    >
                      {AUDIENCE.map((a) => (
                        <ChoiceCard
                          key={a.value}
                          selected={field.value === a.value}
                          disabled={"disabled" in a && a.disabled}
                          onSelect={() => field.onChange(a.value)}
                          title={a.label}
                          hint={a.hint}
                        />
                      ))}
                    </div>
                  )}
                />
                <Controller
                  control={control}
                  name="audience.requireMarketingConsent"
                  render={({ field }) => (
                    <label className="flex items-start justify-between gap-4 rounded-lg border p-3">
                      <span>
                        <span className="block text-sm font-medium">
                          Only message customers with marketing consent
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          Follow-up messages go only to people who opted in. Recommended and
                          required in many regions.
                        </span>
                      </span>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        aria-label="Require marketing consent"
                      />
                    </label>
                  )}
                />
              </>
            )}

            {step === 3 && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="name">Campaign name</Label>
                  <Input
                    id="name"
                    {...register("name")}
                    aria-invalid={!!errors.name}
                    placeholder="e.g. Weekend Treasure Hunt"
                  />
                  <FieldError message={errors.name?.message} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="startsAt">Start date</Label>
                  <Input
                    id="startsAt"
                    type="date"
                    {...register("rules.startsAt")}
                    aria-invalid={!!errors.rules?.startsAt}
                  />
                  <FieldError message={errors.rules?.startsAt?.message} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="endsAt">End date</Label>
                  <Input
                    id="endsAt"
                    type="date"
                    {...register("rules.endsAt")}
                    aria-invalid={!!errors.rules?.endsAt}
                  />
                  <FieldError message={errors.rules?.endsAt?.message} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="maxPart">Max participations per customer</Label>
                  <Input
                    id="maxPart"
                    type="number"
                    min={1}
                    max={100}
                    {...register("rules.maxParticipationsPerCustomer")}
                  />
                  <FieldError message={errors.rules?.maxParticipationsPerCustomer?.message} />
                </div>
                <div className="space-y-1.5">
                  <Label>Visit verification</Label>
                  <Controller
                    control={control}
                    name="rules.verification"
                    render={({ field }) => (
                      <Select
                        value={field.value}
                        onValueChange={(v) => v && field.onChange(v)}
                        items={VERIFICATION.map((v) => ({ ...v }))}
                      >
                        <SelectTrigger className="w-full" aria-label="Visit verification">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {VERIFICATION.map((v) => (
                            <SelectItem key={v.value} value={v.value}>
                              {v.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                  <p className="text-xs text-muted-foreground">
                    A scan alone never counts as a verified visit.
                  </p>
                </div>
              </div>
            )}

            {step === 4 &&
              (options.loading ? (
                <Skeleton className="h-32" />
              ) : options.failed.locations ? (
                <StatePanel
                  icon={<MapPin />}
                  title="Couldn’t load your locations"
                  actions={
                    <Button type="button" size="sm" variant="outline" onClick={options.retry}>
                      Try again
                    </Button>
                  }
                />
              ) : options.locations.length > 0 ? (
                <Controller
                  control={control}
                  name="locationIds"
                  render={({ field }) => (
                    <fieldset className="space-y-2">
                      <legend className="mb-2 text-sm text-muted-foreground">
                        Where can customers take part?
                      </legend>
                      {options.locations.map((l) => {
                        const checked = field.value.includes(l.id);
                        return (
                          <label
                            key={l.id}
                            className="flex items-center gap-3 rounded-lg border p-3 text-sm"
                          >
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(c) =>
                                field.onChange(
                                  c
                                    ? [...field.value, l.id]
                                    : field.value.filter((id) => id !== l.id),
                                )
                              }
                            />
                            <MapPin className="size-4 text-muted-foreground" />
                            <span>
                              {l.name}
                              {l.hint && l.hint !== l.name && (
                                <span className="block text-xs text-muted-foreground">
                                  {l.hint}
                                </span>
                              )}
                            </span>
                          </label>
                        );
                      })}
                      <FieldError message={errors.locationIds?.message} />
                    </fieldset>
                  )}
                />
              ) : (
                <StatePanel
                  icon={<MapPin />}
                  title="No active locations yet"
                  actions={
                    <Button
                      size="sm"
                      variant="outline"
                      nativeButton={false}
                      render={<Link href="/dashboard/locations" />}
                    >
                      Add a location
                    </Button>
                  }
                >
                  Customers take part at a location. Add one, then come back to this step.
                </StatePanel>
              ))}

            {step === 5 && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="points">Points per verified action</Label>
                  <Input
                    id="points"
                    type="number"
                    min={0}
                    {...register("rewards.pointsPerAction")}
                  />
                  <FieldError message={errors.rewards?.pointsPerAction?.message} />
                  <p className="text-xs text-muted-foreground">
                    Points are written to an immutable ledger by the API.
                  </p>
                </div>
                <Controller
                  control={control}
                  name="rewards.rewardIds"
                  render={({ field }) => {
                    const list = (rewards.data ?? []).filter(
                      (r) => r.status === "active" || field.value.includes(r.id),
                    );
                    return (
                      <fieldset className="space-y-2 sm:col-span-2">
                        <legend className="mb-2 text-sm font-medium">
                          Rewards offered in this campaign
                        </legend>
                        {rewards.isPending ? (
                          <Skeleton className="h-20" />
                        ) : rewards.error ? (
                          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                            Couldn’t load your rewards.
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => rewards.refetch()}
                            >
                              Try again
                            </Button>
                          </p>
                        ) : list.length === 0 ? (
                          <p className="text-sm text-muted-foreground">
                            No active rewards.{" "}
                            <Link
                              href="/dashboard/rewards"
                              className="text-primary hover:underline"
                            >
                              Create one in Rewards
                            </Link>
                            .
                          </p>
                        ) : (
                          <ul className="grid gap-2 sm:grid-cols-2">
                            {list.map((r) => (
                              <li key={r.id}>
                                <label className="flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5">
                                  <Checkbox
                                    className="mt-0.5"
                                    checked={field.value.includes(r.id)}
                                    onCheckedChange={(on) =>
                                      field.onChange(
                                        on
                                          ? [...field.value, r.id]
                                          : field.value.filter((x) => x !== r.id),
                                      )
                                    }
                                  />
                                  <span className="min-w-0">
                                    <span className="block truncate font-medium">{r.name}</span>
                                    <span className="block text-xs text-muted-foreground">
                                      {r.pointsCost
                                        ? `${formatNumber(r.pointsCost)} pts`
                                        : "Free once eligible"}
                                      {r.inventory.available !== null &&
                                        ` · ${formatNumber(r.inventory.available)} left`}
                                      {r.status !== "active" && ` · ${r.status}`}
                                    </span>
                                  </span>
                                </label>
                              </li>
                            ))}
                          </ul>
                        )}
                        <p className="text-xs text-muted-foreground">
                          Stock is held by the reward itself, so a reward shared by several
                          campaigns can’t be over-claimed.
                        </p>
                      </fieldset>
                    );
                  }}
                />
              </div>
            )}

            {step === 6 && (
              <div className="grid gap-5 sm:grid-cols-[1fr_220px]">
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="headline">Headline customers see</Label>
                    <Input
                      id="headline"
                      {...register("branding.headline")}
                      placeholder="Find all 5 checkpoints and win"
                      aria-invalid={!!errors.branding?.headline}
                    />
                    <FieldError message={errors.branding?.headline?.message} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="accent">Accent colour</Label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        aria-label="Pick accent colour"
                        value={values.branding?.accentColor ?? "#7B61FF"}
                        onChange={(e) =>
                          form.setValue("branding.accentColor", e.target.value.toUpperCase(), {
                            shouldValidate: true,
                          })
                        }
                        className="size-8 cursor-pointer rounded border bg-transparent"
                      />
                      <Input
                        id="accent"
                        {...register("branding.accentColor")}
                        className="w-32 font-mono"
                      />
                    </div>
                    <FieldError message={errors.branding?.accentColor?.message} />
                  </div>
                </div>
                <div
                  className="rounded-[1.5rem] border-4 border-foreground/80 p-2.5"
                  aria-label="Customer preview"
                >
                  <div
                    className="space-y-2 rounded-xl p-3 text-white"
                    style={{
                      background: /^#[0-9a-f]{6}$/i.test(values.branding?.accentColor ?? "")
                        ? values.branding?.accentColor
                        : "#7B61FF",
                    }}
                  >
                    <p className="text-[10px] uppercase opacity-80">
                      {values.type ? CAMPAIGN_TYPE_BY_ID[values.type].label : "Campaign"}
                    </p>
                    <p className="text-sm leading-tight font-semibold">
                      {values.branding?.headline || "Your headline"}
                    </p>
                  </div>
                  <div className="mt-2 rounded-md bg-foreground py-1.5 text-center text-[11px] font-medium text-background">
                    Join
                  </div>
                </div>
              </div>
            )}

            {step === 7 && (
              <div className="space-y-4">
                <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                  {[
                    ["Name", values.name],
                    [
                      "Objective",
                      CAMPAIGN_OBJECTIVES.find((o) => o.value === values.objective)?.label,
                    ],
                    ["Type", values.type ? CAMPAIGN_TYPE_BY_ID[values.type].label : undefined],
                    ["Audience", AUDIENCE.find((a) => a.value === values.audience?.scope)?.label],
                    [
                      "Marketing consent required",
                      values.audience?.requireMarketingConsent ? "Yes" : "No",
                    ],
                    [
                      "Dates",
                      `${formatDate(values.rules?.startsAt ?? null)} – ${formatDate(values.rules?.endsAt ?? null)}`,
                    ],
                    [
                      "Verification",
                      VERIFICATION.find((v) => v.value === values.rules?.verification)?.label,
                    ],
                    ["Locations", `${values.locationIds?.length ?? 0} selected`],
                    ["Points per action", String(values.rewards?.pointsPerAction ?? "")],
                    ["Rewards", `${values.rewards?.rewardIds?.length ?? 0} selected`],
                    ["Headline", values.branding?.headline],
                  ].map(([k, v]) => (
                    <div key={k} className="border-b pb-2">
                      <dt className="text-xs text-muted-foreground">{k}</dt>
                      <dd className="font-medium">{v || "—"}</dd>
                    </div>
                  ))}
                </dl>
                <details className="rounded-lg border p-3 text-sm">
                  <summary className="cursor-pointer text-muted-foreground">
                    Configuration (schema v1)
                  </summary>
                  <pre className="mt-2 max-h-64 overflow-auto rounded bg-muted p-3 font-mono text-xs">
                    {JSON.stringify(values, null, 2)}
                  </pre>
                </details>
                {!can.allowed && <p className="text-sm text-muted-foreground">{can.reason}</p>}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 border-t px-5 py-3">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setStep((s) => Math.max(0, s - 1))}
              disabled={step === 0}
            >
              <ArrowLeft /> Back
            </Button>
            {last && editing ? (
              <Button
                type="button"
                disabled={!can.allowed || pending}
                onClick={() => submit(false)}
              >
                <Save />{" "}
                {save.isPending ? "Saving…" : `Save as version ${campaign.configVersion + 1}`}
              </Button>
            ) : last ? (
              <div className="flex items-center gap-2">
                {!demo && SETUP_FIRST[values.type ?? ""] && (
                  <span className="text-xs text-muted-foreground">
                    Save a draft, then {SETUP_FIRST[values.type ?? ""]} before publishing.
                  </span>
                )}
                <Button
                  type="button"
                  variant="outline"
                  disabled={!can.allowed || pending}
                  onClick={() => submit(false)}
                >
                  <Save /> Save draft
                </Button>
                <Button
                  type="button"
                  disabled={!can.allowed || pending || (!demo && !!SETUP_FIRST[values.type ?? ""])}
                  onClick={() => submit(true)}
                >
                  <Rocket /> Schedule campaign
                </Button>
              </div>
            ) : (
              <Button type="submit">
                Continue <ArrowRight />
              </Button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
