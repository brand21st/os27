"use client";

import { useState } from "react";
import { ChevronDown, Gift, Lightbulb, Loader2, MapPin, Sparkles, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  HuntAiPlanRequest,
  type HuntAiPlan,
  type LocationSummary,
} from "@/lib/dashboard/contracts";
import { toAiLocations } from "@/lib/dashboard/hunt-ai";
import { useAiHuntPlan } from "@/lib/dashboard/hunt-queries";
import { cn } from "@/lib/utils";
import { FieldError } from "../network/shared";
import { OptionSelect } from "../qr/qr-form";

const DURATIONS = [
  { id: "auto", name: "Let AI decide" },
  { id: "30", name: "30 minutes" },
  { id: "60", name: "1 hour" },
  { id: "90", name: "1½ hours" },
  { id: "120", name: "2 hours" },
  { id: "180", name: "3 hours" },
  { id: "480", name: "All day" },
];

const EXAMPLES = [
  "A Christmas hunt for families around the festival area. Kids should love the clues, and every shop should get visitors.",
  "A weekend hunt for college students that drives first purchases at our food partners, with a big grand prize.",
  "A quick lunchtime hunt for office workers nearby, 3–4 stops, ending with a free coffee.",
];

type Props = {
  /** Active locations in the workspace; the AI chooses stops from these. */
  locations: LocationSummary[];
  /** Fill the builder with the plan. Returns how many stops were dropped. */
  onApply: (plan: HuntAiPlan) => number;
  /** Restore the builder to how it was before the last apply. */
  onUndo: () => void;
  disabled?: boolean;
  defaultOpen?: boolean;
};

export function AiPlanner({ locations, onApply, onUndo, disabled, defaultOpen }: Props) {
  const [open, setOpen] = useState(defaultOpen ?? false);
  const [brief, setBrief] = useState("");
  const [audience, setAudience] = useState("");
  const [duration, setDuration] = useState("auto");
  const [budget, setBudget] = useState("");
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<{ plan: HuntAiPlan; dropped: number } | null>(null);
  const planner = useAiHuntPlan();

  const generate = () => {
    const parsed = HuntAiPlanRequest.safeParse({
      brief,
      audience,
      durationMinutes: duration === "auto" ? null : Number(duration),
      prizeBudget: budget,
      locations: toAiLocations(locations),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message);
      return;
    }
    setError(undefined);
    planner.mutate(parsed.data, {
      onSuccess: (plan) => setResult({ plan, dropped: onApply(plan) }),
    });
  };

  return (
    <section
      aria-labelledby="ai-planner-title"
      className="overflow-hidden rounded-lg border border-primary/30 bg-gradient-to-br from-primary/5 to-transparent"
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-4 py-3 text-left"
      >
        <Sparkles className="size-4 text-primary" />
        <span className="flex-1">
          <span id="ai-planner-title" className="block text-sm font-medium">
            Plan with AI
          </span>
          <span className="block text-xs text-muted-foreground">
            Describe the hunt. AI picks the route through your locations, writes the clues, and sets
            points, rules, rewards and prize ideas. You can edit everything before saving.
          </span>
        </span>
        <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="space-y-4 border-t border-primary/20 p-4">
          <div className="space-y-1.5">
            <Label htmlFor="ai-brief">What kind of hunt do you want?</Label>
            <Textarea
              id="ai-brief"
              rows={3}
              value={brief}
              maxLength={2000}
              onChange={(e) => setBrief(e.target.value)}
              placeholder={EXAMPLES[0]}
              disabled={planner.isPending}
              aria-invalid={!!error}
            />
            <div className="flex flex-wrap gap-1.5">
              {EXAMPLES.map((ex, i) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setBrief(ex)}
                  disabled={planner.isPending}
                  className="rounded-full border bg-background px-2.5 py-0.5 text-xs text-muted-foreground hover:text-foreground"
                >
                  Example {i + 1}
                </button>
              ))}
            </div>
            <FieldError message={error} />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="ai-audience">Who’s playing</Label>
              <Input
                id="ai-audience"
                value={audience}
                maxLength={120}
                onChange={(e) => setAudience(e.target.value)}
                placeholder="Families with kids"
                disabled={planner.isPending}
              />
            </div>
            <div className="space-y-1.5">
              <Label>How long</Label>
              <OptionSelect
                label="How long"
                value={duration}
                onChange={setDuration}
                options={DURATIONS}
                placeholder="Let AI decide"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ai-budget">Prize budget</Label>
              <Input
                id="ai-budget"
                value={budget}
                maxLength={60}
                onChange={(e) => setBudget(e.target.value)}
                placeholder="₹5,000"
                disabled={planner.isPending}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={generate}
              disabled={disabled || planner.isPending || locations.length === 0}
            >
              {planner.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
              {planner.isPending ? "Planning your hunt…" : result ? "Plan again" : "Generate plan"}
            </Button>
            <span className="text-xs text-muted-foreground">
              {locations.length === 0
                ? "Add an active location first; in-person stops need one."
                : `Chooses from ${locations.length} active ${locations.length === 1 ? "location" : "locations"}. Takes up to a minute.`}
            </span>
          </div>

          {result && (
            <PlanSummary
              {...result}
              onUndo={() => {
                onUndo();
                setResult(null);
              }}
            />
          )}
        </div>
      )}
    </section>
  );
}

function PlanSummary({
  plan,
  dropped,
  onUndo,
}: {
  plan: HuntAiPlan;
  dropped: number;
  onUndo: () => void;
}) {
  const stops = plan.checkpoints;
  return (
    <div className="space-y-4 rounded-lg border bg-card p-4" role="status">
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <p className="text-sm font-medium">“{plan.name}” is in the builder below</p>
          <p className="text-sm text-muted-foreground">{plan.summary}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {stops.length} checkpoints · about {plan.estimatedMinutes} minutes
            {dropped > 0 &&
              ` · ${dropped} stop${dropped === 1 ? "" : "s"} at unknown locations removed`}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onUndo}>
          <Undo2 /> Undo
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <MapPin className="size-3.5" /> Why this route
          </h3>
          <ol className="space-y-1 text-sm">
            {stops.map((c, i) => (
              <li key={i} className="flex gap-2">
                <span className="w-4 shrink-0 text-right text-muted-foreground">{i + 1}.</span>
                <span>
                  <span className="font-medium">{c.name}</span>
                  {c.why && <span className="text-muted-foreground"> · {c.why}</span>}
                </span>
              </li>
            ))}
          </ol>
        </div>
        <div className="space-y-4">
          {plan.prizes.length > 0 && (
            <div>
              <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Gift className="size-3.5" /> Prize ideas
              </h3>
              <ul className="space-y-1 text-sm">
                {plan.prizes.map((p, i) => (
                  <li key={i}>
                    <span className="font-medium">{p.name}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {p.forWhom}
                      {p.estimatedCost && ` · ${p.estimatedCost}`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {plan.organiserTips.length > 0 && (
            <div>
              <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Lightbulb className="size-3.5" /> Before you launch
              </h3>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {plan.organiserTips.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
