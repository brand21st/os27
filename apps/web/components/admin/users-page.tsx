"use client";

import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { Lock, LogOut, Search, ShieldCheck, Unlock } from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { usePlatformUsers, useUserAction } from "@/lib/admin/admin-queries";
import { LockUserInput, type PlatformUser, type PlatformUserFilters } from "@/lib/admin/contracts";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { formatDate, relativeTime } from "@/lib/dashboard/format";
import { roleLabel } from "@/lib/dashboard/team-roles";
import { cn } from "@/lib/utils";
import { Pick } from "@/components/dashboard/automations/shared";
import { EmptyState, QueryErrorState } from "@/components/dashboard/states";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { AdminHeader } from "./shared";

const START: PlatformUserFilters = { q: "", status: "all", twoStep: "all" };

const STATUS: Record<PlatformUser["status"], { label: string; cls: string }> = {
  active: { label: "Active", cls: "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" },
  invited: { label: "Invited", cls: "border-sky-500/40 text-sky-700 dark:text-sky-300" },
  locked: {
    label: "Locked",
    cls: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  },
};

type Pending = { kind: "lock" | "unlock" | "revoke"; u: PlatformUser };

function ActionDialog({ p, onClose }: { p: Pending; onClose: () => void }) {
  const act = useUserAction();
  const [reason, setReason] = useState("");
  const parsed = LockUserInput.safeParse({ reason });
  const { u } = p;
  const copy = {
    lock: {
      title: `Lock ${u.name}’s account?`,
      body: "They’re signed out everywhere and can’t sign in until someone unlocks the account. Their organisations and data aren’t changed.",
      cta: "Lock account",
    },
    unlock: {
      title: `Unlock ${u.name}’s account?`,
      body: "They can sign in again with their usual password and two-step verification.",
      cta: "Unlock",
    },
    revoke: {
      title: `Sign ${u.name} out everywhere?`,
      body: `Ends ${u.activeSessions} active session${u.activeSessions === 1 ? "" : "s"}. They can sign in again straight away. Use this if a device was lost or shared.`,
      cta: "Sign out everywhere",
    },
  }[p.kind];
  const run = () =>
    act.mutate(
      p.kind === "lock"
        ? { kind: "lock", id: u.id, reason: parsed.success ? parsed.data.reason : "" }
        : { kind: p.kind, id: u.id },
      { onSuccess: onClose },
    );
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.body}</DialogDescription>
        </DialogHeader>
        {p.kind === "lock" && (
          <div className="space-y-1.5">
            <Label htmlFor="lock-reason">Reason</Label>
            <Textarea
              id="lock-reason"
              rows={3}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-describedby="lock-reason-help"
            />
            <p id="lock-reason-help" className="text-xs text-muted-foreground">
              {reason && !parsed.success
                ? parsed.error.issues[0].message
                : "Kept in the security log with your name."}
            </p>
          </div>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            variant={p.kind === "unlock" ? "default" : "destructive"}
            disabled={act.isPending || (p.kind === "lock" && !parsed.success)}
            onClick={run}
          >
            {act.isPending ? "Working…" : copy.cta}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function UsersPage() {
  const { demo } = useWorkspace();
  const can = useCanWrite("platform");
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const [f, setF] = useState<PlatformUserFilters>(START);
  const q = usePlatformUsers(useDeferredValue(f));
  const [pending, setPending] = useState<Pending | null>(null);
  const set = <K extends keyof PlatformUserFilters>(k: K, v: PlatformUserFilters[K]) =>
    setF((x) => ({ ...x, [k]: v }));
  const data = q.data ?? [];
  const noTwoStep = data.filter((u) => !u.twoStep && u.status === "active").length;

  return (
    <div className="space-y-5">
      <AdminHeader
        title="Users"
        description="Dashboard accounts across all organisations, and platform admins. Customers aren’t listed here."
      />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search users"
            placeholder="Name, email or organisation"
            value={f.q}
            onChange={(e) => set("q", e.target.value)}
            className="pl-8"
          />
        </div>
        <Pick
          aria-label="Status"
          value={f.status}
          onChange={(v) => set("status", v)}
          items={[
            { value: "all", label: "All statuses" },
            { value: "active", label: "Active" },
            { value: "invited", label: "Invited" },
            { value: "locked", label: "Locked" },
          ]}
        />
        <Pick
          aria-label="Two-step verification"
          value={f.twoStep}
          onChange={(v) => set("twoStep", v)}
          items={[
            { value: "all", label: "Two-step: any" },
            { value: "on", label: "Two-step on" },
            { value: "off", label: "Two-step off" },
          ]}
        />
      </div>

      {q.isPending ? (
        <Skeleton className="h-96" />
      ) : q.error ? (
        <QueryErrorState
          error={q.error}
          endpoint="GET /api/v1/admin/users"
          onRetry={() => q.refetch()}
          className="py-16"
        />
      ) : data.length === 0 ? (
        <EmptyState className="py-16" title="No accounts match">
          Try a different search or filter.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[60rem] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-normal">Account</th>
                <th className="px-2 py-2 font-normal">Organisations</th>
                <th className="px-2 py-2 font-normal">Status</th>
                <th className="px-2 py-2 font-normal">Two-step</th>
                <th className="px-2 py-2 font-normal">Last sign-in</th>
                <th className="px-4 py-2 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.map((u) => (
                <tr key={u.id} className="align-top">
                  <td className="px-4 py-2.5">
                    <span className="font-medium">{u.name}</span>
                    {u.platformAdmin && (
                      <span className="ml-1.5 rounded border border-rose-500/40 px-1 text-[10px] font-semibold text-rose-700 uppercase dark:text-rose-300">
                        Platform
                      </span>
                    )}
                    <span className="block text-xs break-all text-muted-foreground">{u.email}</span>
                    {u.lock && (
                      <span className="mt-1 block text-xs text-rose-700 dark:text-rose-300">
                        {u.lock.reason} ({u.lock.by}, {formatDate(u.lock.at)})
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2.5">
                    {u.memberships.length === 0 ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <ul className="space-y-0.5">
                        {u.memberships.map((m) => (
                          <li key={m.org.id}>
                            <Link
                              href={`/admin/organizations/${m.org.id}`}
                              className="hover:underline"
                            >
                              {m.org.name}
                            </Link>
                            <span className="text-xs text-muted-foreground">
                              {" "}
                              · {roleLabel(m.role)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="px-2 py-2.5">
                    <span
                      className={cn(
                        "rounded border px-1.5 py-0.5 text-xs font-medium",
                        STATUS[u.status].cls,
                      )}
                    >
                      {STATUS[u.status].label}
                    </span>
                  </td>
                  <td className="px-2 py-2.5">
                    {u.twoStep ? (
                      <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
                        <ShieldCheck className="size-3.5" /> On
                      </span>
                    ) : (
                      <span className="text-xs text-amber-800 dark:text-amber-300">Off</span>
                    )}
                  </td>
                  <td className="px-2 py-2.5 whitespace-nowrap text-muted-foreground">
                    {u.lastSignInAt ? relativeTime(u.lastSignInAt, now) : "Never"}
                    <span className="block text-xs">
                      {u.activeSessions} session{u.activeSessions === 1 ? "" : "s"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    {u.platformAdmin ? (
                      <p className="text-right text-xs text-muted-foreground">Managed separately</p>
                    ) : (
                      <div className="flex justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!can.allowed || u.activeSessions === 0}
                          title={can.reason ?? "Sign out everywhere"}
                          aria-label={`Sign ${u.name} out everywhere`}
                          onClick={() => setPending({ kind: "revoke", u })}
                        >
                          <LogOut />
                        </Button>
                        {u.status === "locked" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!can.allowed}
                            title={can.reason}
                            onClick={() => setPending({ kind: "unlock", u })}
                          >
                            <Unlock /> Unlock
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!can.allowed}
                            title={can.reason}
                            onClick={() => setPending({ kind: "lock", u })}
                          >
                            <Lock /> Lock
                          </Button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.data && (
        <p className="text-xs text-muted-foreground">
          {data.length} account{data.length === 1 ? "" : "s"}
          {noTwoStep > 0 && ` · ${noTwoStep} active without two-step verification`}. Platform admins
          can’t see or reset passwords; people reset their own by email.
        </p>
      )}
      {pending && <ActionDialog p={pending} onClose={() => setPending(null)} />}
    </div>
  );
}
