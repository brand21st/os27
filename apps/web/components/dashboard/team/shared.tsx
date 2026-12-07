"use client";

import { cn } from "@/lib/utils";
import type { MemberStatus, TeamMember, TeamRole } from "@/lib/dashboard/contracts";
import { ROLES } from "@/lib/dashboard/team-roles";

const ROLE_STYLE: Record<TeamRole, string> = {
  org_owner: "border-primary/40 bg-primary/10 text-primary",
  org_admin: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  festival_admin: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  sponsor: "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  contest_judge: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  business_owner: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  business_staff: "border-border bg-muted/60 text-muted-foreground",
};

export function RoleBadge({
  role,
  children,
  className,
}: {
  role: TeamRole;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center truncate rounded border px-1.5 py-0.5 text-xs font-medium",
        ROLE_STYLE[role],
        className,
      )}
    >
      {children ?? ROLES[role].label}
    </span>
  );
}

/** Org role first, then one chip per business. */
export function AccessChips({ member }: { member: Pick<TeamMember, "orgRole" | "businesses"> }) {
  return (
    <span className="flex flex-wrap gap-1">
      {member.orgRole && <RoleBadge role={member.orgRole} />}
      {member.businesses.map((b) => (
        <RoleBadge key={b.id} role={b.role}>
          {b.role === "business_owner" ? "Owner" : "Staff"} · {b.name}
        </RoleBadge>
      ))}
    </span>
  );
}

export function MemberStatusBadge({ status }: { status: MemberStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium before:size-1.5 before:rounded-full",
        status === "active"
          ? "bg-emerald-500/10 text-emerald-700 before:bg-emerald-500 dark:text-emerald-300"
          : "bg-red-500/10 text-red-700 before:bg-red-500 dark:text-red-300",
      )}
    >
      {status === "active" ? "Active" : "Suspended"}
    </span>
  );
}

export function MemberAvatar({ name, className }: { name: string; className?: string }) {
  const letters = name
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium",
        className,
      )}
    >
      {letters}
    </span>
  );
}

export function YouBadge() {
  return (
    <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
      You
    </span>
  );
}
