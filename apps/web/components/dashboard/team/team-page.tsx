"use client";

import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { KeyRound, Mail, RotateCw, Search, ShieldCheck, UserPlus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { TeamInvite, TeamMember, TeamRole } from "@/lib/dashboard/contracts";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { formatDate, formatNumber, relativeTime } from "@/lib/dashboard/format";
import { useBusinesses } from "@/lib/dashboard/network-queries";
import { BUSINESS_ROLES, ORG_ROLES, ROLES, isInviteExpired } from "@/lib/dashboard/team-roles";
import { useResendInvite, useRevokeInvite, useTeam } from "@/lib/dashboard/team-queries";
import { Panel } from "../overview/panels";
import { FilterSelect } from "../rewards/shared";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { InviteDialog } from "./invite-dialog";
import { AccessChips, MemberAvatar, MemberStatusBadge, RoleBadge, YouBadge } from "./shared";

const ROLE_ITEMS = [
  { value: "all", label: "Any role" },
  ...[...ORG_ROLES, ...BUSINESS_ROLES].map((r) => ({ value: r, label: ROLES[r].label })),
];
const STATUS_ITEMS = [
  { value: "all", label: "Any status" },
  { value: "active", label: "Active" },
  { value: "suspended", label: "Suspended" },
];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function hasRole(m: TeamMember, role: string) {
  return m.orgRole === role || m.businesses.some((b) => b.role === role);
}

/** "in 4 h", "in 5 d" or "Expired". */
function expiry(i: TeamInvite, now: number) {
  const ms = Date.parse(i.expiresAt) - now;
  if (ms <= 0) return "Expired";
  const h = Math.round(ms / 3_600_000);
  return h < 48 ? `Expires in ${Math.max(1, h)} h` : `Expires in ${Math.round(h / 24)} d`;
}

function Invites({
  invites,
  now,
  canWrite,
  reason,
}: {
  invites: TeamInvite[];
  now: number;
  canWrite: boolean;
  reason?: string;
}) {
  const resend = useResendInvite();
  const revoke = useRevokeInvite();
  const busy = resend.isPending || revoke.isPending;
  return (
    <Panel title={`Invites · ${invites.length}`}>
      {invites.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Mail className="size-4" /> No invites waiting for an answer.
        </p>
      ) : (
        <ul className="-my-2 divide-y">
          {invites.map((i) => {
            const expired = isInviteExpired(i, now);
            return (
              <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{i.email}</p>
                  <p className="text-xs text-muted-foreground">
                    Invited by {i.invitedBy} · {relativeTime(i.sentAt, now)} ·{" "}
                    <span className={cn(expired && "text-amber-700 dark:text-amber-300")}>
                      {expiry(i, now)}
                    </span>
                  </p>
                </div>
                {i.orgRole && <RoleBadge role={i.orgRole} />}
                {i.business && (
                  <RoleBadge role={i.business.role}>
                    {i.business.role === "business_owner" ? "Owner" : "Staff"} · {i.business.name}
                  </RoleBadge>
                )}
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!canWrite || busy}
                    title={canWrite ? undefined : reason}
                    onClick={() => resend.mutate(i.id)}
                  >
                    <RotateCw /> {expired ? "Send again" : "Resend"}
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Revoke invite to ${i.email}`}
                    disabled={!canWrite || busy}
                    title={canWrite ? "Revoke invite" : reason}
                    onClick={() => revoke.mutate(i)}
                  >
                    <X />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

export function TeamPage() {
  const { demo } = useWorkspace();
  // Demo data is pinned to its own "today"; live data uses the clock at page load.
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const { data, error, isPending, refetch } = useTeam();
  const businesses = useBusinesses({
    q: "",
    status: "all",
    category: "all",
    page: 1,
    pageSize: 100,
  });
  const can = useCanWrite("team");
  const [inviting, setInviting] = useState(false);
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim().toLowerCase());
  const [role, setRole] = useState<TeamRole | "all">("all");
  const [business, setBusiness] = useState("all");
  const [status, setStatus] = useState("all");

  const businessOptions = (businesses.data?.items ?? [])
    .filter((b) => b.status !== "archived")
    .map((b) => ({ id: b.id, name: b.name }));
  const businessItems = [
    { value: "all", label: "Any business" },
    { value: "none", label: "Organisation only" },
    ...businessOptions.map((b) => ({ value: b.id, label: b.name })),
  ];

  const members = (data?.members ?? []).filter(
    (m) =>
      (!q || m.name.toLowerCase().includes(q) || m.email.includes(q)) &&
      (role === "all" || hasRole(m, role)) &&
      (business === "all" ||
        (business === "none"
          ? m.businesses.length === 0
          : m.businesses.some((b) => b.id === business))) &&
      (status === "all" || m.status === status),
  );
  const filtered = !!q || role !== "all" || business !== "all" || status !== "all";
  const all = data?.members ?? [];
  const stats = [
    {
      label: "Members",
      value: all.filter((m) => m.status === "active").length,
      sub: `${all.filter((m) => m.status === "suspended").length} suspended`,
    },
    {
      label: "Organisation roles",
      value: all.filter((m) => m.orgRole).length,
      sub: plural(all.filter((m) => m.orgRole === "org_owner").length, "owner"),
    },
    {
      label: "Business staff",
      value: all.filter((m) => m.businesses.length > 0).length,
      sub: `Across ${new Set(all.flatMap((m) => m.businesses.map((b) => b.id))).size} businesses`,
    },
    {
      label: "Pending invites",
      value: (data?.invites ?? []).filter((i) => !isInviteExpired(i, now)).length,
      sub: `${(data?.invites ?? []).filter((i) => isInviteExpired(i, now)).length} expired`,
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="flex items-center gap-2">Team {demo && <DemoBadge />}</span>}
        description="Who can sign in to this organisation, and what each person can do."
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<Link href="/dashboard/team/roles" />}
            >
              <KeyRound /> Roles and permissions
            </Button>
            <Button
              size="sm"
              disabled={!can.allowed}
              title={can.allowed ? undefined : can.reason}
              onClick={() => setInviting(true)}
            >
              <UserPlus /> Invite member
            </Button>
          </>
        }
      />
      {!can.allowed && <p className="-mt-2 text-xs text-muted-foreground">{can.reason}</p>}

      {isPending ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
          <Skeleton className="h-72" />
        </div>
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/members"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {stats.map((s) => (
              <div key={s.label} className="rounded-lg border bg-card p-3">
                <p className="text-xs text-muted-foreground">{s.label}</p>
                <p className="mt-1 text-xl font-semibold tabular">{formatNumber(s.value)}</p>
                <p className="text-xs text-muted-foreground">{s.sub}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Name or email"
                aria-label="Search team"
                className="h-8 pl-7"
              />
            </div>
            <FilterSelect
              label="Role"
              value={role}
              onChange={(v) => setRole(v as TeamRole | "all")}
              items={ROLE_ITEMS}
            />
            <FilterSelect
              label="Business"
              value={business}
              onChange={setBusiness}
              items={businessItems}
            />
            <FilterSelect
              label="Status"
              value={status}
              onChange={setStatus}
              items={STATUS_ITEMS}
              className="w-36"
            />
          </div>

          {members.length === 0 ? (
            <EmptyState
              className="py-16"
              title={filtered ? "No one matches" : "No team members yet"}
              actions={
                filtered && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setQuery("");
                      setRole("all");
                      setBusiness("all");
                      setStatus("all");
                    }}
                  >
                    Clear filters
                  </Button>
                )
              }
            >
              {filtered ? "Try another name or loosen the filters." : "Invite someone to start."}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Member</TableHead>
                    <TableHead>Access</TableHead>
                    <TableHead>Last active</TableHead>
                    <TableHead>Joined</TableHead>
                    <TableHead className="pr-4">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {members.map((m) => (
                    <TableRow key={m.id} className={cn(m.status === "suspended" && "opacity-70")}>
                      <TableCell className="pl-4">
                        <div className="flex items-center gap-2.5">
                          <MemberAvatar name={m.name} />
                          <div className="min-w-0">
                            <span className="flex items-center gap-1.5">
                              <Link
                                href={`/dashboard/team/${m.id}`}
                                className="truncate font-medium hover:underline"
                              >
                                {m.name}
                              </Link>
                              {m.isYou && <YouBadge />}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {m.email}
                            </span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="max-w-80">
                        <AccessChips member={m} />
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap text-muted-foreground">
                        {m.lastActiveAt ? relativeTime(m.lastActiveAt, now) : "Never signed in"}
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap text-muted-foreground">
                        {formatDate(m.joinedAt)}
                      </TableCell>
                      <TableCell className="pr-4">
                        <MemberStatusBadge status={m.status} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <Invites invites={data.invites} now={now} canWrite={can.allowed} reason={can.reason} />

          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
            Hiding a page doesn’t restrict it: every action is checked again by the server against
            the person’s roles. Every organisation keeps at least one owner.
          </p>
        </>
      )}

      <InviteDialog open={inviting} onOpenChange={setInviting} businesses={businessOptions} />
    </div>
  );
}
