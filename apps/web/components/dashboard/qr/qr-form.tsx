"use client";

import { useEffect } from "react";
import { Controller, useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { QR_COLORS, QrInput, type QrEcc, type QrType } from "@/lib/dashboard/contracts";
import { useBusinesses, useLocations } from "@/lib/dashboard/network-queries";
import { useCampaigns } from "@/lib/dashboard/queries";
import { useCreateQr } from "@/lib/dashboard/qr-queries";
import { FieldError } from "../network/shared";
import { ECC_OPTIONS, QR_TYPE_ORDER, QR_TYPES, QrImage } from "./shared";

/** Same length as a real short link, so the preview has the real module density. */
const PREVIEW_URL = "https://go.demo.invalid/q/PREVIEW";

type Option = { id: string; name: string; hint?: string };

/** Campaigns, businesses and active locations a code can point at. */
export function useQrOptions() {
  const campaigns = useCampaigns({ status: "all", q: "", page: 1, pageSize: 100 });
  const businesses = useBusinesses({
    q: "",
    status: "all",
    category: "all",
    page: 1,
    pageSize: 100,
  });
  const locations = useLocations({ q: "", businessId: "all", status: "active" });
  return {
    campaigns: (campaigns.data?.items ?? [])
      .filter((c) => c.status !== "completed")
      .map((c) => ({ id: c.id, name: c.name })) as Option[],
    businesses: (businesses.data?.items ?? [])
      .filter((b) => b.status === "active")
      .map((b) => ({ id: b.id, name: b.name })) as Option[],
    locations: (locations.data ?? []).map((l) => ({
      id: l.id,
      name: l.name,
      hint: l.businessName,
    })) as Option[],
    loading: campaigns.isPending || businesses.isPending || locations.isPending,
    /** Lists that failed to load; pickers say so instead of looking empty. */
    failed: {
      campaigns: !!campaigns.error,
      businesses: !!businesses.error,
      locations: !!locations.error,
    },
    retry: () => {
      for (const q of [campaigns, businesses, locations]) if (q.error) q.refetch();
    },
  };
}

export function OptionSelect({
  value,
  onChange,
  options,
  placeholder,
  label,
  invalid,
  failed,
  onRetry,
}: {
  value: string;
  onChange: (v: string) => void;
  options: Option[];
  placeholder: string;
  label: string;
  invalid?: boolean;
  /** The list didn't load. Shown instead of an empty picker. */
  failed?: boolean;
  onRetry?: () => void;
}) {
  if (failed)
    return (
      <p className="flex flex-wrap items-center gap-2 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
        Couldn’t load the {label.toLowerCase()} list.
        {onRetry && (
          <Button type="button" size="sm" variant="outline" onClick={onRetry}>
            Try again
          </Button>
        )}
      </p>
    );
  return (
    <Select
      value={value || null}
      onValueChange={(v) => onChange(v ?? "")}
      items={options.map((o) => ({ value: o.id, label: o.name }))}
    >
      <SelectTrigger className="w-full" aria-label={label} aria-invalid={invalid}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.length === 0 && (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">Nothing to choose yet.</p>
        )}
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.name}
            {o.hint && o.hint !== o.name && (
              <span className="text-xs text-muted-foreground">· {o.hint}</span>
            )}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Colour swatches and error-correction choice, shared by single and bulk generation. */
export function StyleFields<T extends { color: string; ecc: QrEcc }>({
  control,
}: {
  control: Control<T>;
}) {
  const c = control as unknown as Control<{ color: string; ecc: QrEcc }>;
  return (
    <fieldset className="space-y-3 rounded-lg border p-3">
      <legend className="px-1 text-sm font-medium">Style</legend>
      <Controller
        control={c}
        name="color"
        render={({ field }) => (
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground" id="qr-color-label">
              Colour (dark colours only, so phones can read it)
            </p>
            <div className="flex gap-2" role="radiogroup" aria-labelledby="qr-color-label">
              {QR_COLORS.map((col) => (
                <button
                  key={col.value}
                  type="button"
                  role="radio"
                  aria-checked={field.value === col.value}
                  aria-label={col.label}
                  title={col.label}
                  onClick={() => field.onChange(col.value)}
                  className={cn(
                    "grid size-7 place-items-center rounded-full ring-offset-2 ring-offset-background outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    field.value === col.value && "ring-2 ring-primary",
                  )}
                  style={{ background: col.value }}
                >
                  {field.value === col.value && <Check className="size-3.5 text-white" />}
                </button>
              ))}
            </div>
          </div>
        )}
      />
      <Controller
        control={c}
        name="ecc"
        render={({ field }) => (
          <RadioGroup
            value={field.value}
            onValueChange={(v) => field.onChange(v as QrEcc)}
            aria-label="Error correction"
            className="grid-cols-2"
          >
            {ECC_OPTIONS.map((o) => (
              <label
                key={o.value}
                className="flex cursor-pointer items-start gap-2 rounded-md border p-2 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5"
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
    </fieldset>
  );
}

const EMPTY: QrInput = {
  type: "campaign",
  label: "",
  campaignId: "",
  businessId: "",
  locationId: "",
  checkpointName: "",
  couponCode: "",
  destination: { kind: "default", customUrl: "" },
  color: "#000000",
  ecc: "M",
};

export function GenerateQrSheet({
  open,
  onOpenChange,
  defaults,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaults?: Partial<Pick<QrInput, "type" | "locationId" | "campaignId">>;
}) {
  const create = useCreateQr();
  const can = useCanWrite("qr");
  const coupons = useCanWrite("couponQr");
  const opts = useQrOptions();
  const { register, control, handleSubmit, reset, setValue, formState } = useForm<QrInput>({
    resolver: zodResolver(QrInput),
    defaultValues: { ...EMPTY, ...defaults },
    mode: "onTouched",
  });
  const errors = formState.errors;
  const [type, destKind, color, ecc] = useWatch({
    control,
    name: ["type", "destination.kind", "color", "ecc"],
  });

  useEffect(() => {
    if (open) reset({ ...EMPTY, ...defaults });
    // Only when the sheet opens; `defaults` is a fresh object each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reset]);

  const usesCampaign = type === "campaign" || type === "checkpoint" || type === "coupon";
  const usesLocation = type === "location" || type === "checkpoint";

  const onTypeChange = (t: QrType) => {
    setValue("type", t, { shouldDirty: true });
    // Checkpoint codes must open the verification page.
    if (t === "checkpoint") setValue("destination.kind", "default");
    if (t === "checkpoint" || t === "location") setValue("ecc", "Q");
  };

  const onSubmit = handleSubmit((input) =>
    create.mutate(input, { onSuccess: () => onOpenChange(false) }),
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
      >
        <SheetHeader className="border-b">
          <SheetTitle>Generate a QR code</SheetTitle>
          <SheetDescription>
            Every code opens a short link. You can change where it lands later without reprinting.
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-1 flex-col-reverse overflow-y-auto sm:flex-row">
          <form
            id="qr-form"
            onSubmit={onSubmit}
            noValidate
            className="flex-1 space-y-4 p-4 sm:min-w-0"
          >
            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-sm font-medium">Type</legend>
              <RadioGroup
                value={type}
                onValueChange={(v) => onTypeChange(v as QrType)}
                className="gap-1.5"
              >
                {QR_TYPE_ORDER.map((t) => {
                  const { label, icon: Icon, description } = QR_TYPES[t];
                  // Coupon codes open the customer coupon page, which isn’t built yet.
                  const off = t === "coupon" && !coupons.allowed;
                  return (
                    <label
                      key={t}
                      className={cn(
                        "flex items-start gap-2.5 rounded-md border p-2.5 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5",
                        off ? "cursor-not-allowed opacity-60" : "cursor-pointer",
                      )}
                      title={off ? coupons.reason : undefined}
                    >
                      <RadioGroupItem
                        value={t}
                        disabled={off}
                        className="mt-0.5"
                        aria-label={label}
                      />
                      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <span>
                        <span className="block font-medium">{label}</span>
                        <span className="block text-xs text-muted-foreground">
                          {off ? "Available once the customer coupon page is live." : description}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </RadioGroup>
            </fieldset>

            <div className="space-y-1.5">
              <Label htmlFor="qr-label">Name</Label>
              <Input id="qr-label" {...register("label")} aria-invalid={!!errors.label} />
              <p className="text-xs text-muted-foreground">
                Only your team sees this, e.g. “Window poster — Main Street”.
              </p>
              <FieldError message={errors.label?.message} />
            </div>

            {usesCampaign && (
              <div className="space-y-1.5">
                <Label>Campaign</Label>
                <Controller
                  control={control}
                  name="campaignId"
                  render={({ field }) => (
                    <OptionSelect
                      label="Campaign"
                      value={field.value}
                      onChange={field.onChange}
                      options={opts.campaigns}
                      failed={opts.failed.campaigns}
                      onRetry={opts.retry}
                      placeholder="Choose a campaign"
                      invalid={!!errors.campaignId}
                    />
                  )}
                />
                <FieldError message={errors.campaignId?.message} />
              </div>
            )}

            {type === "business" && (
              <div className="space-y-1.5">
                <Label>Business</Label>
                <Controller
                  control={control}
                  name="businessId"
                  render={({ field }) => (
                    <OptionSelect
                      label="Business"
                      value={field.value}
                      onChange={field.onChange}
                      options={opts.businesses}
                      failed={opts.failed.businesses}
                      onRetry={opts.retry}
                      placeholder="Choose a business"
                      invalid={!!errors.businessId}
                    />
                  )}
                />
                <FieldError message={errors.businessId?.message} />
              </div>
            )}

            {usesLocation && (
              <div className="space-y-1.5">
                <Label>Location</Label>
                <Controller
                  control={control}
                  name="locationId"
                  render={({ field }) => (
                    <OptionSelect
                      label="Location"
                      value={field.value}
                      onChange={field.onChange}
                      options={opts.locations}
                      failed={opts.failed.locations}
                      onRetry={opts.retry}
                      placeholder="Choose a location"
                      invalid={!!errors.locationId}
                    />
                  )}
                />
                <FieldError message={errors.locationId?.message} />
              </div>
            )}

            {type === "checkpoint" && (
              <div className="space-y-1.5">
                <Label htmlFor="qr-checkpoint">Checkpoint name</Label>
                <Input
                  id="qr-checkpoint"
                  {...register("checkpointName")}
                  aria-invalid={!!errors.checkpointName}
                />
                <p className="text-xs text-muted-foreground">
                  Shown to players, e.g. “Checkpoint 2 · Reading room”.
                </p>
                <FieldError message={errors.checkpointName?.message} />
              </div>
            )}

            {type === "coupon" && (
              <div className="space-y-1.5">
                <Label htmlFor="qr-coupon">Coupon code</Label>
                <Input
                  id="qr-coupon"
                  className="font-mono uppercase"
                  {...register("couponCode")}
                  aria-invalid={!!errors.couponCode}
                />
                <FieldError message={errors.couponCode?.message} />
              </div>
            )}

            <fieldset className="space-y-2 rounded-lg border p-3">
              <legend className="px-1 text-sm font-medium">Destination</legend>
              <Controller
                control={control}
                name="destination.kind"
                render={({ field }) => (
                  <RadioGroup
                    value={field.value}
                    onValueChange={(v) => field.onChange(v)}
                    aria-label="Destination"
                  >
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                      <RadioGroupItem value="default" aria-label={`Open ${QR_TYPES[type].lands}`} />
                      Open {QR_TYPES[type].lands}
                    </label>
                    <label
                      className={cn(
                        "flex items-center gap-2 text-sm",
                        type === "checkpoint" ? "text-muted-foreground" : "cursor-pointer",
                      )}
                    >
                      <RadioGroupItem
                        value="custom"
                        disabled={type === "checkpoint"}
                        aria-label="Open a link of my own"
                      />
                      Open a link of my own
                    </label>
                  </RadioGroup>
                )}
              />
              {type === "checkpoint" && (
                <p className="text-xs text-muted-foreground">
                  Checkpoint codes always open the verification page, so a scan can be checked at
                  the place.
                </p>
              )}
              {destKind === "custom" && type !== "checkpoint" && (
                <div className="space-y-1.5">
                  <Input
                    {...register("destination.customUrl")}
                    aria-label="Custom link"
                    inputMode="url"
                    placeholder="https://"
                    aria-invalid={!!errors.destination?.customUrl}
                  />
                  <p className="text-xs text-muted-foreground">
                    Scans are still counted. Visits can’t be verified on an outside page.
                  </p>
                  <FieldError message={errors.destination?.customUrl?.message} />
                </div>
              )}
            </fieldset>

            <StyleFields control={control} />
          </form>

          <aside className="border-b p-4 sm:w-60 sm:shrink-0 sm:border-b-0 sm:border-l">
            <div className="sm:sticky sm:top-0">
              <p className="mb-2 text-xs font-medium text-muted-foreground uppercase">Preview</p>
              <QrImage
                value={PREVIEW_URL}
                color={color}
                ecc={ecc}
                className="mx-auto w-40 border sm:w-full"
                title="Preview of the QR code style"
              />
              <p className="mt-2 text-xs text-muted-foreground">
                The final pattern is set when the code is created. Print it at least 2.5 cm wide.
              </p>
            </div>
          </aside>
        </div>
        <SheetFooter className="flex-row justify-end border-t">
          {!can.allowed && (
            <p className="mr-auto self-center text-xs text-muted-foreground">{can.reason}</p>
          )}
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="qr-form" disabled={!can.allowed || create.isPending}>
            {create.isPending ? "Creating…" : "Create QR code"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
