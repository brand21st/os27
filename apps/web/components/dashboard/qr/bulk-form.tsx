"use client";

import { useEffect, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { QrBulkInput, type QrCodeSummary } from "@/lib/dashboard/contracts";
import { useBulkCreateQr } from "@/lib/dashboard/qr-queries";
import { FieldError } from "../network/shared";
import { OptionSelect, StyleFields, useQrOptions } from "./qr-form";
import { QR_TYPES, qrExport } from "./shared";

const EMPTY: QrBulkInput = {
  type: "location",
  campaignId: "",
  locationIds: [],
  perLocation: 1,
  color: "#000000",
  ecc: "Q",
};

export function BulkQrSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const bulk = useBulkCreateQr();
  const can = useCanWrite("qr");
  const opts = useQrOptions();
  const [created, setCreated] = useState<QrCodeSummary[] | null>(null);
  const { register, control, handleSubmit, reset, setValue, formState } = useForm<QrBulkInput>({
    resolver: zodResolver(QrBulkInput),
    defaultValues: EMPTY,
    mode: "onTouched",
  });
  const errors = formState.errors;
  const [type, locationIds, perLocation] = useWatch({
    control,
    name: ["type", "locationIds", "perLocation"],
  });
  const total = (locationIds?.length ?? 0) * (type === "checkpoint" ? Number(perLocation) || 0 : 1);

  useEffect(() => {
    if (open) reset(EMPTY);
  }, [open, reset]);

  // The success view is cleared on close, so the next open starts at the form.
  const close = (next: boolean) => {
    if (!next) setCreated(null);
    onOpenChange(next);
  };

  const allIds = opts.locations.map((l) => l.id);
  const allSelected = allIds.length > 0 && locationIds.length === allIds.length;

  const onSubmit = handleSubmit((input) =>
    bulk.mutate(input, { onSuccess: (items) => setCreated(items) }),
  );

  return (
    <Sheet open={open} onOpenChange={close}>
      <SheetContent
        side="right"
        className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        <SheetHeader className="border-b">
          <SheetTitle>Bulk generate QR codes</SheetTitle>
          <SheetDescription>
            One code per location, or several checkpoints per location for a hunt or passport.
          </SheetDescription>
        </SheetHeader>

        {created ? (
          <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">
            <p>
              <span className="font-semibold">{created.length} QR codes</span> are ready. Print them
              as a sheet of cut-out cards, or download each one from the list.
            </p>
            <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border">
              {created.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span className="truncate">{c.label}</span>
                  <code className="text-xs text-muted-foreground">{c.code}</code>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <form
            id="qr-bulk-form"
            onSubmit={onSubmit}
            noValidate
            className="flex-1 space-y-4 overflow-y-auto p-4"
          >
            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-sm font-medium">Type</legend>
              <Controller
                control={control}
                name="type"
                render={({ field }) => (
                  <RadioGroup
                    value={field.value}
                    onValueChange={(v) => field.onChange(v)}
                    className="grid-cols-2"
                  >
                    {(["location", "checkpoint"] as const).map((t) => {
                      const { label, icon: Icon, description } = QR_TYPES[t];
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
                            <span className="block text-xs text-muted-foreground">
                              {description}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </RadioGroup>
                )}
              />
            </fieldset>

            {type === "checkpoint" && (
              <div className="grid grid-cols-[1fr_7rem] gap-3">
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
                        placeholder="Choose a campaign"
                        invalid={!!errors.campaignId}
                      />
                    )}
                  />
                  <FieldError message={errors.campaignId?.message} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="qr-per">Per location</Label>
                  <Input
                    id="qr-per"
                    type="number"
                    min={1}
                    max={10}
                    {...register("perLocation", { valueAsNumber: true })}
                    aria-invalid={!!errors.perLocation}
                  />
                </div>
              </div>
            )}

            <fieldset className="space-y-2">
              <div className="flex items-center justify-between">
                <legend className="text-sm font-medium">Locations</legend>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={allIds.length === 0}
                  onClick={() =>
                    setValue("locationIds", allSelected ? [] : allIds, {
                      shouldValidate: true,
                      shouldDirty: true,
                    })
                  }
                >
                  {allSelected ? "Clear all" : "Select all"}
                </Button>
              </div>
              {opts.loading ? (
                <p className="text-xs text-muted-foreground">Loading locations…</p>
              ) : opts.locations.length === 0 ? (
                <p className="rounded-lg border p-3 text-xs text-muted-foreground">
                  No active locations. Add locations first.
                </p>
              ) : (
                <Controller
                  control={control}
                  name="locationIds"
                  render={({ field }) => (
                    <ul className="max-h-60 divide-y overflow-y-auto rounded-lg border">
                      {opts.locations.map((l) => {
                        const checked = field.value.includes(l.id);
                        return (
                          <li key={l.id}>
                            <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted/50">
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(on) =>
                                  field.onChange(
                                    on
                                      ? [...field.value, l.id]
                                      : field.value.filter((id) => id !== l.id),
                                  )
                                }
                              />
                              <span className="flex-1 truncate">{l.name}</span>
                              {l.hint && l.hint !== l.name && (
                                <span className="truncate text-xs text-muted-foreground">
                                  {l.hint}
                                </span>
                              )}
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                />
              )}
              <FieldError message={errors.locationIds?.message} />
            </fieldset>

            <StyleFields control={control} />
            <FieldError message={errors.perLocation?.message} />
          </form>
        )}

        <SheetFooter className="flex-row items-center justify-end border-t">
          {created ? (
            <>
              <Button type="button" variant="outline" onClick={() => close(false)}>
                Done
              </Button>
              <Button type="button" onClick={() => qrExport.print(created)}>
                <Printer /> Print all
              </Button>
            </>
          ) : (
            <>
              <p className="mr-auto text-xs text-muted-foreground">
                {can.allowed ? (
                  <>
                    Creates <span className="font-medium text-foreground tabular">{total}</span>{" "}
                    {total === 1 ? "code" : "codes"}
                  </>
                ) : (
                  can.reason
                )}
              </p>
              <Button type="button" variant="outline" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="qr-bulk-form"
                disabled={!can.allowed || bulk.isPending || total === 0}
              >
                {bulk.isPending ? "Creating…" : `Create ${total || ""} codes`.replace("  ", " ")}
              </Button>
            </>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
