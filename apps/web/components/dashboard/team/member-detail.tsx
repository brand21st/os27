"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowLeft,
  Ban,
  Check,
  Gift,
  Plus,
  Ticket,
  Trash2,
  UserCheck,
  UserX,
  X,
} from "lucide-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/dashboard/api";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { BusinessRole, OrgRole, TeamMember } from "@/lib/dashboard/contracts";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { formatDate, formatNumber, relativeTime } from "@/lib/dashboard/format";
import { useBusinesses } from "@/lib/dashboard/network-queries";
import { BUSINESS_ROLES, ORG_ROLES, PERMISSION_GROUPS, ROLES } from "@/lib/dashboard/team-roles";
import {
  useMember,
  useMemberActivity,
  useRemoveMember,
  useSetBusinessRole,
  useSetMemberStatus,
  useSetOrgRole,
} from "@/lib/dashboard/team-queries";
import { Panel } from "../overview/panels";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { MemberAvatar, MemberStatusBadge, YouBadge } from "./shared";

const NONE = "none";

function PlainSelect({
  label,
  value,
  onChange,
  items,
  disabled,
  className = "w-48",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  items: { value: string; label: string }[];
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Select
      value={value}
      onValueChange={(v) => v && onChange(String(v))}
      items={items}
      disabled={disabled}
    >
      <SelectTrigger size="sm" className={className} aria-label={label}>
        <SelectValue placeholder="Choose…" />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const orgRoleItems = [
  { value: NONE, label: "No organisation role" },
  ...ORG_ROLES.map((r) => ({ value: r, label: ROLES[r].label })),
];
const businessRoleItems = BUSINESS_ROLES.map((r) => ({ value: r, label: ROLES[r].label }));

function OrgRolePanel({ m, locked }: { m: TeamMember; locked?: string }) {
  const setRole = useSetOrgRole();
  const [draft, setDraft] = useState<string>(m.orgRole ?? NONE);
  const changed = draft !== (m.orgRole ?? NONE);
  const role = draft === NONE ? null : (draft as OrgRole);
  return (
    <Panel title="Organisation role">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <PlainSelect
            label="Organisation role"
            value={draft}
            onChange={setDraft}
            items={orgRoleItems}
            disabled={!!locked}
            className="w-56"
          />
          {changed && (
            <>
              <Button
                size="sm"
                disabled={setRole.isPending}
                onClick={() => setRole.mutate({ member: m, role })}
              >
                Save role
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDraft(m.orgRole ?? NONE)}>
                Cancel
              </Button>
            </>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {role
            ? ROLES[role].summary
            : "No access across the organisation. They can still work at the businesses below."}
        </p>
        {locked && <p className="text-xs text-muted-foreground">{locked}</p>}
      </div>
    </Panel>
  );
}

function BusinessAccessPanel({
  m,
  locked,
  businesses,
}: {
  m: TeamMember;
  locked?: string;
  businesses: { id: string; name: string }[];
}) {
  const setAccess = useSetBusinessRole();
  const [adding, setAdding] = useState<{ businessId: string; role: BusinessRole } | null>(null);
  const available = businesses.filter((b) => !m.businesses.some((x) => x.id === b.id));
  return (
    <Panel
      title={`Business access · ${m.businesses.length}`}
      action={
        !locked &&
        !adding &&
        available.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setAdding({ businessId: available[0].id, role: "business_staff" })}
          >
            <Plus /> Add business
          </Button>
        )
      }
    >
      {m.businesses.length === 0 && !adding ? (
        <p className="text-sm text-muted-foreground">
          Not linked to any business. Business owners and staff confirm pickups and coupon uses at
          their own locations.
        </p>
      ) : (
        <ul className="-my-1.5 divide-y">
          {m.businesses.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-2 py-2">
              <Link
                href={`/dashboard/businesses/${b.id}`}
                className="min-w-0 flex-1 truncate text-sm font-medium hover:underline"
              >
                {b.name}
              </Link>
              <PlainSelect
                label={`Role at ${b.name}`}
                value={b.role}
                onChange={(r) =>
                  r !== b.role &&
                  setAccess.mutate({ member: m, business: b, role: r as BusinessRole })
                }
                items={businessRoleItems}
                disabled={!!locked || setAccess.isPending}
                className="w-40"
              />
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove access to ${b.name}`}
                title={`Remove access to ${b.name}`}
                disabled={!!locked || setAccess.isPending}
                onClick={() => setAccess.mutate({ member: m, business: b, role: null })}
              >
                <X />
              </Button>
            </li>
          ))}
          {adding && (
            <li className="flex flex-wrap items-center gap-2 py-2">
              <PlainSelect
                label="Business to add"
                value={adding.businessId}
                onChange={(id) => setAdding({ ...adding, businessId: id })}
                items={available.map((b) => ({ value: b.id, label: b.name }))}
                className="min-w-0 flex-1"
              />
              <PlainSelect
                label="Role"
                value={adding.role}
                onChange={(r) => setAdding({ ...adding, role: r as BusinessRole })}
                items={businessRoleItems}
                className="w-40"
              />
              <Button
                size="sm"
                disabled={setAccess.isPending}
                onClick={() => {
                  const b = available.find((x) => x.id === adding.businessId)!;
                  setAccess.mutate(
                    { member: m, business: b, role: adding.role },
                    { onSuccess: () => setAdding(null) },
                  );
                }}
              >
                Add
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAdding(null)}>
                Cancel
              </Button>
            </li>
          )}
        </ul>
      )}
    </Panel>
  );
}

/** Everything the member's roles add up to, in plain words. */
function PermissionsPanel({ m }: { m: TeamMember }) {
  const granted = new Set([
    ...(m.orgRole ? ROLES[m.orgRole].permissions : []),
    ...m.businesses.flatMap((b) => ROLES[b.role].permissions),
  ]);
  const groups = PERMISSION_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((p) => granted.has(p.id)),
  })).filter((g) => g.items.length > 0);
  return (
    <Panel title="What they can do">
      {m.status === "suspended" ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Ban className="mt-0.5 size-4 shrink-0" />
          Suspended members can’t sign in or do anything until they’re reactivated. Their roles are
          kept.
        </p>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => (
            <div key={g.label}>
              <p className="text-xs font-medium text-muted-foreground">{g.label}</p>
              <ul className="mt-1 space-y-0.5">
                {g.items.map((p) => (
                  <li key={p.id} className="flex items-center gap-1.5 text-sm">
                    <Check className="size-3.5 text-emerald-600" /> {p.label}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <Link href="/dashboard/team/roles" className="text-xs text-primary hover:underline">
            Compare all roles
          </Link>
        </div>
      )}
    </Panel>
  );
}

function ConfirmedPanel({ id, now }: { id: string; now: number }) {
  const { data, error, isPending, refetch } = useMemberActivity(id);
  if (isPending) return <Skeleton className="h-40" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/members/:id/activity"
        onRetry={() => refetch()}
        className="py-8"
      />
    );
  const c = data.confirmed;
  return (
    <Panel title={`Confirmed at the counter · ${formatNumber(c.total)}`}>
      {c.total === 0 ? (
        <p className="text-sm text-muted-foreground">
          Hasn’t confirmed any reward pickups or coupon uses.
        </p>
      ) : (
        <>
          <ul className="-my-1.5 divide-y">
            {c.items.map((i) => (
              <li key={i.key} className="flex items-center gap-3 py-1.5 text-sm">
                {i.kind === "pickup" ? (
                  <Gift className="size-3.5 shrink-0 text-muted-foreground" aria-label="Reward" />
                ) : (
                  <Ticket className="size-3.5 shrink-0 text-muted-foreground" aria-label="Coupon" />
                )}
                <span className="min-w-0 flex-1 truncate">
                  <Link
                    href={
                      i.kind === "pickup"
                        ? `/dashboard/rewards/${i.what.id}`
                        : `/dashboard/coupons/${i.what.id}`
                    }
                    className="font-medium hover:underline"
                  >
                    {i.what.name}
                  </Link>
                  {i.location && (
                    <span className="text-xs text-muted-foreground">
                      {" "}
                      ·{" "}
                      <Link
                        href={`/dashboard/locations/${i.location.id}`}
                        className="hover:underline"
                      >
                        {i.location.name}
                      </Link>
                    </span>
                  )}
                </span>
                <Link
                  href={`/dashboard/customers/${i.customer.id}`}
                  className="shrink-0 text-xs hover:underline"
                >
                  {i.customer.label}
                </Link>
                <span className="w-20 shrink-0 text-right text-xs text-muted-foreground">
                  {relativeTime(i.at, now)}
                </span>
              </li>
            ))}
          </ul>
          {c.total > c.items.length && (
            <p className="mt-3 text-xs text-muted-foreground">
              Showing the latest {c.items.length} of {formatNumber(c.total)}.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}

function RemoveDialog({
  m,
  open,
  onOpenChange,
}: {
  m: TeamMember;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const remove = useRemoveMember();
  const router = useRouter();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Remove {m.name} from the team?</DialogTitle>
          <DialogDescription>
            They lose all access straight away, including every business they work at. What they did
            stays in the audit log and in pickup records. To bring them back, invite them again.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(m, {
                onSuccess: () => router.push("/dashboard/team"),
                onSettled: () => onOpenChange(false),
              })
            }
          >
            Remove member
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function MemberDetail() {
  const { id } = useParams<{ id: string }>();
  const { demo } = useWorkspace();
  // Demo data is pinned to its own "today"; live data uses the clock at page load.
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const { data: m, error, isPending, refetch } = useMember(id);
  const businesses = useBusinesses({
    q: "",
    status: "all",
    category: "all",
    page: 1,
    pageSize: 100,
  });
  const setStatus = useSetMemberStatus();
  const can = useCanWrite("team");
  const [removing, setRemoving] = useState(false);

  const back = (
    <Link
      href="/dashboard/team"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" /> Team
    </Link>
  );

  if (isPending) {
    return (
      <div className="space-y-5">
        {back}
        <div className="flex items-center gap-3">
          <Skeleton className="size-12 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-3 w-32" />
          </div>
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (error || !m) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <div className="space-y-5">
        {back}
        {notFound ? (
          <StatePanel icon={<UserX />} title="Member not found" className="py-16">
            They may have been removed from the team, or they belong to another organisation.
          </StatePanel>
        ) : (
          <QueryErrorState
            error={error}
            endpoint="GET /api/v1/members/:id"
            onRetry={() => refetch()}
            className="py-16"
          />
        )}
      </div>
    );
  }

  // Server rules, shown up front: nobody edits their own access; writes need the API (or demo).
  const locked = m.isYou
    ? "You can’t change your own access. Another owner or admin has to do it."
    : !can.allowed
      ? can.reason
      : undefined;
  const businessOptions = (businesses.data?.items ?? [])
    .filter((b) => b.status !== "archived")
    .map((b) => ({ id: b.id, name: b.name }));

  return (
    <div className="space-y-5">
      {back}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-center gap-3">
          <MemberAvatar name={m.name} className="size-12 text-sm" />
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
              {m.name} {m.isYou && <YouBadge />} <MemberStatusBadge status={m.status} />{" "}
              {demo && <DemoBadge />}
            </h1>
            <p className="text-sm text-muted-foreground">
              {m.email} · joined {formatDate(m.joinedAt)}
              {m.invitedBy && <> · invited by {m.invitedBy}</>} ·{" "}
              {m.lastActiveAt ? `active ${relativeTime(m.lastActiveAt, now)}` : "never signed in"}
            </p>
          </div>
        </div>
        {!m.isYou && (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!!locked || setStatus.isPending}
              onClick={() =>
                setStatus.mutate({
                  member: m,
                  status: m.status === "active" ? "suspended" : "active",
                })
              }
            >
              {m.status === "active" ? <UserX /> : <UserCheck />}
              {m.status === "active" ? "Suspend" : "Reactivate"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="text-destructive"
              disabled={!!locked}
              onClick={() => setRemoving(true)}
            >
              <Trash2 /> Remove
            </Button>
          </div>
        )}
      </div>
      {locked && !m.isYou && <p className="-mt-2 text-xs text-muted-foreground">{locked}</p>}

      <div className="grid items-start gap-3 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          {/* Keyed so a saved role resets the draft. */}
          <OrgRolePanel key={m.orgRole ?? NONE} m={m} locked={locked} />
          <BusinessAccessPanel m={m} locked={locked} businesses={businessOptions} />
          <ConfirmedPanel id={m.id} now={now} />
        </div>
        <PermissionsPanel m={m} />
      </div>

      <RemoveDialog m={m} open={removing} onOpenChange={setRemoving} />
    </div>
  );
}
