"use client";

import { useEffect } from "react";
import { useForm, useWatch } from "react-hook-form";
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
import { Label } from "@/components/ui/label";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { QrRenameInput, type QrCodeSummary } from "@/lib/dashboard/contracts";
import { useUpdateQr } from "@/lib/dashboard/qr-queries";
import { FieldError } from "../network/shared";
import { shortLinkText } from "./shared";

/** Rename a code and/or move it to a custom short link. The old link keeps working. */
export function RenameQrDialog({
  qr,
  onOpenChange,
}: {
  qr: QrCodeSummary | null;
  onOpenChange: (open: boolean) => void;
}) {
  const update = useUpdateQr();
  const can = useCanWrite("qr");
  const { register, control, handleSubmit, reset, formState, setError } = useForm<QrRenameInput>({
    resolver: zodResolver(QrRenameInput),
    defaultValues: { label: "", code: "" },
  });
  const code = (useWatch({ control, name: "code" }) ?? "").trim().toUpperCase();

  useEffect(() => {
    if (qr) reset({ label: qr.label, code: qr.code });
  }, [qr, reset]);

  const base = qr ? qr.shortUrl.slice(0, qr.shortUrl.length - qr.code.length) : "";
  const codeChanged = !!qr && code !== qr.code;

  const onSubmit = handleSubmit((input) => {
    if (!qr) return;
    const changes: { label?: string; code?: string } = {};
    if (input.label !== qr.label) changes.label = input.label;
    if (input.code !== qr.code) changes.code = input.code;
    if (Object.keys(changes).length === 0) return onOpenChange(false);
    update.mutate(
      { id: qr.id, update: changes },
      {
        onSuccess: () => onOpenChange(false),
        onError: (e) => {
          if ("code" in e && e.code === "SHORT_LINK_TAKEN")
            setError("code", { message: "That short link is taken. Try another one." });
        },
      },
    );
  });

  return (
    <Dialog open={!!qr} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {qr && (
          <form onSubmit={onSubmit} noValidate className="space-y-4">
            <DialogHeader>
              <DialogTitle>Rename QR code</DialogTitle>
              <DialogDescription>
                Change the name you see in the dashboard, or give the code a short link people can
                remember.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="qr-label">Name</Label>
              <Input
                id="qr-label"
                {...register("label")}
                maxLength={80}
                aria-invalid={!!formState.errors.label}
                autoFocus
              />
              <FieldError message={formState.errors.label?.message} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="qr-code">Short link</Label>
              <div className="flex items-center rounded-lg border bg-muted/40 focus-within:ring-2 focus-within:ring-ring/50">
                <span
                  className="shrink-0 pl-2.5 font-mono text-xs text-muted-foreground"
                  title={shortLinkText(base)}
                >
                  /q/
                </span>
                <Input
                  id="qr-code"
                  {...register("code")}
                  maxLength={32}
                  spellCheck={false}
                  autoCapitalize="characters"
                  className="border-0 bg-transparent pl-0.5 font-mono uppercase shadow-none focus-visible:ring-0"
                  aria-invalid={!!formState.errors.code}
                />
              </div>
              <FieldError message={formState.errors.code?.message} />
              <p className="text-xs break-all text-muted-foreground">
                <span className="font-mono">
                  {shortLinkText(base)}
                  {code || "…"}
                </span>
                <br />
                3–32 letters, numbers or hyphens. Not case sensitive.
              </p>
              {codeChanged && (
                <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs">
                  The QR picture changes to the new link. Copies already printed with{" "}
                  <span className="font-mono">{qr.code}</span> keep working.
                </p>
              )}
            </div>
            <DialogFooter>
              {!can.allowed && (
                <p className="mr-auto self-center text-xs text-muted-foreground">{can.reason}</p>
              )}
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!can.allowed || update.isPending}>
                Save
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
