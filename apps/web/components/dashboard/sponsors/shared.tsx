"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { PlacementKind, ReportValueKind, SponsorStatus } from "@/lib/dashboard/contracts";
import { cn } from "@/lib/utils";
import { DemoBadge } from "../states";
import { useWorkspace } from "../workspace-context";

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

const STYLE: Record<SponsorStatus, [string, string]> = {
  prospect: ["Prospect", "bg-sky-500/10 text-sky-700 dark:text-sky-300 before:bg-sky-500"],
  active: [
    "Active",
    "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  ],
  ended: ["Ended", "bg-muted text-muted-foreground before:bg-muted-foreground/40"],
};

export function SponsorStatusBadge({ status }: { status: SponsorStatus }) {
  const [label, tone] = STYLE[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap before:size-1.5 before:rounded-full",
        tone,
      )}
    >
      {label}
    </span>
  );
}

export const STATUS_LABEL: Record<SponsorStatus, string> = {
  prospect: "Prospect",
  active: "Active",
  ended: "Ended",
};

/** measurable = the platform can count views. Print and screens can't be counted. */
export const PLACEMENT: Record<PlacementKind, { label: string; measurable: boolean }> = {
  app_logo: { label: "Logo in the player app", measurable: true },
  reward_card: { label: "Branded reward card", measurable: true },
  push_message: { label: "Message footer", measurable: true },
  hunt_checkpoint: { label: "Hunt checkpoint", measurable: true },
  qr_poster: { label: "Poster", measurable: false },
  big_screen: { label: "Big screen", measurable: false },
  venue_banner: { label: "Venue banner", measurable: false },
};

const KIND_STYLE: Record<ReportValueKind, [string, string]> = {
  measured: ["Measured", "text-emerald-700 dark:text-emerald-300"],
  estimated: ["Estimated", "text-amber-700 dark:text-amber-300"],
  unavailable: ["Not available", "text-muted-foreground"],
  suppressed: ["Hidden for privacy", "text-muted-foreground"],
};

export function ValueKind({ kind }: { kind: ReportValueKind }) {
  const [label, tone] = KIND_STYLE[kind];
  return <span className={cn("text-xs font-medium", tone)}>{label}</span>;
}

const TABS = [
  { href: "/dashboard/sponsors", label: "Sponsors" },
  { href: "/dashboard/sponsors/packages", label: "Packages" },
];

export function SponsorsHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const { demo } = useWorkspace();
  const pathname = usePathname();
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {title} {demo && <DemoBadge />}
          </h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <nav aria-label="Sponsors" className="-mb-px flex gap-1 overflow-x-auto border-b">
        {TABS.map((t) => {
          const on = pathname === t.href;
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={on ? "page" : undefined}
              className={cn(
                "border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors",
                on
                  ? "border-primary font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
