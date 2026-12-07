"use client";

import * as React from "react";
import {
  Map as MapIcon,
  ScanLine,
  Ticket,
  Disc3,
  Heart,
  ShoppingBag,
  Share2,
  Stamp,
  MessageSquareText,
  Palette,
  type LucideIcon,
} from "lucide-react";
import { Container, Section, SectionHeader, DemoTag } from "./primitives";
import { TreasureHuntDemo } from "./treasure-hunt-demo";
import { cn } from "@/lib/utils";

type Template = { icon: LucideIcon; name: string; body: string; best: string; mechanic: string[] };

const templates: Template[] = [
  { icon: MapIcon, name: "Digital Treasure Hunt", body: "Send customers on a trail of QR checkpoints across stores, a mall or a whole town.", best: "Malls, festivals, town centres", mechanic: ["Checkpoints", "Challenges", "Points", "Leaderboard"] },
  { icon: ScanLine, name: "Scan & Win", body: "Customers scan a code and instantly find out if they've won a prize.", best: "Retail, product packaging", mechanic: ["Instant win", "Prize pool", "Daily limits"] },
  { icon: Ticket, name: "Lucky Draw", body: "Collect entries over a period and draw winners fairly at the end.", best: "Launches, seasonal sales", mechanic: ["Entries", "Draw date", "Winner notifications"] },
  { icon: Disc3, name: "Spin & Win", body: "A prize wheel at checkout or online that rewards every spin.", best: "Restaurants, checkout counters", mechanic: ["Prize wheel", "Odds control", "Coupons"] },
  { icon: Heart, name: "Customer Loyalty", body: "Points or stamps for every visit, with tiers that reward your regulars.", best: "Cafés, salons, retail", mechanic: ["Points", "Tiers", "Member perks"] },
  { icon: ShoppingBag, name: "Shopping Rewards", body: "Reward customers based on what and how much they buy.", best: "Retail, e-commerce", mechanic: ["Spend thresholds", "Receipt upload", "Cashback"] },
  { icon: Share2, name: "Referral Campaign", body: "Turn happy customers into promoters with rewards for both sides.", best: "Services, subscriptions", mechanic: ["Referral links", "Two-sided rewards", "Tracking"] },
  { icon: Stamp, name: "Festival Passport", body: "A digital passport visitors stamp at each stall, venue or zone.", best: "Festivals, exhibitions", mechanic: ["Digital stamps", "Zones", "Completion prize"] },
  { icon: MessageSquareText, name: "Feedback & Review", body: "Ask for feedback at the right moment and guide happy customers to reviews.", best: "Restaurants, hotels, clinics", mechanic: ["Short surveys", "Ratings", "Review prompts"] },
  { icon: Palette, name: "Creative Contests", body: "Photo, video or caption contests with voting and judging.", best: "Brands, events, schools", mechanic: ["Submissions", "Public voting", "Judging"] },
];

export function Campaigns() {
  const [active, setActive] = React.useState(0);
  const t = templates[active];

  return (
    <Section id="campaigns" labelledBy="campaigns-title" className="border-t border-rule">
      <Container>
        <SectionHeader
          id="campaigns-title"
          title="Build experiences customers love."
          description="Start from a proven campaign format and make it yours — your branding, your rewards, your rules."
        />

        <div className="mt-16 grid gap-12 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-16">
          <div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-2" role="group" aria-label="Campaign templates">
              {templates.map((x, i) => (
                <button
                  key={x.name}
                  type="button"
                  aria-pressed={i === active}
                  onClick={() => setActive(i)}
                  className={cn(
                    "flex items-center gap-3 rounded-2xl p-3 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-violet",
                    i === active ? "bg-ink text-paper" : "bg-white ring-1 ring-rule hover:ring-ink/25",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-lg",
                      i === active ? "bg-violet text-white" : "bg-paper text-ink/70",
                    )}
                  >
                    <x.icon className="size-4" strokeWidth={1.75} aria-hidden />
                  </span>
                  <span className="font-medium leading-tight">{x.name}</span>
                </button>
              ))}
            </div>

            <div className="mt-6 rounded-3xl border border-rule bg-white p-6 sm:p-7" aria-live="polite">
              <p className="text-xl font-semibold tracking-tight">{t.name}</p>
              <p className="mt-2 max-w-prose text-[15px] leading-relaxed text-graphite">{t.body}</p>
              <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-graphite">Works well for</dt>
                  <dd className="mt-1 font-medium">{t.best}</dd>
                </div>
                <div>
                  <dt className="text-graphite">Includes</dt>
                  <dd className="mt-1.5 flex flex-wrap gap-1.5">
                    {t.mechanic.map((m) => (
                      <span key={m} className="rounded-full bg-paper px-2.5 py-1 text-xs">
                        {m}
                      </span>
                    ))}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="relative">
            <div className="mb-6 flex flex-wrap items-center justify-center gap-3 text-center">
              <DemoTag className="text-ink/70">Demo experience</DemoTag>
              <p className="text-sm text-graphite">Try the treasure hunt a visitor would see.</p>
            </div>
            <TreasureHuntDemo />
          </div>
        </div>
      </Container>
    </Section>
  );
}
