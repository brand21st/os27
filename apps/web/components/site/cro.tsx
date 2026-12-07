"use client";

import * as React from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  MousePointerClick,
  Gift,
  DoorOpen,
  Users,
  Clock,
  FlaskConical,
  Check,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";
import { Container, Section, SectionHeader } from "./primitives";
import { AnimatedNumber, Reveal, Stagger, StaggerItem } from "./motion";
import { cn } from "@/lib/utils";

type Stage = "join" | "redeem" | "return";

type Lever = {
  key: string;
  icon: LucideIcon;
  title: string;
  body: string;
  stage: Stage;
  uplift: number; // relative uplift on that stage, an assumption for the model
};

const levers: Lever[] = [
  { key: "one-tap", icon: MousePointerClick, title: "One-tap sign-up", body: "Join with a phone number. No forms, no app download.", stage: "join", uplift: 0.15 },
  { key: "proof", icon: Users, title: "Live social proof", body: "Show how many people joined today to build trust.", stage: "join", uplift: 0.08 },
  { key: "exit", icon: DoorOpen, title: "Smart exit offer", body: "Catch people about to leave with a last-chance reward.", stage: "join", uplift: 0.06 },
  { key: "instant", icon: Gift, title: "Instant first reward", body: "Give value on the first scan so people redeem straight away.", stage: "redeem", uplift: 0.12 },
  { key: "ab", icon: FlaskConical, title: "A/B-tested offers", body: "Automatically roll out the offer that converts best.", stage: "redeem", uplift: 0.1 },
  { key: "followup", icon: Clock, title: "24-hour follow-up", body: "A personalised message while the visit is still fresh.", stage: "return", uplift: 0.2 },
];

// Baseline funnel rates for the illustrative model.
const base = { join: 0.42, redeem: 0.34, return: 0.24 };

function useFunnel(visitors: number, on: Set<string>) {
  const rate = (stage: Stage) =>
    Math.min(
      0.95,
      base[stage] *
        levers.filter((l) => l.stage === stage && on.has(l.key)).reduce((m, l) => m * (1 + l.uplift), 1),
    );
  const joined = visitors * rate("join");
  const redeemed = joined * rate("redeem");
  const returned = redeemed * rate("return");
  return { joined, redeemed, returned, conv: redeemed / visitors };
}

export function Cro() {
  const reduce = useReducedMotion();
  const [visitors, setVisitors] = React.useState(5000);
  const [on, setOn] = React.useState<Set<string>>(new Set(["one-tap", "instant"]));

  const now = useFunnel(visitors, on);
  const before = useFunnel(visitors, new Set());
  const extraCustomers = Math.round(now.redeemed - before.redeemed);
  const extraReturns = Math.round(now.returned - before.returned);

  const toggle = (k: string) =>
    setOn((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const bars = [
    { label: "Visitors who scan", value: visitors, base: visitors },
    { label: "Join the campaign", value: now.joined, base: before.joined },
    { label: "Become customers", value: now.redeemed, base: before.redeemed },
    { label: "Come back again", value: now.returned, base: before.returned },
  ];

  return (
    <Section id="cro" labelledBy="cro-title">
      <Container>
        <SectionHeader
          id="cro-title"
          title="Turn more visitors into customers."
          description="Conversion rate optimisation is built into every campaign. Switch on the levers below and see how small improvements at each step add up."
        />

        <div className="mt-14 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <Stagger as="ul" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {levers.map((l) => {
              const active = on.has(l.key);
              return (
                <StaggerItem as="li" key={l.key}>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={active}
                    onClick={() => toggle(l.key)}
                    className={cn(
                      "group flex h-full w-full flex-col rounded-2xl border bg-white p-5 text-left transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet",
                      active
                        ? "border-violet shadow-[0_16px_40px_-24px_rgb(123_97_255/0.7)]"
                        : "border-rule hover:border-ink/20",
                    )}
                  >
                    <span className="flex w-full items-center justify-between">
                      <span
                        className={cn(
                          "flex size-9 items-center justify-center rounded-xl transition-colors",
                          active ? "bg-violet text-white" : "bg-paper text-ink/70",
                        )}
                      >
                        <l.icon className="size-4" strokeWidth={1.75} aria-hidden />
                      </span>
                      <span
                        aria-hidden
                        className={cn(
                          "flex h-5 w-9 items-center rounded-full p-0.5 transition-colors",
                          active ? "justify-end bg-violet" : "justify-start bg-ink/15",
                        )}
                      >
                        <motion.span layout className="size-4 rounded-full bg-white shadow-sm" />
                      </span>
                    </span>
                    <span className="mt-4 font-medium tracking-tight">{l.title}</span>
                    <span className="mt-1 text-sm leading-relaxed text-graphite">{l.body}</span>
                  </button>
                </StaggerItem>
              );
            })}
          </Stagger>

          <Reveal delay={0.1}>
            <div className="h-full rounded-3xl border border-rule bg-white p-6 shadow-[0_30px_80px_-50px_rgb(0_0_0/0.35)] sm:p-8">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <label htmlFor="cro-visitors" className="text-sm font-medium">
                    Monthly visitors who see your QR code
                  </label>
                  <p className="mt-1 text-3xl font-semibold tracking-tight">
                    <AnimatedNumber value={visitors} />
                  </p>
                </div>
                <span className="rounded-full bg-paper px-3 py-1 text-xs text-graphite">Illustrative model</span>
              </div>
              <input
                id="cro-visitors"
                type="range"
                min={500}
                max={50000}
                step={500}
                value={visitors}
                onChange={(e) => setVisitors(Number(e.target.value))}
                className="mt-4 w-full accent-[#7B61FF]"
              />

              <ol className="mt-8 space-y-4" aria-label="Conversion funnel">
                {bars.map((b, i) => {
                  const pct = (b.value / visitors) * 100;
                  const basePct = (b.base / visitors) * 100;
                  return (
                    <li key={b.label}>
                      <div className="flex items-baseline justify-between text-sm">
                        <span className="text-ink/75">{b.label}</span>
                        <span className="font-medium">
                          <AnimatedNumber value={Math.round(b.value)} />
                        </span>
                      </div>
                      <div className="relative mt-1.5 h-3 overflow-hidden rounded-full bg-paper">
                        {i > 0 && (
                          <span
                            className="absolute inset-y-0 left-0 rounded-full bg-ink/10"
                            style={{ width: `${basePct}%` }}
                            aria-hidden
                          />
                        )}
                        <motion.span
                          className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-violet to-[#a594ff]"
                          initial={false}
                          animate={{ width: `${pct}%` }}
                          transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 120, damping: 20 }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ol>

              <div className="mt-8 grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl bg-violet-soft p-4">
                  <p className="text-xs text-violet-deep">Visitor → customer</p>
                  <p className="mt-1 text-2xl font-semibold tracking-tight">
                    <AnimatedNumber value={now.conv * 100} decimals={1} suffix="%" />
                  </p>
                  <p className="text-xs text-ink/55">
                    was {(before.conv * 100).toFixed(1)}%
                  </p>
                </div>
                <div className="rounded-2xl bg-paper p-4">
                  <p className="text-xs text-graphite">Extra customers / month</p>
                  <p className="mt-1 flex items-center gap-1 text-2xl font-semibold tracking-tight">
                    <TrendingUp className="size-5 text-violet" aria-hidden />
                    <AnimatedNumber value={extraCustomers} prefix="+" />
                  </p>
                </div>
                <div className="rounded-2xl bg-paper p-4">
                  <p className="text-xs text-graphite">Extra repeat visits</p>
                  <p className="mt-1 text-2xl font-semibold tracking-tight">
                    <AnimatedNumber value={extraReturns} prefix="+" />
                  </p>
                </div>
              </div>

              <p className="mt-6 flex items-start gap-2 text-xs leading-relaxed text-graphite">
                <Check className="mt-0.5 size-3.5 shrink-0 text-violet" aria-hidden />
                Uses example baseline rates and assumed uplifts to show how the
                levers compound. It isn&apos;t a forecast — test your own numbers
                with built-in A/B experiments.
              </p>
            </div>
          </Reveal>
        </div>
      </Container>
    </Section>
  );
}
