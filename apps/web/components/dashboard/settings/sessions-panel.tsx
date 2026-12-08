"use client";

import { LogOut, Monitor, Smartphone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate, relativeTime } from "@/lib/dashboard/format";
import {
  describeDevice,
  type SignInSession,
  useRevokeOtherSessions,
  useRevokeSession,
  useSessions,
} from "@/lib/dashboard/session-queries";
import { Panel } from "../overview/panels";
import { QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";

const isPhone = (ua: string | null) => Boolean(ua && /iPhone|Android.+Mobile|iPod/.test(ua));

function SessionRow({ s, now }: { s: SignInSession; now: number }) {
  const revoke = useRevokeSession();
  const Icon = isPhone(s.userAgent) ? Smartphone : Monitor;
  return (
    <li className="flex items-center gap-3 py-2.5 text-sm">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 truncate font-medium">
          {describeDevice(s.userAgent)}
          {s.current ? <Badge variant="secondary">This device</Badge> : null}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {s.current ? "Active now" : `Last active ${relativeTime(s.lastSeenAt, now)}`}
          {" · "}Signed in {formatDate(s.createdAt)}
          {s.ip ? ` · ${s.ip}` : ""}
        </p>
      </div>
      {s.current ? null : (
        <Button
          size="sm"
          variant="outline"
          disabled={revoke.isPending}
          onClick={() => revoke.mutate(s.id)}
          aria-label={`Sign out ${describeDevice(s.userAgent)}`}
        >
          Sign out
        </Button>
      )}
    </li>
  );
}

/** The signed-in user's own devices, with sign-out per device or for all others. */
export function SessionsPanel({ now }: { now: number }) {
  const { demo } = useWorkspace();
  const { data, error, isPending, refetch } = useSessions();
  const revokeOthers = useRevokeOtherSessions();
  const others = data?.filter((s) => !s.current).length ?? 0;

  return (
    <Panel
      title="Signed-in devices"
      action={
        !demo && others > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={revokeOthers.isPending}
            onClick={() => revokeOthers.mutate()}
          >
            <LogOut /> Sign out everywhere else
          </Button>
        ) : undefined
      }
    >
      {demo ? (
        <p className="text-sm text-muted-foreground">
          When you&apos;re signed in, the devices on your account appear here and you can sign any
          of them out.
        </p>
      ) : isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/sessions"
          onRetry={() => refetch()}
          className="py-6"
        />
      ) : data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No other sessions.</p>
      ) : (
        <>
          <ul className="-my-1 divide-y">
            {data.map((s) => (
              <SessionRow key={s.id} s={s} now={now} />
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            These are your own sign-ins, across every organisation. Signing a device out takes
            effect on its next request. Sessions unused for 30 days end on their own.
          </p>
        </>
      )}
    </Panel>
  );
}
