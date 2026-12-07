"use client";

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Plus,
  RotateCcw,
  QrCode,
  FormInput,
  Coins,
  MessageCircle,
  Clock,
  Sparkles,
  ChevronRight,
  Check,
  Gift,
  Ticket,
  Star,
  Users,
  ShoppingBag,
} from "lucide-react";
import { Container, Section, SectionHeader } from "./primitives";
import { cn } from "@/lib/utils";

/* ---------- shared bits ---------- */

function Card({
  title,
  body,
  className,
  children,
}: {
  title: string;
  body: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <article
      className={cn(
        "flex flex-col overflow-hidden rounded-3xl border border-rule bg-white",
        className,
      )}
    >
      <div className="p-6 pb-0 sm:p-7 sm:pb-0">
        <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
        <p className="mt-1.5 max-w-sm text-[15px] leading-relaxed text-graphite">{body}</p>
      </div>
      <div className="mt-6 flex flex-1 flex-col justify-end p-3 pt-0">
        <div className="relative flex-1 rounded-2xl bg-paper p-4">{children}</div>
      </div>
    </article>
  );
}

function Chip({
  on,
  children,
  onClick,
  label,
}: {
  on: boolean;
  children: React.ReactNode;
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-violet",
        on ? "bg-ink text-paper" : "bg-white text-ink/65 ring-1 ring-rule hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

/* ---------- 1. Campaign builder ---------- */

const builderLibrary = [
  { icon: QrCode, label: "Customer scans QR", meta: "Trigger" },
  { icon: FormInput, label: "Collect name & phone", meta: "Form" },
  { icon: Coins, label: "Award 50 points", meta: "Reward" },
  { icon: MessageCircle, label: "Send WhatsApp thank-you", meta: "Message" },
  { icon: Clock, label: "Wait 7 days", meta: "Delay" },
  { icon: Gift, label: "Offer a return coupon", meta: "Reward" },
];

function BuilderPreview() {
  const [count, setCount] = React.useState(3);
  const full = count >= builderLibrary.length;
  return (
    <div className="flex h-full flex-col">
      <ol className="flex flex-1 flex-col gap-0" aria-label="Campaign steps">
        <AnimatePresence initial={false}>
          {builderLibrary.slice(0, count).map((b, i) => (
            <motion.li
              key={b.label}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.25 }}
            >
              {i > 0 && <span aria-hidden className="ml-[22px] block h-3 w-px bg-ink/15" />}
              <div className="flex items-center gap-3 rounded-xl bg-white px-3 py-2.5 ring-1 ring-rule">
                <span className="flex size-7 items-center justify-center rounded-lg bg-violet-soft text-violet-deep">
                  <b.icon className="size-3.5" aria-hidden />
                </span>
                <span className="text-sm">{b.label}</span>
                <span className="ml-auto text-[11px] text-graphite">{b.meta}</span>
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          disabled={full}
          onClick={() => setCount((c) => Math.min(c + 1, builderLibrary.length))}
          className="inline-flex items-center gap-1.5 rounded-full bg-violet px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-violet-deep disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet"
        >
          <Plus className="size-3.5" aria-hidden /> Add step
        </button>
        <button
          type="button"
          onClick={() => setCount(3)}
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-graphite ring-1 ring-rule hover:text-ink focus-visible:outline-2 focus-visible:outline-violet"
        >
          <RotateCcw className="size-3" aria-hidden /> Reset
        </button>
      </div>
    </div>
  );
}

/* ---------- 2. Smart QR ---------- */

// Deterministic pseudo-QR pattern (decorative, not scannable).
function qrMatrix(seed: number, size = 21) {
  const cells: boolean[] = [];
  let s = seed;
  for (let i = 0; i < size * size; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    cells.push((s >> 16) % 2 === 0);
  }
  const finder = (x: number, y: number) => {
    for (const [fx, fy] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
      if (x >= fx && x < fx + 7 && y >= fy && y < fy + 7) {
        const dx = x - fx, dy = y - fy;
        const ring = dx === 0 || dx === 6 || dy === 0 || dy === 6;
        const core = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
        return ring || core ? 1 : 0;
      }
      if (x >= fx - 1 && x <= fx + 7 && y >= fy - 1 && y <= fy + 7) return 0;
    }
    return -1;
  };
  return { cells, finder, size };
}

function QrGlyph({ seed, className }: { seed: number; className?: string }) {
  const { cells, finder, size } = React.useMemo(() => qrMatrix(seed), [seed]);
  const rects: React.ReactNode[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const f = finder(x, y);
      const on = f === -1 ? cells[y * size + x] : f === 1;
      if (on) rects.push(<rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" />);
    }
  }
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className={className} aria-hidden shapeRendering="crispEdges">
      {rects}
    </svg>
  );
}

const qrPlacements = [
  { label: "Counter", seed: 7, scans: "1,284" },
  { label: "Table tent", seed: 19, scans: "862" },
  { label: "Poster", seed: 42, scans: "2,031" },
];

function QrPreview() {
  const [i, setI] = React.useState(0);
  const p = qrPlacements[i];
  return (
    <div className="flex h-full flex-col items-center gap-4">
      <div className="rounded-2xl bg-white p-3 ring-1 ring-rule">
        <QrGlyph seed={p.seed} className="size-28 fill-ink" />
      </div>
      <div className="flex flex-wrap justify-center gap-1.5" role="group" aria-label="QR placement">
        {qrPlacements.map((q, j) => (
          <Chip key={q.label} on={i === j} onClick={() => setI(j)}>
            {q.label}
          </Chip>
        ))}
      </div>
      <p className="text-xs text-graphite">
        <span className="tabular font-medium text-ink">{p.scans}</span> scans this month · demo
      </p>
    </div>
  );
}

/* ---------- 3. AI growth intelligence ---------- */

const insights = [
  "Saturday evening scans convert 2× better than weekday mornings. Move your next promotion to the weekend.",
  "Customers who redeem a reward in week one are far more likely to visit again. Make the first reward easier to unlock.",
  "Poster QR codes near the entrance drive the most new sign-ups. Add one at your second location.",
];

function AiPreview() {
  const [i, setI] = React.useState(0);
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center gap-2 text-xs font-medium text-violet-deep">
        <Sparkles className="size-3.5" aria-hidden /> Example insight {i + 1} of {insights.length}
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.p
          key={i}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2 }}
          className="flex-1 text-sm leading-relaxed"
          aria-live="polite"
        >
          {insights[i]}
        </motion.p>
      </AnimatePresence>
      <button
        type="button"
        onClick={() => setI((v) => (v + 1) % insights.length)}
        className="inline-flex w-fit items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-medium ring-1 ring-rule hover:ring-ink/30 focus-visible:outline-2 focus-visible:outline-violet"
      >
        Next insight <ChevronRight className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

/* ---------- 4. Customer engagement ---------- */

const people = [
  { name: "Priya", pref: "cold coffee", visits: 4 },
  { name: "Arjun", pref: "the family combo", visits: 2 },
  { name: "Meera", pref: "fresh juice", visits: 7 },
];

function EngagementPreview() {
  const [i, setI] = React.useState(0);
  const p = people[i];
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex gap-1.5" role="group" aria-label="Choose a customer">
        {people.map((x, j) => (
          <Chip key={x.name} on={i === j} onClick={() => setI(j)}>
            {x.name}
          </Chip>
        ))}
      </div>
      <div className="rounded-2xl rounded-tl-sm bg-white p-3.5 text-sm leading-relaxed ring-1 ring-rule" aria-live="polite">
        Hi {p.name}! That&apos;s visit #{p.visits} — thank you. Your next{" "}
        <span className="font-medium">{p.pref}</span> is on us this week.
      </div>
      <p className="text-[11px] text-graphite">Personalised from visit history and preferences</p>
    </div>
  );
}

/* ---------- 5. Rewards & loyalty ---------- */

const rewardTypes = [
  { key: "points", icon: Coins, label: "Points", title: "1,250 points", sub: "250 more to a free meal" },
  { key: "coupon", icon: Ticket, label: "Coupon", title: "15% off", sub: "Valid until Sunday" },
  { key: "gift", icon: Gift, label: "Gift", title: "Free tote bag", sub: "Collect at any counter" },
];

function RewardsPreview() {
  const [i, setI] = React.useState(0);
  const r = rewardTypes[i];
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex gap-1.5" role="group" aria-label="Reward type">
        {rewardTypes.map((x, j) => (
          <Chip key={x.key} on={i === j} onClick={() => setI(j)}>
            {x.label}
          </Chip>
        ))}
      </div>
      <div className="relative overflow-hidden rounded-2xl bg-ink p-4 text-paper">
        <div aria-hidden className="absolute -right-6 -top-6 size-24 rounded-full bg-violet/40 blur-2xl" />
        <r.icon className="size-5 text-violet" aria-hidden />
        <p className="mt-3 text-xl font-semibold tracking-tight">{r.title}</p>
        <p className="text-xs text-paper/55">{r.sub}</p>
      </div>
    </div>
  );
}

/* ---------- 6. Gamification ---------- */

const challenges = [
  "Scan the QR at the bakery",
  "Answer the 3-question quiz",
  "Find the hidden code in the food court",
  "Share your visit with a friend",
];

function GamePreview() {
  const [done, setDone] = React.useState<boolean[]>([true, false, false, false]);
  const n = done.filter(Boolean).length;
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium">City treasure hunt</span>
        <span className="tabular text-graphite">{n}/4 complete</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white ring-1 ring-rule">
        <motion.div className="h-full bg-violet" animate={{ width: `${(n / 4) * 100}%` }} transition={{ duration: 0.4 }} />
      </div>
      <ul className="space-y-1.5">
        {challenges.map((c, i) => (
          <li key={c}>
            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg bg-white px-3 py-2 text-sm ring-1 ring-rule has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-violet">
              <input
                type="checkbox"
                className="peer sr-only"
                checked={done[i]}
                onChange={() => setDone((d) => d.map((v, j) => (j === i ? !v : v)))}
              />
              <span className="flex size-4 items-center justify-center rounded border border-ink/25 peer-checked:border-violet peer-checked:bg-violet">
                {done[i] && <Check className="size-3 text-white" aria-hidden />}
              </span>
              <span className={cn(done[i] && "text-graphite line-through")}>{c}</span>
            </label>
          </li>
        ))}
      </ul>
      {n === 4 && <p className="text-xs font-medium text-violet-deep">Hunt complete — reward unlocked!</p>}
    </div>
  );
}

/* ---------- 7. Smart retargeting ---------- */

const behaviours = [
  { label: "Scanned, didn't redeem", size: 1840, msg: "Your reward is still waiting — redeem by Sunday." },
  { label: "Visited 2+ times", size: 962, msg: "You're 1 visit away from Gold status." },
  { label: "Inactive 30+ days", size: 1207, msg: "We miss you! Here's 20% off your next visit." },
];

function RetargetPreview() {
  const [i, setI] = React.useState(0);
  const b = behaviours[i];
  return (
    <div className="grid h-full gap-3 sm:grid-cols-2">
      <fieldset className="space-y-1.5">
        <legend className="mb-2 text-xs text-graphite">When a customer has…</legend>
        {behaviours.map((x, j) => (
          <label
            key={x.label}
            className={cn(
              "flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm ring-1 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-violet",
              i === j ? "bg-white ring-violet" : "bg-white/60 ring-rule",
            )}
          >
            <input type="radio" name="behaviour" className="sr-only" checked={i === j} onChange={() => setI(j)} />
            <span className={cn("size-3 rounded-full border", i === j ? "border-[4px] border-violet" : "border-ink/30")} />
            {x.label}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col justify-between rounded-xl bg-white p-3.5 ring-1 ring-rule">
        <div>
          <p className="text-xs text-graphite">Audience · demo</p>
          <p className="tabular text-2xl font-semibold tracking-tight">{b.size.toLocaleString("en-US")}</p>
        </div>
        <p className="mt-3 rounded-lg bg-paper p-2.5 text-xs leading-relaxed" aria-live="polite">
          “{b.msg}”
        </p>
      </div>
    </div>
  );
}

/* ---------- 8. A/B testing ---------- */

function AbPreview() {
  const [winner, setWinner] = React.useState<null | "A" | "B">(null);
  const variants = [
    { k: "A" as const, offer: "Free dessert", rate: 6.2 },
    { k: "B" as const, offer: "15% off the bill", rate: 9.1 },
  ];
  return (
    <div className="flex h-full flex-col gap-3">
      {variants.map((v) => (
        <div
          key={v.k}
          className={cn(
            "rounded-xl bg-white p-3 ring-1 transition-colors",
            winner === v.k ? "ring-violet" : "ring-rule",
            winner && winner !== v.k && "opacity-50",
          )}
        >
          <div className="flex items-center justify-between text-sm">
            <span>
              <span className="mr-2 font-semibold">{v.k}</span>
              {v.offer}
            </span>
            <span className="tabular text-xs text-graphite">{v.rate}%</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper">
            <div className={cn("h-full rounded-full", v.k === "B" ? "bg-violet" : "bg-ink/40")} style={{ width: `${v.rate * 9}%` }} />
          </div>
        </div>
      ))}
      <button
        type="button"
        onClick={() => setWinner((w) => (w ? null : "B"))}
        className="inline-flex w-fit items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-xs font-medium text-paper focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet"
      >
        {winner ? <><RotateCcw className="size-3" aria-hidden /> Reset test</> : <><Check className="size-3.5" aria-hidden /> Roll out winner</>}
      </button>
      <p className="text-[11px] text-graphite" aria-live="polite">
        {winner ? "Variant B now goes to 100% of customers." : "Conversion rates shown are demo data."}
      </p>
    </div>
  );
}

/* ---------- 9. Unified profiles ---------- */

const timeline = [
  { icon: QrCode, t: "Scanned poster QR", when: "Mar 2" },
  { icon: Star, t: "Joined Festival Passport", when: "Mar 2" },
  { icon: ShoppingBag, t: "Purchase at Bakery", when: "Mar 9" },
  { icon: Gift, t: "Redeemed free coffee", when: "Mar 16" },
];

function ProfilePreview() {
  const [tab, setTab] = React.useState<"activity" | "traits">("activity");
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center gap-3">
        <span className="flex size-9 items-center justify-center rounded-full bg-violet text-sm font-semibold text-white">R</span>
        <div>
          <p className="text-sm font-medium">Rahul K.</p>
          <p className="text-[11px] text-graphite">3 campaigns · 2 stores · WhatsApp</p>
        </div>
      </div>
      <div className="flex gap-1.5" role="group" aria-label="Profile view">
        <Chip on={tab === "activity"} onClick={() => setTab("activity")}>Activity</Chip>
        <Chip on={tab === "traits"} onClick={() => setTab("traits")}>Traits</Chip>
      </div>
      {tab === "activity" ? (
        <ul className="space-y-2">
          {timeline.map((e) => (
            <li key={e.t} className="flex items-center gap-2.5 text-xs">
              <e.icon className="size-3.5 text-violet" aria-hidden />
              <span>{e.t}</span>
              <span className="ml-auto text-graphite">{e.when}</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {["Weekend visitor", "Coffee lover", "Reward redeemer", "Responds to WhatsApp"].map((t) => (
            <span key={t} className="rounded-full bg-white px-2.5 py-1 text-xs ring-1 ring-rule">{t}</span>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- 10. Automation ---------- */

function AutomationPreview() {
  const [on, setOn] = React.useState(true);
  const flow = [
    { icon: Users, t: "Customer joins" },
    { icon: MessageCircle, t: "Welcome message" },
    { icon: Clock, t: "Wait 3 days" },
    { icon: Gift, t: "Send offer" },
  ];
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium">Welcome journey</span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Automation active"
          onClick={() => setOn((v) => !v)}
          className={cn(
            "flex h-5 w-9 items-center rounded-full p-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet",
            on ? "justify-end bg-violet" : "justify-start bg-ink/20",
          )}
        >
          <motion.span layout className="size-4 rounded-full bg-white shadow-sm" />
        </button>
      </div>
      <ol className="space-y-0">
        {flow.map((f, i) => (
          <li key={f.t}>
            {i > 0 && (
              <span aria-hidden className="ml-[13px] block h-2.5 w-px overflow-hidden bg-ink/10">
                {on && <span className="block h-full w-full animate-pulse bg-violet" />}
              </span>
            )}
            <div className={cn("flex items-center gap-2.5 text-sm transition-opacity", !on && "opacity-45")}>
              <span className="flex size-7 items-center justify-center rounded-lg bg-white ring-1 ring-rule">
                <f.icon className="size-3.5" aria-hidden />
              </span>
              {f.t}
            </div>
          </li>
        ))}
      </ol>
      <p className="text-[11px] text-graphite" aria-live="polite">{on ? "Running automatically" : "Paused"}</p>
    </div>
  );
}

/* ---------- section ---------- */

export function Features() {
  return (
    <Section id="features" labelledBy="features-title" className="border-t border-rule">
      <Container>
        <SectionHeader
          id="features-title"
          title="Everything you need to engage, understand and grow."
          description="Ten building blocks that work together. Try them — each preview below is interactive."
        />

        <div className="mt-16 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-6">
          <Card className="md:col-span-2 lg:col-span-4" title="Campaign builder" body="Create offline and online marketing campaigns without complicated tools.">
            <BuilderPreview />
          </Card>
          <Card className="lg:col-span-2" title="Smart QR codes" body="Generate trackable QR codes for stores, products, events and promotional materials.">
            <QrPreview />
          </Card>

          <Card className="lg:col-span-2" title="AI growth intelligence" body="Understand campaign performance and discover new business growth opportunities.">
            <AiPreview />
          </Card>
          <Card className="lg:col-span-2" title="Customer engagement" body="Build meaningful customer relationships through personalised experiences.">
            <EngagementPreview />
          </Card>
          <Card className="md:col-span-2 lg:col-span-2" title="Rewards & loyalty" body="Create points, coupons, gifts, digital rewards and loyalty programmes.">
            <RewardsPreview />
          </Card>

          <Card className="lg:col-span-3" title="Gamification engine" body="Launch treasure hunts, quizzes, challenges, contests and interactive games.">
            <GamePreview />
          </Card>
          <Card className="lg:col-span-3" title="Smart retargeting" body="Reconnect with interested customers using behaviour-based marketing campaigns.">
            <RetargetPreview />
          </Card>

          <Card className="lg:col-span-2" title="A/B testing" body="Test campaign variations and identify high-performing strategies.">
            <AbPreview />
          </Card>
          <Card className="lg:col-span-2" title="Unified customer profiles" body="Connect customer interactions across multiple campaigns and channels.">
            <ProfilePreview />
          </Card>
          <Card className="md:col-span-2 lg:col-span-2" title="Marketing automation" body="Automate follow-ups, reminders, offers and customer journeys.">
            <AutomationPreview />
          </Card>
        </div>
      </Container>
    </Section>
  );
}

export { QrGlyph };
