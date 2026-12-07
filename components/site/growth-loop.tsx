"use client";

import * as React from "react";
import { motion, useReducedMotion, AnimatePresence } from "motion/react";
import {
  QrCode,
  UserPlus,
  Gift,
  Activity,
  Sparkles,
  Repeat2,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

type Step = { icon: LucideIcon; short: string; title: string; body: string };

const steps: Step[] = [
  { icon: QrCode, short: "Scan", title: "Customer scans a QR code", body: "At the counter, on a poster, or on a product." },
  { icon: UserPlus, short: "Join", title: "Customer joins the campaign", body: "No app download. A profile is created in seconds." },
  { icon: Gift, short: "Earn", title: "Customer earns a reward", body: "Points, coupons or a prize, issued instantly." },
  { icon: Activity, short: "Analyse", title: "Engage OS analyses behaviour", body: "Visits, interests and redemptions join one profile." },
  { icon: Sparkles, short: "Recommend", title: "AI recommends the next action", body: "The right offer, to the right person, at the right time." },
  { icon: Repeat2, short: "Return", title: "Business gets repeat sales", body: "The customer comes back — and the loop starts again." },
];

const STEP_MS = 2400;
const R = 38; // ring radius as % of the square

function pos(i: number) {
  const a = ((-90 + i * 60) * Math.PI) / 180;
  return { x: 50 + R * Math.cos(a), y: 50 + R * Math.sin(a) };
}

export function GrowthLoop() {
  const reduce = useReducedMotion();
  // `tick` only ever increases so the travelling pulse always moves forward.
  const [tick, setTick] = React.useState(0);
  const [paused, setPaused] = React.useState(false);
  const active = tick % steps.length;

  React.useEffect(() => {
    if (paused || reduce) return;
    const id = window.setInterval(() => setTick((t) => t + 1), STEP_MS);
    return () => window.clearInterval(id);
  }, [paused, reduce]);

  const select = (i: number) => {
    setPaused(true);
    setTick((t) => t - (t % steps.length) + i + (i < t % steps.length ? steps.length : 0));
  };

  const step = steps[active];

  return (
    <div
      className="relative mx-auto aspect-square w-full max-w-[460px]"
      onMouseLeave={() => setPaused(false)}
    >
      {/* soft light behind the core */}
      <div aria-hidden className="absolute inset-[18%] rounded-full bg-violet/20 blur-3xl" />

      <svg viewBox="0 0 100 100" className="absolute inset-0 size-full" aria-hidden>
        <defs>
          <linearGradient id="spoke" x1="0" x2="1">
            <stop offset="0" stopColor="#7B61FF" stopOpacity="0" />
            <stop offset="1" stopColor="#7B61FF" stopOpacity="0.9" />
          </linearGradient>
        </defs>
        <circle cx="50" cy="50" r={R} fill="none" stroke="rgb(255 255 255 / 0.1)" strokeWidth="0.35" />
        <circle
          cx="50"
          cy="50"
          r={R}
          fill="none"
          stroke="rgb(255 255 255 / 0.18)"
          strokeWidth="0.35"
          strokeDasharray="0.6 2.4"
          className="motion-safe:animate-[spin_60s_linear_infinite] [transform-origin:50%_50%]"
        />

        {/* data flowing from the active touchpoint into the core */}
        {steps.map((_, i) => {
          const p = pos(i);
          const on = i === active;
          return (
            <line
              key={i}
              x1={p.x}
              y1={p.y}
              x2="50"
              y2="50"
              stroke={on ? "#7B61FF" : "rgb(255 255 255 / 0.06)"}
              strokeWidth={on ? 0.5 : 0.3}
              strokeDasharray="1 1.6"
              className={cn(on && "motion-safe:animate-[flow_0.9s_linear_infinite]")}
              style={{ transition: "stroke 400ms" }}
            />
          );
        })}

        {/* travelling pulse */}
        <motion.g
          animate={{ rotate: tick * 60 }}
          transition={reduce ? { duration: 0 } : { duration: 1.1, ease: [0.65, 0, 0.35, 1] }}
        >
          {/* invisible disc keeps the group's box centred on the ring */}
          <circle cx="50" cy="50" r={R + 3.2} fill="transparent" />
          <circle cx="50" cy={50 - R} r="1.4" fill="#7B61FF" />
          <circle cx="50" cy={50 - R} r="3.2" fill="#7B61FF" opacity="0.25" />
        </motion.g>
      </svg>

      {/* touchpoints */}
      <ol className="absolute inset-0">
        {steps.map((s, i) => {
          const p = pos(i);
          const on = i === active;
          const Icon = s.icon;
          return (
            <li
              key={s.short}
              className="absolute -translate-x-1/2 -translate-y-1/2"
              style={{ left: `${p.x}%`, top: `${p.y}%` }}
            >
              <button
                type="button"
                onClick={() => select(i)}
                onFocus={() => select(i)}
                aria-current={on ? "step" : undefined}
                aria-label={`Step ${i + 1}: ${s.title}`}
                className="group flex flex-col items-center gap-1.5 rounded-xl p-1 focus-visible:outline-2 focus-visible:outline-violet"
              >
                <span
                  className={cn(
                    "flex size-10 items-center justify-center rounded-full border transition-all duration-300 sm:size-12",
                    on
                      ? "scale-110 border-violet bg-violet text-white shadow-[0_0_32px_rgb(123_97_255/0.6)]"
                      : "border-white/15 bg-ink text-paper/70 group-hover:border-white/35 group-hover:text-paper",
                  )}
                >
                  <Icon className="size-[18px] sm:size-5" strokeWidth={1.75} />
                </span>
                <span
                  className={cn(
                    "text-[11px] font-medium transition-colors sm:text-xs",
                    on ? "text-paper" : "text-paper/45",
                  )}
                >
                  {s.short}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {/* core */}
      <div className="absolute inset-[27%] flex flex-col items-center justify-center rounded-full border border-white/10 bg-ink/80 p-4 text-center backdrop-blur-sm sm:p-6">
        <span className="text-[10px] font-medium text-violet sm:text-[11px]">
          Step {active + 1} of 6
        </span>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={active}
            initial={reduce ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.25 }}
            className="mt-1.5"
          >
            <p className="text-balance text-[13px] font-medium leading-snug text-paper sm:text-[15px]">
              {step.title}
            </p>
            <p className="mt-1.5 hidden text-pretty text-xs leading-snug text-paper/50 sm:block">
              {step.body}
            </p>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
