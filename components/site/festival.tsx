import {
  QrCode,
  Trophy,
  Gift,
  Flag,
  MapPin,
  Sparkles,
  Store,
  ScanLine,
  Activity,
  Ticket,
  Repeat2,
} from "lucide-react";
import { Container, Section, DemoTag } from "./primitives";

const pins = [
  [18, 30],
  [42, 22],
  [64, 40],
  [30, 64],
  [56, 72],
  [80, 60],
];

function VisitorApp() {
  return (
    <div className="flex h-full flex-col rounded-3xl border border-white/10 bg-[#0b0b0e] p-5">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">Visitor app</p>
        <DemoTag>Concept</DemoTag>
      </div>

      <div className="mx-auto mt-5 w-full max-w-[290px] overflow-hidden rounded-[2rem] border-[8px] border-[#1c1c22] bg-paper text-ink">
        <div className="flex items-center justify-between bg-ink px-4 py-2.5 text-[11px] text-paper">
          <span>Bathery Fest Trail</span>
          <span className="tabular rounded-full bg-violet px-2 py-0.5 font-medium">340 pts</span>
        </div>

        {/* campaign map */}
        <div className="dot-grid-light relative h-36 bg-white" aria-label="Campaign map with participating businesses">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
            <path d="M0 50 H100 M50 0 V100 M10 0 L90 100" stroke="#e3e3df" strokeWidth="3" fill="none" />
          </svg>
          {pins.map(([x, y], i) => (
            <span
              key={i}
              className={`absolute flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white shadow ${i < 3 ? "bg-violet" : "bg-ink"}`}
              style={{ left: `${x}%`, top: `${y}%` }}
            >
              <MapPin className="size-2.5 text-white" aria-hidden />
            </span>
          ))}
        </div>

        <div className="space-y-3 p-4">
          <div className="flex items-center gap-3 rounded-2xl bg-ink p-3 text-paper">
            <span className="flex size-9 items-center justify-center rounded-xl bg-violet">
              <ScanLine className="size-4" aria-hidden />
            </span>
            <div>
              <p className="text-sm font-medium">Scan a QR code</p>
              <p className="text-[11px] text-paper/55">At any participating shop</p>
            </div>
          </div>

          <div>
            <p className="text-xs font-medium">Challenges</p>
            <ul className="mt-1.5 space-y-1.5 text-xs">
              {[
                ["Visit 3 heritage spots", "3/3", true],
                ["Try a local spice shop", "1/1", true],
                ["Shop at 5 stores", "2/5", false],
              ].map(([t, p, ok]) => (
                <li key={t as string} className="flex items-center gap-2 rounded-lg bg-white px-2.5 py-2 ring-1 ring-rule">
                  <Flag className={`size-3 ${ok ? "text-violet" : "text-ink/40"}`} aria-hidden />
                  {t as string}
                  <span className="tabular ml-auto text-graphite">{p as string}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl bg-white p-2.5 ring-1 ring-rule">
              <Gift className="size-3.5 text-violet" aria-hidden />
              <p className="mt-1.5 font-medium">2 rewards</p>
              <p className="text-graphite">ready to redeem</p>
            </div>
            <div className="rounded-xl bg-white p-2.5 ring-1 ring-rule">
              <Trophy className="size-3.5 text-violet" aria-hidden />
              <p className="mt-1.5 font-medium">#14</p>
              <p className="text-graphite">on leaderboard</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const bizStats = [
  { icon: Store, label: "Store visits", value: "1,920" },
  { icon: QrCode, label: "Unique QR scans", value: "1,342" },
  { icon: Activity, label: "Campaign engagement", value: "64%" },
  { icon: Ticket, label: "Reward redemptions", value: "418" },
  { icon: Repeat2, label: "Customer retention", value: "22%" },
];

function BusinessDashboard() {
  return (
    <div className="flex h-full flex-col rounded-3xl border border-white/10 bg-[#0b0b0e] p-5">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">Business dashboard</p>
        <DemoTag>Illustrative figures</DemoTag>
      </div>
      <p className="mt-1 text-xs text-paper/45">Example view for one participating shop</p>

      <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-white/8 bg-white/8 sm:grid-cols-3">
        {bizStats.map((s) => (
          <div key={s.label} className="bg-[#0b0b0e] p-4">
            <dt className="flex items-center gap-1.5 text-xs text-paper/45">
              <s.icon className="size-3.5" aria-hidden /> {s.label}
            </dt>
            <dd className="tabular mt-2 text-2xl font-semibold tracking-tight">{s.value}</dd>
          </div>
        ))}
        <div className="bg-[#0b0b0e] p-4">
          <dt className="text-xs text-paper/45">Visits by day</dt>
          <dd className="mt-3 flex h-9 items-end gap-1" aria-hidden>
            {[30, 45, 38, 60, 82, 100, 74].map((h, i) => (
              <span key={i} className="flex-1 rounded-sm bg-violet" style={{ height: `${h}%`, opacity: 0.4 + h / 170 }} />
            ))}
          </dd>
        </div>
      </dl>

      <div className="mt-4 rounded-2xl border border-violet/40 bg-violet/[0.08] p-4">
        <p className="flex items-center gap-1.5 text-xs font-medium text-[#c9bdff]">
          <Sparkles className="size-3.5" aria-hidden /> AI recommendation
        </p>
        <p className="mt-2 text-sm leading-relaxed text-paper/85">
          Most festival visitors who scanned at your shop came on the final
          weekend. Send them a post-festival offer within 10 days to turn
          one-time visitors into regulars.
        </p>
      </div>
    </div>
  );
}

export function Festival() {
  return (
    <Section id="use-case" dark labelledBy="festival-title" className="overflow-hidden">
      <div aria-hidden className="dot-grid pointer-events-none absolute inset-0 [mask-image:radial-gradient(70%_60%_at_50%_30%,black,transparent)]" />
      <Container className="relative">
        <div className="max-w-3xl">
          <p className="inline-flex items-center gap-2 rounded-full border border-dashed border-white/25 px-3 py-1 text-xs text-paper/70">
            <span className="size-1.5 rounded-full bg-violet" aria-hidden />
            Proposed campaign concept — not a deployed customer case study
          </p>
          <h2 id="festival-title" className="type-title mt-6 text-balance text-[2.5rem] sm:text-5xl lg:text-[3.5rem]">
            Transform an entire town into an interactive experience.
          </h2>
          <p className="mt-6 max-w-2xl text-pretty text-[17px] leading-relaxed text-paper/60">
            A concept for the Sulthan Bathery Festival: visitors discover
            participating local businesses, scan QR codes, complete challenges,
            collect points and unlock rewards. Each business gets campaign
            analytics, engagement insights and a way to bring visitors back after
            the festival ends.
          </p>
        </div>

        <div className="mt-14 grid gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <VisitorApp />
          <BusinessDashboard />
        </div>
      </Container>
    </Section>
  );
}
