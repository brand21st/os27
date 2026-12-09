"use client";

import { diffGraphs, type FlowGraph } from "@engage/flows";
import { Loader2, Sparkles, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { type AiFlowResult, useEditFlowWithAi } from "@/lib/dashboard/flow-queries";
import { AI_TEXT_MAX, aiErrorMessage, DiffList, ProposalIssues } from "./ai-shared";

const SUGGESTIONS = [
  "Give up on the hunt after 48 hours and end the journey",
  "Add a 50 point bonus for people who visit 5 shops",
  "Tag everyone who finishes as festival-finisher",
];

interface Exchange {
  instruction: string;
  /** The canvas graph the request was made against. */
  base: FlowGraph;
  result: AiFlowResult;
}

/** Ask for a change in plain words, review the diff, then apply it as one undoable edit. */
export function AiAssistant({
  campaignId,
  graph,
  readOnly,
  onApply,
  onClose,
  seed,
}: {
  campaignId: string;
  graph: FlowGraph;
  readOnly: boolean;
  onApply: (graph: FlowGraph) => void;
  onClose: () => void;
  /** A recommendation being applied: its change is prefilled for review. */
  seed?: { title: string; instruction: string };
}) {
  const edit = useEditFlowWithAi(campaignId);
  const [instruction, setInstruction] = useState(seed?.instruction ?? "");
  const [exchange, setExchange] = useState<Exchange | null>(null);

  const ask = () => {
    const text = instruction.trim();
    if (text.length < 3) return;
    const base = graph;
    edit.mutate(
      { instruction: text, graph: base },
      { onSuccess: (result) => setExchange({ instruction: text, base, result }) },
    );
  };

  const result = exchange?.result;
  // Applying replaces the canvas, so it must still be the graph the proposal was made from.
  const canvasMoved = !!exchange && !diffGraphs(exchange.base, graph).empty;

  return (
    <aside
      className="flex h-full w-80 shrink-0 flex-col border-l bg-card"
      aria-label="AI assistant"
    >
      <div className="flex items-center gap-2 border-b p-4">
        <Sparkles className="size-4 text-violet" />
        <p className="flex-1 text-sm font-semibold">AI assistant</p>
        <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label="Close AI assistant">
          <X />
        </Button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {seed && !exchange && (
          <p className="rounded-xl border border-violet/40 bg-violet-soft/40 px-3 py-2 text-xs">
            <span className="font-medium">Recommendation:</span> {seed.title}. The suggested change
            is below: ask, review what would change, then apply. It’s saved as a draft; nothing goes
            live until you publish.
          </p>
        )}
        {exchange && (
          <div className="space-y-2">
            <p className="ml-6 rounded-xl bg-violet-soft/60 px-3 py-2 text-xs">
              {exchange.instruction}
            </p>
            {result?.kind === "questions" ? (
              <div className="rounded-xl border px-3 py-2 text-xs">
                <p className="mb-1 font-medium">I need a bit more detail:</p>
                <ul className="list-disc space-y-0.5 pl-4">
                  {result.questions.map((q) => (
                    <li key={q.id}>{q.question}</li>
                  ))}
                </ul>
              </div>
            ) : result?.kind === "proposal" ? (
              <div className="space-y-2 rounded-xl border px-3 py-2">
                <p className="text-xs">{result.summary}</p>
                {result.diff && <DiffList diff={result.diff} />}
                <ProposalIssues issues={result.issues} />
                {canvasMoved && (
                  <p className="text-[11px] text-amber-700">
                    You changed the flow after asking. Ask again so the change builds on your edits.
                  </p>
                )}
                <div className="flex gap-2 pt-1">
                  <Button
                    size="sm"
                    disabled={readOnly || canvasMoved || !!result.diff?.empty}
                    onClick={() => {
                      onApply(result.graph);
                      setExchange(null);
                      setInstruction("");
                    }}
                  >
                    Apply
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setExchange(null)}>
                    Discard
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        )}

        {edit.isPending && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
            <Loader2 className="size-3.5 animate-spin" /> Working on it…
          </p>
        )}
        {edit.isError && (
          <p className="text-xs text-destructive" role="alert">
            {aiErrorMessage(edit.error)}
          </p>
        )}

        {!exchange && !edit.isPending && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Describe a change, for example:</p>
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                className="block w-full rounded-lg border px-2.5 py-1.5 text-left text-xs hover:border-violet hover:bg-violet-soft/40"
                onClick={() => setInstruction(s)}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      <form
        className="space-y-2 border-t p-3"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <Textarea
          value={instruction}
          rows={3}
          maxLength={AI_TEXT_MAX}
          disabled={readOnly || edit.isPending}
          placeholder="What should change?"
          aria-label="Change to make"
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              ask();
            }
          }}
        />
        <div className="flex items-center justify-between">
          <p className="text-[10px] text-muted-foreground">
            Sends the flow and your words, never customer data.
          </p>
          <Button
            size="sm"
            type="submit"
            disabled={readOnly || edit.isPending || instruction.trim().length < 3}
          >
            Ask
          </Button>
        </div>
      </form>
    </aside>
  );
}
