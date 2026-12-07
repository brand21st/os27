"use client";

import * as React from "react";
import { motion, useInView, useReducedMotion } from "motion/react";
import { Megaphone, MousePointerClick, HeartHandshake, Share2, type LucideIcon } from "lucide-react";
import { Container, Section, SectionHeader } from "./primitives";
import { AnimatedNumber, Reveal } from "./motion";
import { cn } from "@/lib/utils";

type LeverKey = "acquire" | "convert" | "retain" | "advocate";

const levers: { key: LeverKey; icon: LucideIcon; title: string; body: string; how: string }[] = [
  {
    key: "acquire",
    icon: Megaphone,
    title: "Acquire",
    body: "Bring new people in through QR campaigns, contests and social posts.",
    how: "Scan-to-win campaigns, social follow rewards",
  },
  {
    key: "convert",
    icon: MousePointerClick,
    title: "Convert",
    body: "Turn first scans into first purchases with instant, tested offers.",
    how: "One-tap sign-up, A/B-tested welcome offers",
  },
  {
    key: "retain",
    icon: HeartHandshake,
    title: "Retain",
    body: "Bring customers back with points, streaks and well-timed messages.",
    how: "Loyalty points, win-back automations",
  },
  {
    key: "advocate",
    icon: Share2,
    title: "Advocate",
    body: "Reward customers for reviews and referrals, so growth feeds itself.",
    how: "Referral rewards, review requests",
  },
];

const MONTHS = 12;

// A deliberately simple model: active customers each month =
// kept from last month + new customers + referrals.
function simulate(on: Set<LeverKey>) {
  const acquire = 100 * (on.has("acquire") ? 1.4 : 1) * (on.has("convert") ? 1.25 : 1);
  const retain = on.has("retain") ? 0.8 : 0.6;
  const refer = on.has("advocate") ? 0.06 : 0;
  const out = [0];
  for (let m = 1; m <= MONTHS; m++) {
    const prev = out[m - 1];
    out.push(prev * retain + acquire + prev * refer);
  }
  return out;
}

const all = new Set<LeverKey>(["acquire", "convert", "retain", "advocate"]);
const yMax = Math.ceil(Math.max(...simulate(all)) / 100) * 100;

const W = 600;
const H = 260;
const PAD = { l: 8, r: 8, t: 16, b: 8 };

function toPath(values: number[], close = false) {
  const x = (i: number) => PAD.l + (i / MONTHS) * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - (v / yMax) * (H - PAD.t - PAD.b);
  const line = values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return close ? `${line} L${x(MONTHS).toFixed(1)},${H - PAD.b} L${x(0).toFixed(1)},${H - PAD.b} Z` : line;
}

export function Growth() {
  const reduce = useReducedMotion();
  const chartRef = React.useRef<HTMLDivElement>(null);
  const inView = useInView(chartRef, { once: true, amount: 0.4 });
  const [on, setOn] = React.useState<Set<LeverKey>>(new Set(["acquire", "retain"]));

  const baseline = React.useMemo(() => simulate(new Set()), []);
  const current = React.useMemo(() => simulate(on), [on]);
  const end = Math.round(current[MONTHS]);
  const endBase = Math.round(baseline[MONTHS]);
  const multiple = end / endBase;

  const toggle = (k: LeverKey) =>
    setOn((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const draw = reduce ? { duration: 0 } : { duration: 1.6, ease: [0.22, 1, 0.36, 1] as const };
  const morph = reduce ? { duration: 0 } : { type: "spring" as const, stiffness: 90, damping: 18 };

  return (
    <Section id="growth" tone="white" labelledBy="growth-title">
      <Container>
        <SectionHeader
          id="growth-title"
          title="Growth that compounds."
          description="One-off campaigns spike and fade. When acquisition, conversion, retention and referrals work together, every month starts from a bigger base."
        />

        <div className="mt-14 grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]">
          <ol className="space-y-3" aria-label="Growth levers">
            {levers.map((l, i) => {
              const active = on.has(l.key);
              return (
                <Reveal as="li" key={l.key} delay={i * 0.06}>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={active}
                    onClick={() => toggle(l.key)}
                    className={cn(
                      "relative flex w-full items-start gap-4 overflow-hidden rounded-2xl border p-5 text-left transition-colors duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet",
                      active ? "border-violet/40 bg-violet-soft" : "border-rule bg-paper hover:border-ink/20",
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-10 shrink-0 items-center justify-center rounded-xl transition-colors duration-300",
                        active ? "bg-violet text-white" : "bg-white text-ink/60",
                      )}
                    >
                      <l.icon className="size-[18px]" strokeWidth={1.75} aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-3">
                        <span className="font-medium tracking-tight">
                          <span className="mr-2 text-graphite tabular">{i + 1}</span>
                          {l.title}
                        </span>
                        <span className={cn("text-xs", active ? "text-violet-deep" : "text-graphite")}>
                          {active ? "On" : "Off"}
                        </span>
                      </span>
                      <span className="mt-1 block text-sm leading-relaxed text-graphite">{l.body}</span>
                      <span className="mt-2 block text-xs text-ink/55">{l.how}</span>
                    </span>
                  </button>
                </Reveal>
              );
            })}
          </ol>

          <Reveal delay={0.1}>
            <div
              ref={chartRef}
              className="flex h-full flex-col rounded-3xl border border-rule bg-white p-6 shadow-[0_30px_80px_-50px_rgb(0_0_0/0.35)] sm:p-8"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-sm text-graphite">Active customers after 12 months</p>
                  <p className="mt-1 text-4xl font-semibold tracking-tight">
                    <AnimatedNumber value={end} />
                  </p>
                  <p className="mt-1 text-sm text-violet-deep">
                    <AnimatedNumber value={multiple} decimals={1} suffix="×" /> the one-off baseline
                  </p>
                </div>
                <span className="rounded-full bg-paper px-3 py-1 text-xs text-graphite">Illustrative</span>
              </div>

              <div className="relative mt-6 flex-1">
                <svg
                  viewBox={`0 0 ${W} ${H}`}
                  className="h-auto w-full overflow-visible"
                  role="img"
                  aria-label={`Illustrative chart: with the selected levers, active customers reach ${end} after 12 months compared with ${endBase} for one-off campaigns.`}
                >
                  <defs>
                    <linearGradient id="growth-fill" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="#7B61FF" stopOpacity="0.28" />
                      <stop offset="100%" stopColor="#7B61FF" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  {[0.25, 0.5, 0.75, 1].map((f) => (
                    <line
                      key={f}
                      x1={PAD.l}
                      x2={W - PAD.r}
                      y1={H - PAD.b - f * (H - PAD.t - PAD.b)}
                      y2={H - PAD.b - f * (H - PAD.t - PAD.b)}
                      stroke="#E3E3DF"
                      strokeDasharray="3 5"
                    />
                  ))}
                  <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke="#E3E3DF" />

                  <motion.path
                    fill="url(#growth-fill)"
                    initial={{ opacity: 0, d: toPath(current, true) }}
                    animate={{ opacity: inView ? 1 : 0, d: toPath(current, true) }}
                    transition={{ opacity: { ...draw, delay: reduce ? 0 : 0.6 }, d: morph }}
                  />
                  <motion.path
                    d={toPath(baseline)}
                    fill="none"
                    stroke="#6E6E73"
                    strokeWidth={2}
                    strokeDasharray="6 6"
                    initial={{ opacity: reduce ? 1 : 0 }}
                    animate={{ opacity: inView ? 1 : 0 }}
                    transition={draw}
                  />
                  <motion.path
                    fill="none"
                    stroke="#7B61FF"
                    strokeWidth={3}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    initial={{ pathLength: reduce ? 1 : 0, d: toPath(current) }}
                    animate={{ pathLength: inView ? 1 : 0, d: toPath(current) }}
                    transition={{ pathLength: draw, d: morph }}
                  />
                </svg>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-graphite">
                <span className="flex items-center gap-4">
                  <span className="flex items-center gap-1.5">
                    <span className="h-0.5 w-5 rounded bg-violet" aria-hidden />
                    With selected levers
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-0 w-5 border-t-2 border-dashed border-graphite" aria-hidden />
                    One-off campaigns
                  </span>
                </span>
                <span>Month 0 → 12</span>
              </div>

              <p className="mt-5 border-t border-rule pt-4 text-xs leading-relaxed text-graphite">
                A simplified model with example numbers, not a forecast. Switch the levers on and off to
                see how each one changes the curve.
              </p>
            </div>
          </Reveal>
        </div>
      </Container>
    </Section>
  );
}
