"use client";

import Link from "next/link";
import { Skeleton } from "@/components/ui/skeleton";
import { useTeam } from "@/lib/dashboard/team-queries";
import { Panel } from "../overview/panels";
import { MemberStatusBadge, RoleBadge } from "../team/shared";

/** Team members with a role at this business. Managed on the Team pages. */
export function StaffPanel({ businessId }: { businessId: string }) {
  const { data, isPending, error } = useTeam();
  const staff = (data?.members ?? [])
    .map((m) => ({ m, b: m.businesses.find((x) => x.id === businessId) }))
    .filter((x) => x.b)
    .sort((x, y) =>
      x.b!.role === y.b!.role
        ? x.m.name.localeCompare(y.m.name)
        : x.b!.role === "business_owner"
          ? -1
          : 1,
    );
  return (
    <Panel
      title={`Staff · ${staff.length}`}
      action={
        <Link href="/dashboard/team" className="text-xs font-medium text-primary hover:underline">
          Manage in Team
        </Link>
      }
    >
      {isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : error ? (
        <p className="text-sm text-muted-foreground">Couldn’t load the team.</p>
      ) : staff.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No one works here yet. Invite an owner or staff member from Team.
        </p>
      ) : (
        <ul className="-my-1.5 divide-y">
          {staff.map(({ m, b }) => (
            <li key={m.id} className="flex items-center gap-2 py-1.5 text-sm">
              <Link
                href={`/dashboard/team/${m.id}`}
                className="min-w-0 flex-1 truncate font-medium hover:underline"
              >
                {m.name}
              </Link>
              {m.status === "suspended" && <MemberStatusBadge status={m.status} />}
              <RoleBadge role={b!.role}>
                {b!.role === "business_owner" ? "Owner" : "Staff"}
              </RoleBadge>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
