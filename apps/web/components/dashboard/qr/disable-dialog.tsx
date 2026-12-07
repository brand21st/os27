"use client";

import { PowerOff } from "lucide-react";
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
import type { QrCodeSummary } from "@/lib/dashboard/contracts";

export function DisableQrDialog({
  qr,
  onCancel,
  onConfirm,
  pending,
}: {
  qr: QrCodeSummary | null;
  onCancel: () => void;
  onConfirm: () => void;
  pending: boolean;
}) {
  return (
    <Dialog open={!!qr} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Disable {qr?.label}?</DialogTitle>
          <DialogDescription>
            Anyone who scans a printed copy will see “This code is no longer active”. Scan history
            is kept, and you can enable it again at any time.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button variant="destructive" onClick={onConfirm} disabled={pending}>
            <PowerOff /> Disable code
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
