"use client";

import { Building2, Flag, MapPin, Megaphone, Ticket, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  QR_VERIFIES_VISITS,
  type QrCodeSummary,
  type QrEcc,
  type QrStatus,
  type QrType,
} from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { downloadQrPng, downloadQrSvg, printQrCodes, qrPath } from "@/lib/dashboard/qr-render";

export const QR_TYPES: Record<
  QrType,
  { label: string; icon: LucideIcon; description: string; lands: string }
> = {
  campaign: {
    label: "Campaign",
    icon: Megaphone,
    description: "Posters, banners and social posts that open a campaign.",
    lands: "the campaign page",
  },
  business: {
    label: "Business",
    icon: Building2,
    description: "Receipts, menus and bags that open a business profile.",
    lands: "the business profile",
  },
  location: {
    label: "Location",
    icon: MapPin,
    description: "Fixed in store. Customers check in and staff can verify the visit.",
    lands: "the location check-in page",
  },
  checkpoint: {
    label: "Checkpoint",
    icon: Flag,
    description: "Treasure-hunt and passport stops. Each scan is verified at the place.",
    lands: "the checkpoint verification page",
  },
  coupon: {
    label: "Coupon",
    icon: Ticket,
    description: "Flyers and inserts that claim a coupon in a campaign.",
    lands: "the coupon claim page",
  },
};

export const QR_TYPE_ORDER: QrType[] = ["campaign", "business", "location", "checkpoint", "coupon"];

export const ECC_OPTIONS: { value: QrEcc; label: string; help: string }[] = [
  { value: "M", label: "Standard", help: "Smallest code. Best for screens and indoor prints." },
  {
    value: "Q",
    label: "Sturdy",
    help: "Still scans when a quarter is scratched or dirty. Use outdoors.",
  },
];

export function QrImage({
  value,
  color = "#000000",
  ecc = "M",
  margin = 2,
  className,
  title,
}: {
  value: string;
  color?: string;
  ecc?: QrEcc;
  margin?: number;
  className?: string;
  title?: string;
}) {
  const { size, d } = qrPath(value, ecc);
  const full = size + margin * 2;
  return (
    <svg
      viewBox={`0 0 ${full} ${full}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={title ?? `QR code for ${value}`}
      className={cn("rounded-sm bg-white", className)}
    >
      <rect width={full} height={full} fill="#ffffff" />
      <path transform={`translate(${margin} ${margin})`} fill={color} d={d} />
    </svg>
  );
}

export function QrTypeLabel({ type, className }: { type: QrType; className?: string }) {
  const { label, icon: Icon } = QR_TYPES[type];
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", className)}>
      <Icon className="size-3.5 text-muted-foreground" />
      {label}
    </span>
  );
}

export function QrStatusBadge({ status }: { status: QrStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap before:size-1.5 before:rounded-full",
        status === "active"
          ? "bg-emerald-500/10 text-emerald-700 before:bg-emerald-500 dark:text-emerald-300"
          : "bg-muted text-muted-foreground before:bg-muted-foreground/60",
      )}
    >
      {status === "active" ? "Active" : "Disabled"}
    </span>
  );
}

/** A count, "—" while analytics isn't live, or "n/a" where the metric can't exist. */
export function QrMetric({
  value,
  type,
  verified = false,
}: {
  value: number | null;
  type: QrType;
  verified?: boolean;
}) {
  if (verified && !QR_VERIFIES_VISITS[type]) {
    return (
      <span
        className="text-xs text-muted-foreground"
        title={`${QR_TYPES[type].label} codes don’t verify visits. Use a location or checkpoint code.`}
      >
        n/a
      </span>
    );
  }
  if (value === null) {
    return (
      <span className="text-muted-foreground" title="Available with analytics (M6)">
        —
      </span>
    );
  }
  return <span className="tabular">{formatNumber(value)}</span>;
}

/** Where the code is used, for table cells and headers. */
export function qrContext(qr: QrCodeSummary) {
  if (qr.type === "checkpoint") return qr.checkpointName ?? qr.location?.name ?? null;
  if (qr.type === "coupon") return qr.couponCode ? `Coupon ${qr.couponCode}` : null;
  return qr.location?.name ?? qr.business?.name ?? null;
}

export function shortLinkText(url: string) {
  return url.replace(/^https?:\/\//, "");
}

/** Download / print wrappers that turn browser failures into a toast. */
export const qrExport = {
  png(qr: QrCodeSummary) {
    run(() => downloadQrPng(qr));
  },
  svg(qr: QrCodeSummary) {
    run(() => downloadQrSvg(qr));
  },
  print(codes: QrCodeSummary[]) {
    run(() => printQrCodes(codes));
  },
};

function run(fn: () => void) {
  try {
    fn();
  } catch (e) {
    toast.error("That didn’t work in this browser", {
      description: e instanceof Error ? e.message : undefined,
    });
  }
}
