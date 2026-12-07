"use client";

import { useEffect } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { QrDestinationInput, type QrCodeSummary } from "@/lib/dashboard/contracts";
import { useUpdateQrDestination } from "@/lib/dashboard/qr-queries";
import { FieldError } from "../network/shared";
import { QR_TYPES, shortLinkText } from "./shared";

export function EditDestinationDialog({
  qr,
  onOpenChange,
}: {
  qr: QrCodeSummary | null;
  onOpenChange: (open: boolean) => void;
}) {
  const update = useUpdateQrDestination();
  const can = useCanWrite("qr");
  const { register, control, handleSubmit, reset, formState } = useForm<QrDestinationInput>({
    resolver: zodResolver(QrDestinationInput),
    defaultValues: { kind: "default", customUrl: "" },
  });
  const kind = useWatch({ control, name: "kind" });

  useEffect(() => {
    if (qr) {
      reset({
        kind: qr.destination.kind,
        customUrl: qr.destination.kind === "custom" ? qr.destination.url : "",
      });
    }
  }, [qr, reset]);

  const locked = qr?.type === "checkpoint";

  const onSubmit = handleSubmit((input) => {
    if (!qr) return;
    update.mutate({ id: qr.id, input }, { onSuccess: () => onOpenChange(false) });
  });

  return (
    <Dialog open={!!qr} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {qr && (
          <form onSubmit={onSubmit} noValidate className="space-y-4">
            <DialogHeader>
              <DialogTitle>Edit destination</DialogTitle>
              <DialogDescription>
                <span className="font-mono">{shortLinkText(qr.shortUrl)}</span> keeps the same code.
                Copies already printed will open the new destination.
              </DialogDescription>
            </DialogHeader>
            {locked ? (
              <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
                Checkpoint codes always open the verification page, so a scan can be checked at the
                place. To send people elsewhere, create a campaign code.
              </p>
            ) : (
              <Controller
                control={control}
                name="kind"
                render={({ field }) => (
                  <RadioGroup
                    value={field.value}
                    onValueChange={(v) => field.onChange(v)}
                    aria-label="Destination"
                  >
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                      <RadioGroupItem
                        value="default"
                        aria-label={`Open ${QR_TYPES[qr.type].lands}`}
                      />{" "}
                      Open {QR_TYPES[qr.type].lands}
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                      <RadioGroupItem value="custom" aria-label="Open a link of my own" /> Open a
                      link of my own
                    </label>
                  </RadioGroup>
                )}
              />
            )}
            {!locked && kind === "custom" && (
              <div className="space-y-1.5">
                <Input
                  {...register("customUrl")}
                  aria-label="Custom link"
                  inputMode="url"
                  placeholder="https://"
                  aria-invalid={!!formState.errors.customUrl}
                  autoFocus
                />
                <p className="text-xs text-muted-foreground">
                  Scans are still counted. Visits can’t be verified on an outside page.
                </p>
                <FieldError message={formState.errors.customUrl?.message} />
              </div>
            )}
            <DialogFooter>
              {!can.allowed && (
                <p className="mr-auto self-center text-xs text-muted-foreground">{can.reason}</p>
              )}
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {locked ? "Close" : "Cancel"}
              </Button>
              {!locked && (
                <Button type="submit" disabled={!can.allowed || update.isPending}>
                  Save destination
                </Button>
              )}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
