"use client";

import Link from "next/link";
import { ArrowRight, Check, Lock, PartyPopper, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/dashboard/api";
import { useOnboarding, type OnboardingStep } from "@/lib/dashboard/onboarding";
import { ROLE_HOME, roleAllows } from "@/lib/dashboard/role-views";
import { roleLabel } from "@/lib/dashboard/team-roles";
import { cn } from "@/lib/utils";
import { PageHeader, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";

function StepCard({ s, n, current }: { s: OnboardingStep; n: number; current: boolean }) {
  const done = s.state === "done";
  return (
    <li
      className={cn(
        "flex gap-4 rounded-lg border bg-card p-4",
        current && "border-primary/50 ring-1 ring-primary/30",
      )}
      aria-current={current ? "step" : undefined}
    >
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold",
          done
            ? "bg-emerald-600 text-white"
            : current
              ? "bg-primary text-primary-foreground"
              : "border text-muted-foreground",
        )}
      >
        {done ? <Check className="size-4" aria-label="Done" /> : n}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <h2 className={cn("text-sm font-medium", done && "text-muted-foreground")}>{s.title}</h2>
        <p className="text-sm text-muted-foreground">{s.why}</p>
        {s.state === "loading" ? (
          <Skeleton className="h-4 w-32" />
        ) : s.state === "unknown" ? (
          <p className="text-xs text-amber-800 dark:text-amber-300">
            {s.error instanceof ApiError && s.error.kind === "forbidden"
              ? "Your role can’t see this, so we can’t tell whether it’s done."
              : `Couldn’t check this step (${s.endpoint}).`}
          </p>
        ) : (
          s.detail && (
            <p
              className={cn(
                "text-xs",
                done ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground",
              )}
            >
              {s.detail}
            </p>
          )
        )}
      </div>
      <div className="flex shrink-0 items-start gap-1.5">
        {s.state === "unknown" && (
          <Button
            size="sm"
            variant="ghost"
            onClick={s.retry}
            aria-label={`Check “${s.title}” again`}
          >
            <RotateCw />
          </Button>
        )}
        <Button
          size="sm"
          variant={current ? "default" : "outline"}
          nativeButton={false}
          render={<Link href={s.href} />}
        >
          {done ? "View" : s.cta}
          {current && <ArrowRight />}
        </Button>
      </div>
    </li>
  );
}

export function GettingStartedPage() {
  const { role } = useWorkspace();
  const o = useOnboarding();

  if (role && !roleAllows(role, "campaigns"))
    return (
      <StatePanel
        icon={<Lock />}
        title="Set-up is done by owners and admins"
        heading="h1"
        className="py-16"
        actions={
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={ROLE_HOME[role]} />}
          >
            Go to your dashboard
          </Button>
        }
      >
        A {roleLabel(role).toLowerCase()} doesn’t set up the organisation. Ask an owner or admin if
        something is missing.
      </StatePanel>
    );

  const pct = Math.round((o.done / o.total) * 100);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        title="Getting started"
        description="Seven steps from a new account to your first engaged customers. Each one is ticked off when the data really exists, so you can do them in any order."
      />
      <div className="space-y-2" aria-live="polite">
        <div className="flex items-baseline justify-between text-sm">
          <span className="font-medium">
            {o.loading ? "Checking your set-up…" : `${o.done} of ${o.total} done`}
          </span>
          {!o.loading && <span className="text-muted-foreground tabular-nums">{pct}%</span>}
        </div>
        <div
          className="h-2 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Set-up progress"
          aria-valuemin={0}
          aria-valuemax={o.total}
          aria-valuenow={o.done}
        >
          <div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
        </div>
      </div>
      {o.complete && (
        <StatePanel
          icon={<PartyPopper />}
          title="You’re all set up"
          tone="default"
          className="py-8"
        >
          Everything’s in place. Keep an eye on analytics and AI suggestions to grow from here.
        </StatePanel>
      )}
      <ol className="space-y-2">
        {o.steps.map((s, i) => (
          <StepCard key={s.id} s={s} n={i + 1} current={!o.loading && o.next?.id === s.id} />
        ))}
      </ol>
    </div>
  );
}
