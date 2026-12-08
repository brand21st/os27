"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Construction,
  FlaskConical,
  Inbox,
  KeyRound,
  Lock,
  PlugZap,
  RotateCw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, API_BASE_URL } from "@/lib/dashboard/api";
import type { DashboardModule } from "@/lib/dashboard/modules";
import { useWorkspace } from "./workspace-context";

export function StatePanel({
  icon,
  title,
  children,
  actions,
  className,
  tone = "default",
  heading = "p",
}: {
  icon: ReactNode;
  title: string;
  /** "h1" when the panel replaces the whole page, so the page still has a main heading. */
  heading?: "h1" | "h2" | "p";
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
  tone?: "default" | "danger";
}) {
  const Heading = heading;
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-6 py-10 text-center",
        className,
      )}
    >
      <div
        className={cn(
          "grid size-9 place-items-center rounded-md border bg-card text-muted-foreground [&_svg]:size-4",
          tone === "danger" && "text-destructive",
        )}
      >
        {icon}
      </div>
      <div className="max-w-md space-y-1">
        <Heading className="text-sm font-medium">{title}</Heading>
        {children ? <div className="text-sm text-muted-foreground">{children}</div> : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center justify-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

export function EmptyState(props: {
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return <StatePanel icon={<Inbox />} {...props} />;
}

function DemoButton() {
  const { setDemo } = useWorkspace();
  return (
    <Button size="sm" variant="outline" onClick={() => setDemo(true)}>
      <FlaskConical /> Preview with demo data
    </Button>
  );
}

/** Maps an API failure to the right honest state: unreachable, not built yet, denied or error. */
export function QueryErrorState({
  error,
  endpoint,
  onRetry,
  className,
}: {
  error: unknown;
  endpoint?: string;
  onRetry?: () => void;
  className?: string;
}) {
  const e = error instanceof ApiError ? error : null;
  const retry = onRetry ? (
    <Button size="sm" variant="outline" onClick={onRetry}>
      <RotateCw /> Try again
    </Button>
  ) : null;

  if (e?.kind === "unreachable") {
    return (
      <StatePanel
        icon={<PlugZap />}
        title="The Engage OS API isn't reachable"
        className={className}
        actions={
          <>
            {retry}
            <DemoButton />
          </>
        }
      >
        Start it with{" "}
        <code className="rounded bg-muted px-1 py-0.5 text-xs">pnpm --filter @engage/api dev</code>{" "}
        (expected at <span className="font-mono text-xs">{API_BASE_URL}</span>).
      </StatePanel>
    );
  }
  if (e?.kind === "not-implemented") {
    return (
      <StatePanel
        icon={<Construction />}
        title="This data isn't served by the API yet"
        className={className}
        actions={<DemoButton />}
      >
        {endpoint ? (
          <>
            <span className="font-mono text-xs">{endpoint}</span> is part of a later backend
            milestone.
          </>
        ) : (
          "The endpoint for this view is part of a later backend milestone."
        )}
      </StatePanel>
    );
  }
  if (e?.kind === "unauthenticated") {
    return (
      <StatePanel
        icon={<KeyRound />}
        title="Sign in to see this"
        className={className}
        actions={
          <>
            <Button
              size="sm"
              nativeButton={false}
              render={<Link href="/sign-in?next=/dashboard" />}
            >
              Sign in
            </Button>
            <DemoButton />
          </>
        }
      >
        Your session has expired or you’re not signed in.
      </StatePanel>
    );
  }
  if (e?.kind === "forbidden") return <PermissionDenied className={className} />;

  return (
    <StatePanel
      icon={<AlertTriangle />}
      tone="danger"
      title="Something went wrong"
      className={className}
      actions={retry}
    >
      {e?.message ?? "Unexpected error."}
      {e?.requestId ? (
        <span className="mt-1 block font-mono text-xs">Request ID {e.requestId}</span>
      ) : null}
    </StatePanel>
  );
}

export function PermissionDenied({ className, page }: { className?: string; page?: boolean }) {
  return (
    <StatePanel
      icon={<Lock />}
      title="You don't have access to this"
      className={className}
      heading={page ? "h1" : "p"}
    >
      Ask an organisation owner or admin to grant you the right role.
    </StatePanel>
  );
}

export function ModuleUnavailable({ mod }: { mod: DashboardModule }) {
  const Icon = mod.icon;
  return (
    <div className="space-y-6">
      <PageHeader title={mod.label} description={mod.description} />
      <StatePanel
        icon={<Icon />}
        title={`${mod.label} isn't available yet`}
        className="py-16"
        actions={
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href="/dashboard" />}
          >
            Back to overview
          </Button>
        }
      >
        <p>
          This module is planned for backend milestone{" "}
          <strong className="text-foreground">{mod.milestone}</strong>. Nothing here is operational
          yet, so there’s nothing to configure.
        </p>
        {mod.endpoint ? <p className="mt-2 font-mono text-xs">Contract: {mod.endpoint}</p> : null}
      </StatePanel>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function CardSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("space-y-3 rounded-lg border bg-card p-4", className)}>
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-6 w-20" />
      <Skeleton className="h-8 w-full" />
    </div>
  );
}

export function DemoBadge({
  className,
  label = "Demo data",
}: {
  className?: string;
  label?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-amber-700 uppercase dark:text-amber-300",
        className,
      )}
    >
      <FlaskConical className="size-3" />
      {label}
    </span>
  );
}
