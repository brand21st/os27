"use client";

import type { FlowGraph } from "@engage/flows";
import { ArrowLeft, Loader2, Sparkles } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type AiFlowResult, useGenerateFlow } from "@/lib/dashboard/flow-queries";
import { AI_TEXT_MAX, aiErrorMessage, ProposalIssues, StepList } from "./ai-shared";

const EXAMPLES = [
  "A festival treasure hunt: visitors check in at 5 different shops within 3 days and win 150 points.",
  "Welcome new customers with 20 points, then give 50 more after their third visit.",
  "Reward people who visit on weekend evenings, and tag those who reach 200 points as VIPs.",
];

/**
 * Describe-it-to-AI flow creation. The answer is a proposal: nothing is saved until the
 * organiser uses it, and then the normal draft save applies.
 */
export function AiWizard({
  campaignId,
  onUse,
  onBack,
}: {
  campaignId: string;
  onUse: (graph: FlowGraph) => void;
  onBack: () => void;
}) {
  const generate = useGenerateFlow(campaignId);
  const [brief, setBrief] = useState("");
  const [result, setResult] = useState<AiFlowResult | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});

  const run = (withAnswers: boolean) => {
    const questions = result?.kind === "questions" ? result.questions : [];
    generate.mutate(
      {
        brief: brief.trim(),
        ...(withAnswers && {
          answers: questions.map((q) => ({
            question: q.question,
            answer: (answers[q.id] ?? "").trim(),
          })),
        }),
      },
      { onSuccess: setResult },
    );
  };

  const busy = generate.isPending;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={onBack}
          aria-label="Back to starting points"
          disabled={busy}
        >
          <ArrowLeft />
        </Button>
        <h2 className="flex items-center gap-1.5 text-lg font-semibold">
          <Sparkles className="size-4 text-violet" /> Describe the journey
        </h2>
      </div>

      {busy ? (
        <div
          className="flex items-center gap-2 rounded-xl border bg-muted/40 p-4 text-sm"
          role="status"
        >
          <Loader2 className="size-4 animate-spin" /> Drafting the journey… this can take up to a
          minute.
        </div>
      ) : result?.kind === "proposal" ? (
        <div className="space-y-3">
          <p className="text-sm">{result.summary}</p>
          <div className="max-h-56 overflow-y-auto rounded-xl border p-3">
            <StepList graph={result.graph} />
          </div>
          <ProposalIssues issues={result.issues} />
          <p className="text-[11px] text-muted-foreground">
            AI drafts can be wrong. Check each step before publishing; nothing goes live until you
            publish.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => onUse(result.graph)}>Use this draft</Button>
            <Button variant="outline" onClick={() => setResult(null)}>
              Change the description
            </Button>
          </div>
        </div>
      ) : result?.kind === "questions" ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(true);
          }}
        >
          <p className="text-sm text-muted-foreground">A few details first:</p>
          {result.questions.map((q) => (
            <div key={q.id} className="space-y-1.5">
              <Label htmlFor={`ai-q-${q.id}`}>{q.question}</Label>
              <Input
                id={`ai-q-${q.id}`}
                value={answers[q.id] ?? ""}
                maxLength={500}
                onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
              />
            </div>
          ))}
          <div className="flex gap-2">
            <Button type="submit">Build the journey</Button>
            <Button type="button" variant="ghost" onClick={() => setResult(null)}>
              Back
            </Button>
          </div>
        </form>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (brief.trim().length >= 3) run(false);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="ai-brief">What should happen to people who join this campaign?</Label>
            <Textarea
              id="ai-brief"
              value={brief}
              maxLength={AI_TEXT_MAX}
              rows={5}
              placeholder="For example: visitors check in at 3 shops during the festival and get 100 points."
              onChange={(e) => setBrief(e.target.value)}
            />
            <p className="text-right text-[11px] text-muted-foreground">
              {brief.length}/{AI_TEXT_MAX}
            </p>
          </div>
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Or start from an idea:</p>
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                className="block w-full rounded-lg border px-3 py-2 text-left text-xs hover:border-violet hover:bg-violet-soft/40"
                onClick={() => setBrief(ex)}
              >
                {ex}
              </button>
            ))}
          </div>
          {generate.isError && (
            <p className="text-xs text-destructive" role="alert">
              {aiErrorMessage(generate.error)}
            </p>
          )}
          <p className="text-[11px] text-muted-foreground">
            Only your description and the campaign’s name, type and dates are sent to the AI
            service. No customer data is shared.
          </p>
          <Button type="submit" disabled={brief.trim().length < 3}>
            <Sparkles /> Draft the journey
          </Button>
        </form>
      )}
    </div>
  );
}
