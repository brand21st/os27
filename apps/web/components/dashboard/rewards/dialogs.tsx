"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Ban, PackagePlus } from "lucide-react";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { InventoryAdjustInput, type Reward, type RewardClaim } from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { useAdjustInventory, useCancelClaim } from "@/lib/dashboard/reward-queries";
import { FieldError } from "../network/shared";

const CANCEL_REASONS = [
  "Customer asked to cancel",
  "Duplicate claim",
  "Item out of stock",
  "Claimed by mistake",
];

export function CancelClaimDialog({
  claim,
  onClose,
}: {
  claim: RewardClaim | null;
  onClose: () => void;
}) {
  const cancel = useCancelClaim();
  const can = useCanWrite("rewards");
  const [reason, setReason] = useState(CANCEL_REASONS[0]);
  return (
    <Dialog
      open={!!claim}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          setReason(CANCEL_REASONS[0]);
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel this claim?</DialogTitle>
          <DialogDescription>
            {claim?.customer.label}’s {claim?.reward.name} goes back to stock and their token stops
            working.
            {claim && claim.pointsSpent > 0
              ? ` ${formatNumber(claim.pointsSpent)} points are refunded to their wallet.`
              : ""}{" "}
            This is recorded in the audit log and can’t be undone.
          </DialogDescription>
        </DialogHeader>
        <RadioGroup
          value={reason}
          onValueChange={(v) => setReason(String(v))}
          aria-label="Reason"
          className="gap-1.5"
        >
          {CANCEL_REASONS.map((r) => (
            <label
              key={r}
              className="flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5"
            >
              <RadioGroupItem value={r} aria-label={r} />
              {r}
            </label>
          ))}
        </RadioGroup>
        {!can.allowed && <p className="text-xs text-muted-foreground">{can.reason}</p>}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Keep claim</DialogClose>
          <Button
            variant="destructive"
            disabled={!can.allowed || cancel.isPending}
            onClick={() =>
              claim && cancel.mutate({ id: claim.id, reason }, { onSuccess: () => onClose() })
            }
          >
            <Ban /> Cancel claim
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AdjustForm({ reward, onDone }: { reward: Reward; onDone: () => void }) {
  const adjust = useAdjustInventory();
  const can = useCanWrite("rewards");
  const [direction, setDirection] = useState<"add" | "remove">("add");
  const form = useForm<InventoryAdjustInput, unknown, { change: number; reason: string }>({
    resolver: zodResolver(InventoryAdjustInput),
    defaultValues: { change: 50, reason: "" },
  });
  const { register, handleSubmit, setError, formState, control } = form;
  const amount = Math.abs(Number(useWatch({ control, name: "change" })) || 0);
  const inv = reward.inventory;
  const total = inv.total ?? 0;
  const available = inv.available ?? 0;
  const nextTotal = direction === "add" ? total + amount : total - amount;
  const nextAvailable = direction === "add" ? available + amount : available - amount;

  const submit = handleSubmit((v) => {
    const n = Math.abs(v.change);
    if (direction === "remove" && n > available) {
      setError("change", {
        message: `Only ${formatNumber(available)} can be removed. The rest is reserved, claimed or redeemed.`,
      });
      return;
    }
    adjust.mutate(
      { id: reward.id, change: direction === "add" ? n : -n, reason: v.reason },
      { onSuccess: onDone },
    );
  });

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <RadioGroup
        value={direction}
        onValueChange={(v) => setDirection(v as "add" | "remove")}
        aria-label="Change"
        className="grid grid-cols-2 gap-2"
      >
        {(["add", "remove"] as const).map((d) => (
          <label
            key={d}
            className="flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5"
          >
            <RadioGroupItem value={d} aria-label={d === "add" ? "Add stock" : "Remove stock"} />
            {d === "add" ? "Add stock" : "Remove stock"}
          </label>
        ))}
      </RadioGroup>
      <div className="space-y-1.5">
        <Label htmlFor="adj-n">Quantity</Label>
        <Input
          id="adj-n"
          type="number"
          min={1}
          inputMode="numeric"
          {...register("change")}
          aria-invalid={!!formState.errors.change}
        />
        <FieldError message={formState.errors.change?.message} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="adj-reason">Reason</Label>
        <Input
          id="adj-reason"
          placeholder="e.g. Second delivery from the printer"
          {...register("reason")}
          aria-invalid={!!formState.errors.reason}
        />
        <FieldError message={formState.errors.reason?.message} />
      </div>
      <dl className="grid grid-cols-3 gap-2 rounded-md bg-muted/50 p-2.5 text-xs">
        <div>
          <dt className="text-muted-foreground">Total</dt>
          <dd className="font-medium tabular">
            {formatNumber(total)} → {formatNumber(Math.max(0, nextTotal))}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Available</dt>
          <dd
            className={
              nextAvailable < 0 ? "font-medium text-destructive tabular" : "font-medium tabular"
            }
          >
            {formatNumber(available)} → {formatNumber(nextAvailable)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Held</dt>
          <dd className="font-medium tabular">
            {formatNumber(inv.reserved + inv.claimed + inv.redeemed)}
          </dd>
        </div>
      </dl>
      {!can.allowed && <p className="text-xs text-muted-foreground">{can.reason}</p>}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={!can.allowed || adjust.isPending}>
          <PackagePlus /> Update stock
        </Button>
      </DialogFooter>
    </form>
  );
}

export function AdjustStockDialog({
  reward,
  open,
  onOpenChange,
}: {
  reward: Reward;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Adjust stock</DialogTitle>
          <DialogDescription>
            {reward.name}. Stock can’t drop below what’s already reserved, claimed or redeemed. The
            change and reason are recorded in the audit log.
          </DialogDescription>
        </DialogHeader>
        {open && <AdjustForm reward={reward} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
