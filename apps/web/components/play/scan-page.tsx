"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, FlaskConical, Hourglass, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PlayCampaign, PlayCheckpoint, PlayerState, VerifyResult } from "@/lib/play/contracts";
import { demoHints, isDemoSlug } from "@/lib/play/demo-play";
import { useVerify } from "@/lib/play/play-queries";
import { cn } from "@/lib/utils";
import { Card, JoinFirst, PlayGate } from "./shell";

const HOW: Record<PlayCheckpoint["verification"], string> = {
  rotating_qr:
    "Scan the QR code on the poster with your phone camera, or type the code printed under it.",
  secret_code: "Type the secret code you found at this checkpoint.",
  quiz: "Answer the question to collect this checkpoint.",
  merchant_confirm: "Ask the staff at the counter to confirm your visit.",
  purchase_receipt: "Show your receipt to the staff at the counter to confirm your visit.",
};

function Verifier({
  g,
  me,
  cp,
  initialCode,
}: {
  g: PlayCampaign;
  me: PlayerState;
  cp: PlayCheckpoint;
  initialCode: string;
}) {
  const verify = useVerify(g.slug);
  const [value, setValue] = useState(initialCode);
  const [result, setResult] = useState<VerifyResult | null>(null);
  const found = me.found.some((f) => f.checkpointId === cp.id);
  const pending = me.pending.find((p) => p.checkpointId === cp.id);
  const staff = cp.verification === "merchant_confirm" || cp.verification === "purchase_receipt";

  const onResult = (r: VerifyResult) => {
    setResult(r);
    if (r.outcome === "found")
      toast.success(r.points > 0 ? `${r.message} +${r.points} points` : r.message);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    verify.mutate(
      { checkpointId: cp.id, method: cp.verification === "quiz" ? "answer" : "code", value },
      { onSuccess: onResult, onError: (err) => toast.error(err.message) },
    );
  };

  if (found)
    return (
      <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="size-5" /> You found this one.
      </p>
    );

  if (staff) {
    if (pending?.status === "pending")
      return (
        <div className="space-y-2 text-center" role="status" aria-live="polite">
          <Hourglass className="mx-auto size-6 text-amber-600" />
          <p className="text-sm">Show this code to the staff at {cp.location?.name}:</p>
          <p className="font-mono text-4xl font-semibold tracking-[0.2em]">{pending.code}</p>
          <p className="text-xs text-muted-foreground">
            This page updates by itself once they confirm.
          </p>
        </div>
      );
    return (
      <div className="space-y-2">
        {pending?.status === "rejected" && (
          <p className="text-sm text-destructive">
            Staff couldn’t confirm your last request: {pending.reason ?? "no reason given"}.
          </p>
        )}
        <Button
          className="w-full"
          disabled={verify.isPending || g.status !== "active"}
          onClick={() =>
            verify.mutate(
              { checkpointId: cp.id, method: "staff" },
              { onSuccess: onResult, onError: (err) => toast.error(err.message) },
            )
          }
        >
          <Store /> {verify.isPending ? "Asking…" : "I’m at the counter"}
        </Button>
      </div>
    );
  }

  const quiz = cp.verification === "quiz";
  return (
    <form onSubmit={submit} className="space-y-2">
      {quiz && <p className="text-sm font-medium">{cp.question}</p>}
      <Label htmlFor="verify-value" className="sr-only">
        {quiz ? "Your answer" : "Code"}
      </Label>
      <Input
        id="verify-value"
        value={value}
        autoCapitalize={quiz ? "sentences" : "characters"}
        autoComplete="off"
        placeholder={quiz ? "Your answer" : "Code"}
        onChange={(e) => {
          setValue(e.target.value);
          setResult(null);
        }}
        className={cn(!quiz && "font-mono tracking-widest uppercase")}
        aria-invalid={result?.outcome === "wrong"}
        aria-describedby="verify-result"
      />
      <p id="verify-result" role="status" className="min-h-4 text-xs text-destructive">
        {result?.outcome === "wrong" && result.message}
      </p>
      <Button
        type="submit"
        className="w-full"
        disabled={verify.isPending || !value.trim() || g.status !== "active"}
      >
        {verify.isPending ? "Checking…" : quiz ? "Submit answer" : "Check code"}
      </Button>
    </form>
  );
}

function ScanView({ g, me }: { g: PlayCampaign; me: PlayerState }) {
  const params = useSearchParams();
  const demo = isDemoSlug(g.slug);
  const nextId =
    g.order === "sequential"
      ? g.checkpoints.find((c) => !me.found.some((f) => f.checkpointId === c.id))?.id
      : undefined;
  const open = g.checkpoints.filter(
    (c) => !me.found.some((f) => f.checkpointId === c.id) && (!nextId || c.id === nextId),
  );
  const wanted = params.get("cp");
  const [picked, setPicked] = useState(
    () => g.checkpoints.find((c) => c.id === wanted)?.id ?? open[0]?.id ?? null,
  );
  const cp = g.checkpoints.find((c) => c.id === picked) ?? null;

  if (g.status !== "active")
    return (
      <Card className="text-center text-sm text-muted-foreground">
        {g.status === "ended"
          ? "This game has ended, so checkpoints can’t be verified."
          : "This game hasn’t started yet."}
      </Card>
    );
  if (open.length === 0 && !cp)
    return <Card className="text-center text-sm">You’ve found every checkpoint. Well done!</Card>;

  const hints = demo ? demoHints(g.slug) : [];
  return (
    <div className="space-y-3">
      <Card className="space-y-3">
        <h1 className="text-base font-semibold">Verify a checkpoint</h1>
        <div role="radiogroup" aria-label="Checkpoint" className="flex flex-wrap gap-1.5">
          {g.checkpoints.map((c) => {
            const done = me.found.some((f) => f.checkpointId === c.id);
            const locked = !!nextId && c.id !== nextId && !done;
            return (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={c.id === picked}
                disabled={locked}
                onClick={() => setPicked(c.id)}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40",
                  c.id === picked
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background",
                  done && c.id !== picked && "text-emerald-700 line-through dark:text-emerald-400",
                )}
              >
                {c.number}. {c.name}
              </button>
            );
          })}
        </div>
        {cp && (
          <div className="space-y-3 border-t pt-3">
            <div>
              <p className="text-sm font-medium">
                {cp.name}{" "}
                <span className="text-xs font-normal text-muted-foreground">· {cp.points} pts</span>
              </p>
              <p className="text-xs text-muted-foreground">{HOW[cp.verification]}</p>
            </div>
            <Verifier
              key={cp.id}
              g={g}
              me={me}
              cp={cp}
              initialCode={cp.id === wanted ? (params.get("code") ?? "") : ""}
            />
          </div>
        )}
      </Card>
      {demo && cp && !me.found.some((f) => f.checkpointId === cp.id) && (
        <Card className="border-dashed text-xs text-muted-foreground">
          <p className="mb-1 flex items-center gap-1.5 font-medium text-foreground">
            <FlaskConical className="size-3.5" /> Demo hint
          </p>
          {cp.verification === "merchant_confirm" || cp.verification === "purchase_receipt" ? (
            <>
              Play the staff side too: tap “I’m at the counter”, then open the{" "}
              <Link href="/dashboard/counter" className="text-primary underline">
                Counter page
              </Link>{" "}
              in this same tab and confirm the visit. Demo data only lives in this tab.
            </>
          ) : (
            <>
              {hints.find((h) => h.checkpointId === cp.id)?.hint}. In a real game you’d find this on
              site.
            </>
          )}
        </Card>
      )}
    </div>
  );
}

export function PlayScanPage() {
  // Next keeps this page mounted between visits, so start fresh for each scanned link.
  const params = useSearchParams();
  const visit = `${params.get("cp") ?? ""}|${params.get("code") ?? ""}`;
  return (
    <PlayGate>
      {(g, me, slug) => (me ? <ScanView key={visit} g={g} me={me} /> : <JoinFirst slug={slug} />)}
    </PlayGate>
  );
}
