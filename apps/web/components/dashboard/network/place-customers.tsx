"use client";

import Link from "next/link";
import { Users } from "lucide-react";
import type { PlaceCustomers } from "@/lib/dashboard/contracts";
import { formatNumber, relativeTime } from "@/lib/dashboard/format";
import { Panel } from "../overview/panels";

/** Unique customers seen at a location or business, with the most frequent few. */
export function PlaceCustomersPanel({
  customers,
  now,
}: {
  customers: PlaceCustomers;
  now: number;
}) {
  return (
    <Panel title={`Customers seen · ${formatNumber(customers.total)}`}>
      {customers.total === 0 ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Users className="mt-0.5 size-4 shrink-0" />
          No one has picked up a reward or used a coupon here yet.
        </p>
      ) : (
        <>
          <ul className="-my-1.5 divide-y">
            {customers.top.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                <Link
                  href={`/dashboard/customers/${c.id}`}
                  className="min-w-0 truncate font-medium hover:underline"
                >
                  {c.label}
                </Link>
                <span className="shrink-0 text-right text-xs text-muted-foreground">
                  {c.visits} {c.visits === 1 ? "visit" : "visits"} ·{" "}
                  {relativeTime(c.lastSeenAt, now)}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            Counted from reward pickups and coupon uses. Scans alone aren’t tied to a customer.
          </p>
        </>
      )}
    </Panel>
  );
}
