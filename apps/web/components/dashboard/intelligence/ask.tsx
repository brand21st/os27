"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, CircleHelp, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { AssistantAnswer } from "@/lib/dashboard/contracts";
import { SUGGESTED_QUESTIONS } from "@/lib/dashboard/demo-intelligence";
import { formatDate } from "@/lib/dashboard/format";
import { useAnswers, useAsk, useSendProposal } from "@/lib/dashboard/intelligence-queries";
import { cn } from "@/lib/utils";
import { QueryErrorState } from "../states";
import { PRIORITY, RefChip } from "./shared";

function Question({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-3.5 py-2 text-sm text-primary-foreground">
        {text}
      </p>
    </div>
  );
}

function Answer({ a }: { a: AssistantAnswer }) {
  const send = useSendProposal();
  const can = useCanWrite("intelligence");
  return (
    <div className="flex gap-3">
      <span
        className={cn(
          "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full",
          a.unanswered ? "bg-muted text-muted-foreground" : "bg-accent text-accent-foreground",
        )}
        aria-hidden
      >
        {a.unanswered ? <CircleHelp className="size-4" /> : <Sparkles className="size-4" />}
      </span>
      <div className="min-w-0 flex-1 space-y-3">
        <p className="text-xs text-muted-foreground">
          {a.scope}
          {a.wording === "ai" && " · Worded by AI from the figures below"}
        </p>
        <div className="space-y-2 text-sm leading-relaxed">
          {a.paragraphs.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        {a.references.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Based on</p>
            <div className="flex flex-wrap gap-1.5">
              {a.references.map((r) => (
                <RefChip key={r.label} r={r} />
              ))}
            </div>
          </div>
        )}
        {a.proposal && (
          <div className="rounded-lg border border-dashed p-3">
            <p className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium">Suggested campaign</span>
              <span className={PRIORITY[a.proposal.priority].tone}>
                {PRIORITY[a.proposal.priority].label}
              </span>
            </p>
            <p className="mt-1 text-sm">{a.proposal.suggestedAction}</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {a.recommendationId ? (
                <>
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
                    <Check className="size-3.5" />{" "}
                    {a.alreadyOpen ? "Already in Opportunities" : "Sent for approval"}
                  </span>
                  <Link
                    href="/dashboard/intelligence?view=opportunities"
                    className="text-xs font-medium text-primary hover:underline"
                  >
                    View in Opportunities
                  </Link>
                </>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!can.allowed || send.isPending}
                    title={can.reason}
                    onClick={() => send.mutate(a.id)}
                  >
                    <Send /> {send.isPending ? "Sending…" : "Send for approval"}
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    Nothing runs until someone approves it and publishes a campaign.
                  </span>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function AskView() {
  const { data, error, isPending, refetch } = useAnswers();
  const ask = useAsk();
  const can = useCanWrite("intelligence");
  const [text, setText] = useState("");
  const [asking, setAsking] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const thread = [...(data ?? [])].reverse();

  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [thread.length, asking]);

  const submit = (q: string) => {
    const question = q.trim();
    if (!question || ask.isPending) return;
    setAsking(question);
    setText("");
    ask.mutate(question, {
      onSettled: () => setAsking(null),
      onError: () => setText(question),
    });
  };

  return (
    <div className="flex min-h-[32rem] flex-col rounded-lg border bg-card">
      <div className="flex-1 space-y-6 p-4 sm:p-5">
        {isPending ? (
          <Skeleton className="h-24" />
        ) : error ? (
          <QueryErrorState
            error={error}
            endpoint="GET /api/v1/intelligence/answers"
            onRetry={() => refetch()}
            className="py-10"
          />
        ) : thread.length === 0 && !asking ? (
          <div className="mx-auto max-w-md space-y-4 py-8 text-center">
            <span className="mx-auto grid size-10 place-items-center rounded-full bg-accent text-accent-foreground">
              <Sparkles className="size-5" />
            </span>
            <div className="space-y-1">
              <h2 className="font-medium">Ask about your business</h2>
              <p className="text-sm text-muted-foreground">
                Answers use only the figures you’re allowed to see, cite each one, and never include
                customer names or contact details.
              </p>
            </div>
            <ul className="flex flex-col gap-2">
              {SUGGESTED_QUESTIONS.map((q) => (
                <li key={q}>
                  <button
                    type="button"
                    disabled={!can.allowed}
                    title={can.reason}
                    onClick={() => submit(q)}
                    className="w-full rounded-lg border px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
                  >
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            {thread.map((a, i) => (
              <div key={a.id} className="space-y-3">
                {(i === 0 || thread[i - 1].askedAt.slice(0, 10) !== a.askedAt.slice(0, 10)) && (
                  <p className="text-center text-xs text-muted-foreground">
                    {formatDate(a.askedAt)}
                  </p>
                )}
                <Question text={a.question} />
                <Answer a={a} />
              </div>
            ))}
            {asking && (
              <div className="space-y-3" aria-live="polite">
                <Question text={asking} />
                <div className="flex gap-3">
                  <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground">
                    <Sparkles className="size-4 animate-pulse" />
                  </span>
                  <div className="flex-1 space-y-2">
                    <p className="text-xs text-muted-foreground">Looking at your figures…</p>
                    <Skeleton className="h-3.5 w-4/5" />
                    <Skeleton className="h-3.5 w-3/5" />
                  </div>
                </div>
              </div>
            )}
          </>
        )}
        <div ref={end} />
      </div>
      <form
        className="border-t p-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
      >
        <label htmlFor="ask-input" className="sr-only">
          Your question
        </label>
        <div className="flex items-end gap-2">
          <Textarea
            id="ask-input"
            rows={1}
            maxLength={500}
            value={text}
            disabled={!can.allowed}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit(text);
              }
            }}
            placeholder={
              can.allowed
                ? "Ask about customers, campaigns, locations or rewards…"
                : "The assistant isn’t available yet"
            }
            className="max-h-40 min-h-10 resize-none"
          />
          <Button
            type="submit"
            size="icon"
            aria-label="Ask"
            disabled={!can.allowed || !text.trim() || ask.isPending}
            title={can.reason}
          >
            <ArrowUp />
          </Button>
        </div>
        {!can.allowed && <p className="mt-1.5 text-xs text-muted-foreground">{can.reason}</p>}
      </form>
    </div>
  );
}
