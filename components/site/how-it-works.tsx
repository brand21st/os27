"use client";

import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  QrCode,
  Trophy,
  Gift,
  MessageCircle,
  Globe,
  Smartphone,
  Sparkles,
  Send,
  Check,
} from "lucide-react";
import { Container, Section, SectionHeader, DemoTag } from "./primitives";
import { cn } from "@/lib/utils";

const steps = [
  {
    n: "01",
    title: "Launch",
    body: "Create QR campaigns, contests, giveaways, reward programmes and digital experiences.",
  },
  {
    n: "02",
    title: "Engage",
    body: "Connect with customers through QR codes, landing pages, WhatsApp and online channels.",
  },
  {
    n: "03",
    title: "Understand",
    body: "Analyse customer behaviour, campaign performance, interests and conversion patterns.",
  },
  {
    n: "04",
    title: "Grow",
    body: "Use AI recommendations, automated campaigns, retargeting and personalised offers.",
  },
];

function LaunchPanel() {
  const types = [
    { icon: QrCode, label: "QR campaign" },
    { icon: Trophy, label: "Contest" },
    { icon: Gift, label: "Giveaway" },
    { icon: Sparkles, label: "Reward programme" },
  ];
  return (
    <div className="space-y-4">
      <p className="text-sm text-graphite">New campaign</p>
      <div className="grid grid-cols-2 gap-2">
        {types.map((t, i) => (
          <div
            key={t.label}
            className={cn(
              "flex items-center gap-2.5 rounded-xl border p-3 text-sm",
              i === 0 ? "border-violet bg-violet-soft text-ink" : "border-rule bg-white text-ink/70",
            )}
          >
            <t.icon className="size-4" strokeWidth={1.75} aria-hidden />
            {t.label}
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-rule bg-white p-4">
        <p className="text-xs text-graphite">Campaign name</p>
        <p className="mt-1 font-medium">Weekend Scan &amp; Win</p>
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          <span className="rounded-full bg-paper px-2.5 py-1">Sat–Sun</span>
          <span className="rounded-full bg-paper px-2.5 py-1">3 store locations</span>
          <span className="rounded-full bg-paper px-2.5 py-1">Reward: free dessert</span>
        </div>
      </div>
    </div>
  );
}

function EngagePanel() {
  const channels = [
    { icon: QrCode, label: "In-store QR", on: true },
    { icon: Globe, label: "Landing page", on: true },
    { icon: MessageCircle, label: "WhatsApp", on: true },
    { icon: Smartphone, label: "Social link", on: false },
  ];
  return (
    <div className="space-y-4">
      <p className="text-sm text-graphite">Channels</p>
      <ul className="divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-white">
        {channels.map((c) => (
          <li key={c.label} className="flex items-center gap-3 px-4 py-3 text-sm">
            <c.icon className="size-4 text-ink/60" strokeWidth={1.75} aria-hidden />
            {c.label}
            <span
              className={cn(
                "ml-auto flex h-5 w-9 items-center rounded-full p-0.5 transition-colors",
                c.on ? "justify-end bg-violet" : "bg-rule",
              )}
              aria-label={c.on ? "On" : "Off"}
            >
              <span className="size-4 rounded-full bg-white shadow-sm" />
            </span>
          </li>
        ))}
      </ul>
      <div className="rounded-xl bg-ink p-4 text-sm text-paper">
        <p className="text-xs text-paper/50">WhatsApp message preview</p>
        <p className="mt-2 leading-relaxed">
          Thanks for scanning, Priya! You&apos;ve earned 50 points. Show this at
          the counter for your free dessert.
        </p>
      </div>
    </div>
  );
}

function UnderstandPanel() {
  const rows = [
    { k: "Scanned", v: 100 },
    { k: "Joined", v: 60 },
    { k: "Redeemed", v: 23 },
    { k: "Returned", v: 9 },
  ];
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-graphite">Campaign funnel</p>
        <DemoTag />
      </div>
      <div className="space-y-3 rounded-xl border border-rule bg-white p-4">
        {rows.map((r) => (
          <div key={r.k} className="grid grid-cols-[80px_minmax(0,1fr)_40px] items-center gap-3 text-sm">
            <span className="text-ink/70">{r.k}</span>
            <span className="h-2 overflow-hidden rounded-full bg-paper">
              <span className="block h-full rounded-full bg-violet" style={{ width: `${r.v}%` }} />
            </span>
            <span className="tabular text-right text-graphite">{r.v}%</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-xl border border-rule bg-white p-3">
          <p className="text-xs text-graphite">Top interest</p>
          <p className="mt-1 font-medium">Desserts &amp; coffee</p>
        </div>
        <div className="rounded-xl border border-rule bg-white p-3">
          <p className="text-xs text-graphite">Busiest hour</p>
          <p className="mt-1 font-medium">Sat, 7–8 pm</p>
        </div>
      </div>
    </div>
  );
}

function GrowPanel() {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-graphite">AI recommendation</p>
        <DemoTag />
      </div>
      <div className="rounded-xl border border-violet/40 bg-violet-soft p-4">
        <p className="flex items-center gap-1.5 text-xs font-medium text-violet-deep">
          <Sparkles className="size-3.5" aria-hidden /> Suggested next step
        </p>
        <p className="mt-2 font-medium">
          Send a personalised return offer to 412 customers who joined last
          weekend but haven&apos;t visited since.
        </p>
      </div>
      <ul className="space-y-2 text-sm">
        {["Audience: joined, no visit in 7 days", "Offer: 15% off next visit", "Channel: WhatsApp, Thursday 6 pm"].map(
          (t) => (
            <li key={t} className="flex items-center gap-2.5 rounded-lg bg-white px-3 py-2.5 ring-1 ring-rule">
              <Check className="size-4 text-violet" aria-hidden /> {t}
            </li>
          ),
        )}
      </ul>
      <span className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-sm text-paper">
        <Send className="size-3.5" aria-hidden /> Schedule automation
      </span>
    </div>
  );
}

const panels = [LaunchPanel, EngagePanel, UnderstandPanel, GrowPanel];

export function HowItWorks() {
  const [active, setActive] = React.useState(0);
  const reduce = useReducedMotion();
  const Panel = panels[active];

  return (
    <Section id="platform" labelledBy="platform-title" className="border-t border-rule">
      <Container>
        <SectionHeader
          id="platform-title"
          title="One platform. Endless possibilities."
          description="Four connected stages take a customer from first scan to loyal regular — and every stage feeds the next."
        />

        <div className="mt-16 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-12">
          <div role="tablist" aria-label="How Engage OS works" aria-orientation="vertical" className="flex flex-col">
            {steps.map((s, i) => {
              const on = i === active;
              return (
                <button
                  key={s.n}
                  role="tab"
                  id={`how-tab-${i}`}
                  aria-selected={on}
                  aria-controls="how-panel"
                  tabIndex={on ? 0 : -1}
                  onClick={() => setActive(i)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
                      e.preventDefault();
                      const n = (i + 1) % steps.length;
                      setActive(n);
                      document.getElementById(`how-tab-${n}`)?.focus();
                    }
                    if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
                      e.preventDefault();
                      const n = (i + steps.length - 1) % steps.length;
                      setActive(n);
                      document.getElementById(`how-tab-${n}`)?.focus();
                    }
                  }}
                  className={cn(
                    "group relative grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 border-t border-rule py-6 text-left transition-colors last:border-b focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "absolute -top-px left-0 h-px bg-violet transition-all duration-500",
                      on ? "w-full" : "w-0",
                    )}
                  />
                  <span className={cn("tabular pt-1 text-sm transition-colors", on ? "text-violet" : "text-ink/35")}>
                    {s.n}
                  </span>
                  <span>
                    <span className={cn("block text-2xl font-semibold tracking-tight transition-colors sm:text-3xl", on ? "text-ink" : "text-ink/40 group-hover:text-ink/70")}>
                      {s.title}
                    </span>
                    <span
                      className={cn(
                        "grid transition-[grid-template-rows,opacity] duration-300",
                        on ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                      )}
                    >
                      <span className="overflow-hidden">
                        <span className="block max-w-md pt-2 text-[15px] leading-relaxed text-graphite">{s.body}</span>
                      </span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <div
            id="how-panel"
            role="tabpanel"
            aria-labelledby={`how-tab-${active}`}
            className="dot-grid-light relative min-h-[420px] overflow-hidden rounded-3xl border border-rule bg-[#efefec] p-5 sm:p-8"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={active}
                initial={reduce ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? undefined : { opacity: 0, y: -10 }}
                transition={{ duration: 0.25, ease: "easeOut" }}
                className="mx-auto max-w-md"
              >
                <Panel />
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </Container>
    </Section>
  );
}
