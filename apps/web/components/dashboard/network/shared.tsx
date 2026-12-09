"use client";

import { useId, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { ExternalLink } from "lucide-react";
import type { BusinessStatus, LocationStatus, LocationSummary } from "@/lib/dashboard/contracts";

const STYLE: Record<BusinessStatus | LocationStatus, string> = {
  active: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  pending: "bg-amber-500/10 text-amber-700 dark:text-amber-300 before:bg-amber-500",
  suspended: "bg-red-500/10 text-red-700 dark:text-red-300 before:bg-red-500",
  archived: "bg-muted text-muted-foreground before:bg-muted-foreground/40",
  inactive: "bg-muted text-muted-foreground before:bg-muted-foreground/60",
};

const LABEL: Record<BusinessStatus | LocationStatus, string> = {
  active: "Active",
  pending: "Pending approval",
  suspended: "Suspended",
  archived: "Archived",
  inactive: "Inactive",
};

export function NetworkStatusBadge({
  status,
  className,
}: {
  status: BusinessStatus | LocationStatus;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap before:size-1.5 before:rounded-full",
        STYLE[status],
        className,
      )}
    >
      {LABEL[status]}
    </span>
  );
}

export function BusinessMark({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-md border bg-accent text-xs font-semibold text-accent-foreground",
        className,
      )}
    >
      {name
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0])
        .join("")
        .toUpperCase()}
    </span>
  );
}

/**
 * The invalid control this error belongs to: the nearest one before it among its siblings, so it
 * never reaches into another field. Errors for a group without one (a checkbox list) stay unlinked.
 */
function invalidControlBefore(el: HTMLElement): HTMLElement | null {
  for (let s = el.previousElementSibling; s; s = s.previousElementSibling) {
    if (s.getAttribute("aria-invalid") === "true") return s as HTMLElement;
    const inner = s.querySelectorAll<HTMLElement>('[aria-invalid="true"]');
    if (inner.length) return inner[inner.length - 1]!;
  }
  return null;
}

/**
 * Announces the error when it appears, and links it to its invalid control with aria-describedby
 * so a screen reader repeats it whenever the user returns to the field.
 */
export function FieldError({ message }: { message?: string }) {
  const id = `${useId()}-error`;
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const control = el && invalidControlBefore(el);
    if (!control) return;
    const ids = (control.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
    if (!ids.includes(id)) control.setAttribute("aria-describedby", [...ids, id].join(" "));
    return () => {
      const rest = (control.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .filter((t) => t && t !== id);
      if (rest.length) control.setAttribute("aria-describedby", rest.join(" "));
      else control.removeAttribute("aria-describedby");
    };
  }, [id, message]);
  if (!message) return null;
  return (
    <p ref={ref} id={id} role="alert" className="text-xs text-destructive">
      {message}
    </p>
  );
}

/** Shows a nullable aggregate honestly: "—" with an explanation instead of a made-up zero. */
export function Measured({
  value,
  pending = "Available with analytics (M6)",
}: {
  value: number | null;
  pending?: string;
}) {
  if (value === null) {
    return (
      <span className="text-muted-foreground" title={pending}>
        —
      </span>
    );
  }
  return <span className="tabular">{new Intl.NumberFormat("en-IN").format(value)}</span>;
}

export const TIMEZONES = [
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Europe/London",
  "America/New_York",
  "UTC",
] as const;

export function mapUrl(l: LocationSummary) {
  return l.latitude !== null && l.longitude !== null
    ? `https://www.openstreetmap.org/?mlat=${l.latitude}&mlon=${l.longitude}#map=17/${l.latitude}/${l.longitude}`
    : null;
}

export function Coordinates({ l }: { l: LocationSummary }) {
  const url = mapUrl(l);
  if (!url) return <span className="text-xs text-amber-700 dark:text-amber-300">Not set</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-mono text-xs hover:underline"
    >
      {l.latitude!.toFixed(4)}, {l.longitude!.toFixed(4)}
      <ExternalLink className="size-3" />
      <span className="sr-only">(opens OpenStreetMap)</span>
    </a>
  );
}
