"use client";

import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ShieldCheck } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { FraudReviewInput, type FraudKind, type FraudSignal } from "@/lib/dashboard/contracts";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { useFraudSignals, useReviewFraud } from "@/lib/dashboard/festival-queries";
import { relativeTime } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";
import { FieldError } from "../network/shared";
import { FilterSelect } from "../rewards/shared";
import { formatDateTime } from "../settings/audit-shared";
import { EmptyState, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { FestivalGate, FestivalHeader, SeverityBadge, useScope } from "./shared";

const KIND_LABEL: Record<FraudKind, string> = {
  impossible_travel: "Impossible travel",
  shared_device: "Many accounts, one device",
  rapid_claims: "Rapid claim attempts",
  off_hours_redemption: "Redeemed outside hours",
  fast_answer: "Answer too fast",
};

type StatusFilter = "open" | "confirmed" | "dismissed" | "all";
const STATUS_ITEMS: { value: StatusFilter; label: string }[] = [
  { value: "open", label: "Needs review" },
  { value: "confirmed", label: "Confirmed fraud" },
  { value: "dismissed", label: "Dismissed" },
  { value: "all", label: "All signals" },
];
const RANK = { high: 0, medium: 1, low: 2 };

function ReviewDialog({
  signal,
  decision,
  onClose,
}: {
  signal: FraudSignal;
  decision: "confirmed" | "dismissed";
  onClose: () => void;
}) {
  const review = useReviewFraud();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FraudReviewInput>({
    resolver: zodResolver(FraudReviewInput),
    defaultValues: { decision, note: "" },
  });
  const confirm = decision === "confirmed";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{confirm ? "Confirm this is fraud?" : "Dismiss this signal?"}</DialogTitle>
          <DialogDescription>
            {signal.summary}.{" "}
            {confirm
              ? "It’s recorded as fraud so the team can follow up. This doesn’t cancel claims or block anyone by itself."
              : "It’s recorded as reviewed and not fraud. Nothing changes for the participant."}
          </DialogDescription>
        </DialogHeader>
        <form
          id="fraud-review"
          noValidate
          className="space-y-1.5"
          onSubmit={handleSubmit((input) =>
            review.mutate({ id: signal.id, input }, { onSuccess: onClose }),
          )}
        >
          <Label htmlFor="fraud-note">Why</Label>
          <Textarea
            id="fraud-note"
            rows={3}
            placeholder={
              confirm ? "What convinced you, and what you did about it" : "Why it’s not fraud"
            }
            {...register("note")}
            aria-invalid={!!errors.note}
          />
          <FieldError message={errors.note?.message} />
          <p className="text-xs text-muted-foreground">Saved in the audit log with your name.</p>
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            type="submit"
            form="fraud-review"
            variant={confirm ? "destructive" : "default"}
            disabled={review.isPending}
          >
            {review.isPending ? "Saving…" : confirm ? "Confirm fraud" : "Dismiss"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SignalCard({
  f,
  now,
  onReview,
}: {
  f: FraudSignal;
  now: number;
  onReview: (d: "confirmed" | "dismissed") => void;
}) {
  const can = useCanWrite("festival");
  return (
    <li
      className={cn(
        "rounded-lg border bg-card p-4",
        f.status === "open" && f.severity === "high" && "border-destructive/40",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <SeverityBadge s={f.severity} />
            {KIND_LABEL[f.kind]}
            <span title={formatDateTime(f.detectedAt)}>· {relativeTime(f.detectedAt, now)}</span>
          </p>
          <p className="font-medium">{f.summary}</p>
          <p className="text-xs text-muted-foreground">
            {f.customer ? (
              <Link href={`/dashboard/customers/${f.customer.id}`} className="hover:underline">
                {f.customer.label}
              </Link>
            ) : (
              "Several new accounts"
            )}
            {f.business && (
              <>
                {" · "}
                <Link href={`/dashboard/businesses/${f.business.id}`} className="hover:underline">
                  {f.business.name}
                </Link>
              </>
            )}
          </p>
        </div>
        {f.status === "open" ? (
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!can.allowed}
              title={can.reason}
              onClick={() => onReview("dismissed")}
            >
              Not fraud
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={!can.allowed}
              title={can.reason}
              onClick={() => onReview("confirmed")}
            >
              Confirm fraud
            </Button>
          </div>
        ) : (
          <span
            className={cn(
              "inline-flex h-5 items-center rounded-full border px-2 text-xs font-medium",
              f.status === "confirmed"
                ? "border-destructive/30 bg-destructive/10 text-destructive"
                : "border-border text-muted-foreground",
            )}
          >
            {f.status === "confirmed" ? "Confirmed fraud" : "Dismissed"}
          </span>
        )}
      </div>
      <ul className="mt-3 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
        {f.evidence.map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
      {f.review && (
        <p className="mt-3 rounded-md bg-muted/50 p-2 text-xs">
          <span className="font-medium">{f.review.by}</span>
          <span className="text-muted-foreground"> · {formatDateTime(f.review.at)}: </span>
          {f.review.note}
        </p>
      )}
    </li>
  );
}

function FraudMonitoring() {
  const { demo } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const { scope, merchant } = useScope();
  const { data, error, isPending, refetch } = useFraudSignals();
  const [status, setStatus] = useState<StatusFilter>("open");
  const [reviewing, setReviewing] = useState<{
    f: FraudSignal;
    d: "confirmed" | "dismissed";
  } | null>(null);

  const scoped = (data ?? []).filter((f) => scope === "all" || f.business?.id === scope);
  const shown = scoped
    .filter((f) => status === "all" || f.status === status)
    .sort(
      (a, b) =>
        Number(b.status === "open") - Number(a.status === "open") ||
        RANK[a.severity] - RANK[b.severity] ||
        b.detectedAt.localeCompare(a.detectedAt),
    );
  const open = scoped.filter((f) => f.status === "open").length;

  return (
    <div className="space-y-5">
      <FestivalHeader
        title="Fraud monitoring"
        description="Patterns that look like someone gaming the festival. A person reviews each one; nothing is blocked automatically."
        actions={
          <FilterSelect
            label="Show"
            value={status}
            onChange={(v) => setStatus(v as StatusFilter)}
            items={STATUS_ITEMS}
          />
        }
      />
      {merchant && (
        <p className="text-xs text-muted-foreground">
          Showing signals at {merchant.name}. Signals about accounts rather than a place are only
          shown for the whole festival.
        </p>
      )}
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /festivals/:id/fraud-signals"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : shown.length === 0 ? (
        <EmptyState
          className="py-16"
          title={status === "open" ? "Nothing to review" : "No signals"}
        >
          {status === "open"
            ? "New signals appear here as soon as they’re detected."
            : "No signals match this filter."}
        </EmptyState>
      ) : (
        <>
          {status !== "open" && open > 0 && (
            <p className="flex items-center gap-1.5 text-sm">
              <ShieldCheck className="size-4 text-muted-foreground" />
              {open} still need review.
            </p>
          )}
          <ul className="space-y-3">
            {shown.map((f) => (
              <SignalCard key={f.id} f={f} now={now} onReview={(d) => setReviewing({ f, d })} />
            ))}
          </ul>
        </>
      )}
      {reviewing && (
        <ReviewDialog
          key={`${reviewing.f.id}-${reviewing.d}`}
          signal={reviewing.f}
          decision={reviewing.d}
          onClose={() => setReviewing(null)}
        />
      )}
    </div>
  );
}

export function FestivalFraudPage() {
  return (
    <FestivalGate>
      <FraudMonitoring />
    </FestivalGate>
  );
}
