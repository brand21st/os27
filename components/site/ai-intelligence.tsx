"use client";

import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Sparkles,
  ArrowUp,
  Check,
  PieChart,
  TrendingUp,
  SlidersHorizontal,
  Compass,
  Wand2,
  FlaskConical,
} from "lucide-react";
import { Container, Section, SectionHeader, DemoTag } from "./primitives";
import { recommendations, segments } from "@/lib/demo-data";
import { cn } from "@/lib/utils";

type Msg = { role: "user" | "ai"; text: string; card?: { title: string; points: string[] } };

const prompts: { q: string; a: Msg }[] = [
  {
    q: "What should I run this weekend?",
    a: {
      role: "ai",
      text: "Customers who participated in your weekend campaign are more likely to return with a personalised offer. I'd target last weekend's participants with a return reward.",
      card: {
        title: "Suggested campaign: Weekend return offer",
        points: ["Audience: 1,126 past participants", "Offer: free dessert on 2nd visit", "Send: Friday 5 pm via WhatsApp"],
      },
    },
  },
  {
    q: "How is my QR campaign doing?",
    a: {
      role: "ai",
      text: "Your QR campaign is generating high engagement, but checkout conversions need improvement. Most people drop off at the redemption step.",
      card: {
        title: "Suggested experiment",
        points: ["Variant B: one-tap redemption", "Split: 50 / 50 for 7 days", "Goal: checkout conversion"],
      },
    },
  },
  {
    q: "Who should I win back?",
    a: {
      role: "ai",
      text: "Consider launching a reward campaign for customers who haven't returned in 30 days. They responded well to coupons in the past.",
      card: {
        title: "Win-back segment",
        points: ["412 customers inactive for 30+ days", "Best channel: WhatsApp", "Offer: 20% off, expires in 7 days"],
      },
    },
  },
];

const capabilities = [
  { icon: PieChart, title: "Customer segmentation", body: "Groups customers by behaviour, value and interests — automatically." },
  { icon: TrendingUp, title: "Predictive analytics", body: "Spots who is likely to return, churn or respond to an offer." },
  { icon: SlidersHorizontal, title: "Campaign optimisation", body: "Flags what's underperforming and suggests how to fix it." },
  { icon: Compass, title: "Next-best-action", body: "Tells you the single most valuable thing to do next." },
  { icon: Wand2, title: "Personalised suggestions", body: "Drafts offers and messages tailored to each segment." },
  { icon: FlaskConical, title: "Automated experiments", body: "Runs A/B tests for you and rolls out the winner." },
];

function Chat() {
  const reduce = useReducedMotion();
  const [msgs, setMsgs] = React.useState<Msg[]>([
    { role: "ai", text: "Hi! I've reviewed this week's campaigns and customer activity. Ask me anything, or pick a question below." },
  ]);
  const [thinking, setThinking] = React.useState(false);
  const [asked, setAsked] = React.useState<number[]>([]);
  const listRef = React.useRef<HTMLDivElement>(null);
  const timer = React.useRef<number | null>(null);

  React.useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);

  React.useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }, [msgs, thinking, reduce]);

  const ask = (i: number) => {
    if (thinking) return;
    setAsked((a) => [...a, i]);
    setMsgs((m) => [...m, { role: "user", text: prompts[i].q }]);
    setThinking(true);
    timer.current = window.setTimeout(() => {
      setMsgs((m) => [...m, prompts[i].a]);
      setThinking(false);
    }, reduce ? 0 : 1100);
  };

  const remaining = prompts.map((p, i) => ({ ...p, i })).filter((p) => !asked.includes(p.i));

  return (
    <div className="flex h-[560px] flex-col overflow-hidden rounded-3xl border border-white/10 bg-[#0b0b0e]">
      <div className="flex items-center gap-3 border-b border-white/8 px-5 py-4">
        <span className="flex size-8 items-center justify-center rounded-full bg-violet">
          <Sparkles className="size-4 text-white" aria-hidden />
        </span>
        <div>
          <p className="text-sm font-medium">Growth assistant</p>
          <p className="text-xs text-paper/45">Analysing 14 campaigns · 9,384 customers</p>
        </div>
        <DemoTag className="ml-auto">Demo conversation</DemoTag>
      </div>

      <div ref={listRef} className="flex-1 space-y-4 overflow-y-auto px-5 py-5" aria-live="polite">
        <AnimatePresence initial={false}>
          {msgs.map((m, i) => (
            <motion.div
              key={i}
              initial={reduce ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}
            >
              <div
                className={cn(
                  "max-w-[88%] text-sm leading-relaxed",
                  m.role === "user"
                    ? "rounded-2xl rounded-br-sm bg-violet px-4 py-2.5 text-white"
                    : "text-paper/85",
                )}
              >
                <p>{m.text}</p>
                {m.card && (
                  <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] p-3.5">
                    <p className="text-[13px] font-medium text-paper">{m.card.title}</p>
                    <ul className="mt-2 space-y-1.5">
                      {m.card.points.map((p) => (
                        <li key={p} className="flex items-start gap-2 text-xs text-paper/60">
                          <Check className="mt-0.5 size-3 shrink-0 text-violet" aria-hidden /> {p}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
        {thinking && (
          <div className="flex items-center gap-1.5 text-paper/50" aria-label="Assistant is thinking">
            {[0, 1, 2].map((d) => (
              <span
                key={d}
                className="size-1.5 animate-bounce rounded-full bg-violet"
                style={{ animationDelay: `${d * 120}ms` }}
              />
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-white/8 p-4">
        {remaining.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {remaining.map((p) => (
              <button
                key={p.i}
                type="button"
                onClick={() => ask(p.i)}
                disabled={thinking}
                className="rounded-full border border-white/12 px-3 py-1.5 text-xs text-paper/75 transition-colors hover:border-violet hover:text-paper disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-violet"
              >
                {p.q}
              </button>
            ))}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setAsked([]);
              setMsgs((m) => m.slice(0, 1));
            }}
            className="text-xs text-paper/60 underline-offset-4 hover:text-paper hover:underline"
          >
            Restart conversation
          </button>
        )}
        <div className="mt-3 flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] py-1.5 pl-4 pr-1.5 text-sm text-paper/35" aria-hidden>
          Ask about your customers, campaigns or growth…
          <span className="ml-auto flex size-7 items-center justify-center rounded-full bg-white/10">
            <ArrowUp className="size-3.5" />
          </span>
        </div>
      </div>
    </div>
  );
}

function Recommendations() {
  const [applied, setApplied] = React.useState<number[]>([]);
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-3xl border border-white/10 bg-[#0b0b0e] p-5">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">Growth recommendations</p>
          <DemoTag />
        </div>
        <ul className="mt-4 space-y-3">
          {recommendations.map((r, i) => {
            const done = applied.includes(i);
            return (
              <li key={r.title} className="rounded-2xl border border-white/8 p-4">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{r.title}</p>
                    <p className="mt-1 text-xs leading-relaxed text-paper/50">{r.body}</p>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-[11px]",
                      r.impact === "High" ? "bg-violet/20 text-[#c9bdff]" : "bg-white/8 text-paper/60",
                    )}
                  >
                    {r.impact} impact
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setApplied((a) => (done ? a.filter((x) => x !== i) : [...a, i]))}
                  aria-pressed={done}
                  className={cn(
                    "mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-violet",
                    done ? "bg-white/8 text-paper/70" : "bg-paper text-ink hover:bg-white",
                  )}
                >
                  {done ? (
                    <>
                      <Check className="size-3.5" aria-hidden /> Added to plan
                    </>
                  ) : (
                    r.action
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="rounded-3xl border border-white/10 bg-[#0b0b0e] p-5">
        <p className="text-sm font-medium">Customer segments</p>
        <div className="mt-4 flex h-2.5 overflow-hidden rounded-full">
          {segments.map((s, i) => (
            <span
              key={s.name}
              style={{ width: `${s.share}%`, background: ["#7B61FF", "#a594ff", "#4b3aa8", "#f5f5f3"][i], opacity: i === 3 ? 0.35 : 1 }}
            />
          ))}
        </div>
        <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
          {segments.map((s, i) => (
            <li key={s.name} className="flex items-center gap-2 text-paper/60">
              <span className="size-2 rounded-full" style={{ background: ["#7B61FF", "#a594ff", "#4b3aa8", "rgb(245 245 243 / 0.35)"][i] }} />
              {s.name}
              <span className="tabular ml-auto text-paper">{s.share}%</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function AiIntelligence() {
  return (
    <Section id="ai" dark labelledBy="ai-title" className="overflow-hidden">
      <div aria-hidden className="violet-glow pointer-events-none absolute inset-x-0 top-0 h-[600px]" />
      <Container className="relative">
        <SectionHeader
          id="ai-title"
          title="Meet the intelligence behind your growth."
          description="Engage OS doesn't just report numbers. It reads your campaigns and customers, then tells you what to do next — and can do it for you."
        />

        <div className="mt-16 grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <Chat />
          <Recommendations />
        </div>

        <ul className="mt-16 grid gap-px overflow-hidden rounded-3xl border border-white/10 bg-white/10 sm:grid-cols-2 lg:grid-cols-3">
          {capabilities.map((c) => (
            <li key={c.title} className="bg-ink p-6 sm:p-7">
              <c.icon className="size-5 text-violet" strokeWidth={1.75} aria-hidden />
              <h3 className="mt-4 font-medium tracking-tight">{c.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-paper/55">{c.body}</p>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}
