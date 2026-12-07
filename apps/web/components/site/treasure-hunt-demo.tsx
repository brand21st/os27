"use client";

import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Map as MapIcon,
  Gift,
  Trophy,
  QrCode,
  Check,
  Lock,
  ChevronLeft,
  RotateCcw,
  ScanLine,
  Coffee,
  BookOpen,
  Flower2,
  Croissant,
  Shirt,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

type Shop = {
  id: string;
  name: string;
  icon: LucideIcon;
  challenge: string;
  kind: "scan" | "quiz";
  options?: string[];
  answer?: number;
  points: number;
};

// Fictional businesses for the demo only.
const shops: Shop[] = [
  { id: "bakery", name: "Hilltop Bakery", icon: Croissant, challenge: "Find the QR code next to the bread counter and scan it.", kind: "scan", points: 100 },
  { id: "cafe", name: "Green Leaf Café", icon: Coffee, challenge: "Quick quiz: which drink is the café famous for?", kind: "quiz", options: ["Filter coffee", "Bubble tea", "Lemonade"], answer: 0, points: 120 },
  { id: "books", name: "Page Turner Books", icon: BookOpen, challenge: "Scan the code hidden inside the 'Local Authors' shelf.", kind: "scan", points: 90 },
  { id: "florist", name: "Bloom Florist", icon: Flower2, challenge: "Quick quiz: how many petals does a jasmine flower usually have?", kind: "quiz", options: ["3", "5", "8"], answer: 1, points: 110 },
  { id: "tailor", name: "Thread & Co.", icon: Shirt, challenge: "Scan the QR on the shop's window display.", kind: "scan", points: 80 },
];

const rewards = [
  { at: 100, title: "Free filter coffee", where: "Green Leaf Café" },
  { at: 250, title: "10% off any purchase", where: "All participating stores" },
  { at: 450, title: "Festival goodie bag", where: "Collect at the help desk" },
];

const rivals = [
  { name: "Anjali", pts: 410 },
  { name: "Farhan", pts: 300 },
  { name: "Neha", pts: 220 },
  { name: "Joel", pts: 140 },
];

type Screen = "welcome" | "map" | "challenge" | "rewards" | "leaders";

export function TreasureHuntDemo() {
  const reduce = useReducedMotion();
  const [screen, setScreen] = React.useState<Screen>("welcome");
  const [current, setCurrent] = React.useState<Shop | null>(null);
  const [done, setDone] = React.useState<string[]>([]);
  const [scanning, setScanning] = React.useState(false);
  const [quizPick, setQuizPick] = React.useState<number | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);
  const timers = React.useRef<number[]>([]);

  React.useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const points = shops.filter((s) => done.includes(s.id)).reduce((a, s) => a + s.points, 0);
  const nextReward = rewards.find((r) => r.at > points);

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, reduce ? 0 : ms));
  };

  const complete = (shop: Shop) => {
    const before = points;
    const after = before + shop.points;
    setDone((d) => [...d, shop.id]);
    const unlocked = rewards.find((r) => r.at > before && r.at <= after);
    setToast(unlocked ? `+${shop.points} points · Reward unlocked: ${unlocked.title}` : `+${shop.points} points`);
    later(() => setToast(null), 2400);
    later(() => {
      setScreen("map");
      setCurrent(null);
      setQuizPick(null);
    }, 900);
  };

  const scan = (shop: Shop) => {
    setScanning(true);
    later(() => {
      setScanning(false);
      complete(shop);
    }, 1300);
  };

  const reset = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    setScreen("welcome");
    setCurrent(null);
    setDone([]);
    setScanning(false);
    setQuizPick(null);
    setToast(null);
  };

  const board = [...rivals, { name: "You", pts: points }].sort((a, b) => b.pts - a.pts);

  const tabs: { key: Screen; label: string; icon: LucideIcon }[] = [
    { key: "map", label: "Map", icon: MapIcon },
    { key: "rewards", label: "Rewards", icon: Gift },
    { key: "leaders", label: "Leaderboard", icon: Trophy },
  ];

  return (
    <div className="relative mx-auto w-full max-w-[340px]">
      {/* phone */}
      <div className="relative overflow-hidden rounded-[2.5rem] border-[10px] border-ink bg-paper shadow-[0_50px_100px_-30px_rgb(0_0_0/0.45)]">
        <div className="flex h-[600px] flex-col">
          {/* status bar */}
          <div className="flex items-center justify-between bg-ink px-5 pb-2 pt-3 text-[11px] text-paper/70">
            <span>Treasure Hunt</span>
            <span className="tabular font-medium text-paper">{points} pts</span>
          </div>

          <div className="relative min-h-0 flex-1 overflow-y-auto">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={screen + (current?.id ?? "")}
                initial={reduce ? false : { opacity: 0, x: 16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduce ? undefined : { opacity: 0, x: -16 }}
                transition={{ duration: 0.2 }}
                className="p-5"
              >
                {screen === "welcome" && (
                  <div className="flex min-h-[480px] flex-col">
                    <div className="relative mt-4 overflow-hidden rounded-3xl bg-ink p-6 text-paper">
                      <div aria-hidden className="absolute -right-10 -top-10 size-40 rounded-full bg-violet/50 blur-3xl" />
                      <QrCode className="size-8 text-violet" aria-hidden />
                      <p className="mt-6 text-2xl font-semibold leading-tight tracking-tight">Old Town Treasure Hunt</p>
                      <p className="mt-2 text-sm text-paper/60">Visit 5 local shops, complete their challenges and unlock rewards.</p>
                    </div>
                    <ul className="mt-5 space-y-2 text-sm text-ink/75">
                      <li className="flex gap-2"><Check className="size-4 text-violet" aria-hidden /> 5 participating businesses</li>
                      <li className="flex gap-2"><Check className="size-4 text-violet" aria-hidden /> 3 rewards to unlock</li>
                      <li className="flex gap-2"><Check className="size-4 text-violet" aria-hidden /> No app download needed</li>
                    </ul>
                    <button
                      type="button"
                      onClick={() => setScreen("map")}
                      className="mt-auto h-12 rounded-full bg-violet text-[15px] font-medium text-white transition-colors hover:bg-violet-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet"
                    >
                      Join the hunt
                    </button>
                  </div>
                )}

                {screen === "map" && (
                  <div>
                    <p className="text-lg font-semibold tracking-tight">Participating shops</p>
                    <p className="text-xs text-graphite">{done.length} of {shops.length} challenges complete</p>
                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-rule">
                      <motion.div className="h-full bg-violet" animate={{ width: `${(done.length / shops.length) * 100}%` }} />
                    </div>
                    {/* stylised map */}
                    <div className="dot-grid-light relative mt-4 h-28 overflow-hidden rounded-2xl border border-rule bg-white" aria-hidden>
                      <svg viewBox="0 0 300 110" className="absolute inset-0 size-full">
                        <path d="M20 90 C 70 20, 120 100, 160 50 S 250 20, 280 70" fill="none" stroke="#e3e3df" strokeWidth="6" strokeLinecap="round" />
                        <path d="M20 90 C 70 20, 120 100, 160 50 S 250 20, 280 70" fill="none" stroke="#7B61FF" strokeWidth="2" strokeDasharray="4 6" />
                      </svg>
                      {shops.map((s, i) => {
                        const pos = [[6, 78], [26, 30], [50, 60], [72, 22], [92, 58]][i];
                        const ok = done.includes(s.id);
                        return (
                          <span
                            key={s.id}
                            className={cn(
                              "absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white text-[10px] font-semibold shadow",
                              ok ? "bg-violet text-white" : "bg-ink text-paper",
                            )}
                            style={{ left: `${pos[0]}%`, top: `${pos[1]}%` }}
                          >
                            {ok ? <Check className="size-3" /> : i + 1}
                          </span>
                        );
                      })}
                    </div>
                    <ul className="mt-4 space-y-2">
                      {shops.map((s, i) => {
                        const ok = done.includes(s.id);
                        return (
                          <li key={s.id}>
                            <button
                              type="button"
                              disabled={ok}
                              onClick={() => {
                                setCurrent(s);
                                setScreen("challenge");
                              }}
                              className="flex w-full items-center gap-3 rounded-2xl bg-white p-3 text-left ring-1 ring-rule transition hover:ring-ink/25 disabled:cursor-default disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-violet"
                            >
                              <span className={cn("flex size-9 items-center justify-center rounded-xl", ok ? "bg-violet text-white" : "bg-paper text-ink")}>
                                {ok ? <Check className="size-4" aria-hidden /> : <s.icon className="size-4" aria-hidden />}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium">{i + 1}. {s.name}</span>
                                <span className="text-xs text-graphite">{ok ? "Completed" : `${s.kind === "scan" ? "Scan challenge" : "Quiz"} · ${s.points} pts`}</span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {screen === "challenge" && current && (
                  <div className="flex min-h-[480px] flex-col">
                    <button
                      type="button"
                      onClick={() => {
                        setScreen("map");
                        setCurrent(null);
                        setQuizPick(null);
                      }}
                      className="inline-flex w-fit items-center gap-1 text-sm text-graphite hover:text-ink focus-visible:outline-2 focus-visible:outline-violet"
                    >
                      <ChevronLeft className="size-4" aria-hidden /> Back to map
                    </button>
                    <div className="mt-4 flex items-center gap-3">
                      <span className="flex size-11 items-center justify-center rounded-2xl bg-ink text-paper">
                        <current.icon className="size-5" aria-hidden />
                      </span>
                      <div>
                        <p className="font-semibold tracking-tight">{current.name}</p>
                        <p className="text-xs text-graphite">Worth {current.points} points</p>
                      </div>
                    </div>
                    <p className="mt-5 text-[15px] leading-relaxed">{current.challenge}</p>

                    {current.kind === "scan" ? (
                      <div className="mt-5 flex flex-1 flex-col">
                        <div className="relative flex aspect-square items-center justify-center overflow-hidden rounded-3xl bg-ink">
                          <div className="absolute inset-10 rounded-2xl border-2 border-dashed border-white/25" />
                          {scanning ? (
                            <motion.span
                              className="absolute inset-x-10 h-0.5 bg-violet shadow-[0_0_16px_#7B61FF]"
                              initial={{ top: "20%" }}
                              animate={{ top: ["20%", "80%", "20%"] }}
                              transition={{ duration: 1.2, ease: "easeInOut" }}
                            />
                          ) : null}
                          <ScanLine className="size-10 text-paper/40" aria-hidden />
                        </div>
                        <button
                          type="button"
                          disabled={scanning}
                          onClick={() => scan(current)}
                          className="mt-4 h-12 rounded-full bg-violet text-[15px] font-medium text-white transition-colors hover:bg-violet-deep disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet"
                        >
                          {scanning ? "Scanning…" : "Simulate QR scan"}
                        </button>
                      </div>
                    ) : (
                      <fieldset className="mt-5 space-y-2">
                        <legend className="sr-only">Choose an answer</legend>
                        {current.options!.map((o, i) => {
                          const picked = quizPick === i;
                          const right = picked && i === current.answer;
                          const wrong = picked && i !== current.answer;
                          return (
                            <button
                              key={o}
                              type="button"
                              disabled={quizPick === current.answer}
                              onClick={() => {
                                setQuizPick(i);
                                if (i === current.answer) complete(current);
                              }}
                              className={cn(
                                "flex w-full items-center justify-between rounded-2xl bg-white px-4 py-3 text-left text-sm ring-1 transition focus-visible:outline-2 focus-visible:outline-violet",
                                right ? "ring-violet" : wrong ? "ring-destructive" : "ring-rule hover:ring-ink/25",
                              )}
                            >
                              {o}
                              {right && <Check className="size-4 text-violet" aria-hidden />}
                            </button>
                          );
                        })}
                        <p className="min-h-5 text-xs text-graphite" aria-live="polite">
                          {quizPick !== null && quizPick !== current.answer ? "Not quite — try another answer." : quizPick === current.answer ? "Correct!" : ""}
                        </p>
                      </fieldset>
                    )}
                  </div>
                )}

                {screen === "rewards" && (
                  <div>
                    <p className="text-lg font-semibold tracking-tight">Your rewards</p>
                    <p className="text-xs text-graphite">
                      {nextReward ? `${nextReward.at - points} points to your next reward` : "All rewards unlocked!"}
                    </p>
                    <ul className="mt-4 space-y-2">
                      {rewards.map((r) => {
                        const open = points >= r.at;
                        return (
                          <li
                            key={r.title}
                            className={cn(
                              "flex items-center gap-3 rounded-2xl p-3.5",
                              open ? "bg-ink text-paper" : "bg-white text-ink ring-1 ring-rule",
                            )}
                          >
                            <span className={cn("flex size-9 items-center justify-center rounded-xl", open ? "bg-violet text-white" : "bg-paper text-ink/40")}>
                              {open ? <Gift className="size-4" aria-hidden /> : <Lock className="size-4" aria-hidden />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-medium">{r.title}</span>
                              <span className={cn("text-xs", open ? "text-paper/55" : "text-graphite")}>
                                {open ? r.where : `Unlocks at ${r.at} pts`}
                              </span>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {screen === "leaders" && (
                  <div>
                    <p className="text-lg font-semibold tracking-tight">Leaderboard</p>
                    <p className="text-xs text-graphite">Sample players for this demo</p>
                    <ol className="mt-4 space-y-1.5">
                      {board.map((p, i) => (
                        <li
                          key={p.name}
                          className={cn(
                            "flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm",
                            p.name === "You" ? "bg-violet text-white" : "bg-white ring-1 ring-rule",
                          )}
                        >
                          <span className="tabular w-5 text-xs opacity-60">{i + 1}</span>
                          <span className="flex-1 font-medium">{p.name}</span>
                          <span className="tabular">{p.pts}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          {/* tab bar */}
          {screen !== "welcome" && (
            <nav aria-label="Demo app sections" className="grid grid-cols-3 border-t border-rule bg-white">
              {tabs.map((t) => {
                const on = screen === t.key || (t.key === "map" && screen === "challenge");
                return (
                  <button
                    key={t.key}
                    type="button"
                    aria-current={on ? "page" : undefined}
                    onClick={() => {
                      setScreen(t.key);
                      setCurrent(null);
                      setQuizPick(null);
                    }}
                    className={cn(
                      "flex flex-col items-center gap-1 py-2.5 text-[11px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet",
                      on ? "text-violet-deep" : "text-graphite",
                    )}
                  >
                    <t.icon className="size-[18px]" aria-hidden />
                    {t.label}
                  </button>
                );
              })}
            </nav>
          )}
        </div>

        {/* toast */}
        <AnimatePresence>
          {toast && (
            <motion.div
              role="status"
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="absolute inset-x-4 top-10 z-10 rounded-2xl bg-ink px-4 py-3 text-center text-sm font-medium text-paper shadow-xl"
            >
              {toast}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <button
        type="button"
        onClick={reset}
        className="mx-auto mt-4 flex items-center gap-1.5 text-xs text-graphite hover:text-ink focus-visible:outline-2 focus-visible:outline-violet"
      >
        <RotateCcw className="size-3" aria-hidden /> Restart demo
      </button>
    </div>
  );
}
