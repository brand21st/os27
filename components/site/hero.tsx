import {
  LayoutDashboard,
  Megaphone,
  QrCode,
  Users,
  Gift,
  Sparkles,
  Settings,
  ArrowUpRight,
} from "lucide-react";
import { Container, DemoTag, WindowFrame } from "./primitives";
import { WaitlistLink } from "./cta-link";
import { ctaClasses } from "@/lib/cta";
import { GrowthLoop } from "./growth-loop";
import { EngagementTrend } from "./charts";
import { kpis, campaigns, recommendations } from "@/lib/demo-data";
import { cn } from "@/lib/utils";

export function Hero() {
  return (
    <section
      id="top"
      aria-labelledby="hero-title"
      className="dark relative overflow-hidden bg-ink pt-28 text-paper sm:pt-36"
    >
      <div aria-hidden className="violet-glow pointer-events-none absolute inset-x-0 top-0 h-[700px]" />
      <div aria-hidden className="dot-grid pointer-events-none absolute inset-0 [mask-image:linear-gradient(to_bottom,black,transparent_70%)]" />

      <Container className="relative">
        <div className="grid items-center gap-14 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-10">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.04] py-1 pl-1 pr-3 text-[13px] text-paper/75">
              <span className="rounded-full bg-violet px-2 py-0.5 text-[11px] font-medium text-white">
                New
              </span>
              The AI-powered growth operating system
            </p>

            <h1
              id="hero-title"
              className="type-display mt-7 text-[3.25rem] sm:text-7xl lg:text-[5.5rem]"
            >
              Turn every interaction
              <br className="hidden sm:block" /> into growth.
            </h1>

            <p className="mt-7 max-w-xl text-pretty text-lg leading-relaxed text-paper/60 sm:text-xl">
              Connect your offline and online customers. Launch intelligent
              campaigns, automate engagement, and turn customer data into
              measurable business growth.
            </p>

            <div className="mt-10 flex flex-wrap items-center gap-3">
              <WaitlistLink size="lg">Start growing</WaitlistLink>
              <a href="#platform" className={cn(ctaClasses("secondary", "lg"), "text-paper")}>
                See how it works
              </a>
            </div>
          </div>

          <div className="relative">
            <GrowthLoop />
          </div>
        </div>
      </Container>

      {/* Dashboard preview */}
      <Container className="relative mt-20 sm:mt-28">
        <div className="relative">
          <div aria-hidden className="absolute -inset-x-10 -top-10 h-40 bg-violet/25 blur-[90px]" />
          <WindowFrame
            title="Engage OS / Overview"
            right={<DemoTag />}
            className="relative rounded-b-none border-b-0 bg-[#08080a]"
          >
            <div className="grid min-h-[420px] grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)]">
              <aside className="hidden border-r border-white/8 p-3 md:block" aria-label="Dashboard navigation (preview)">
                <ul className="space-y-0.5 text-[13px]">
                  {[
                    [LayoutDashboard, "Overview", true],
                    [Megaphone, "Campaigns"],
                    [QrCode, "QR codes"],
                    [Users, "Customers"],
                    [Gift, "Rewards"],
                    [Sparkles, "AI insights"],
                    [Settings, "Settings"],
                  ].map(([Icon, label, on]) => {
                    const I = Icon as typeof LayoutDashboard;
                    return (
                      <li
                        key={label as string}
                        className={cn(
                          "flex items-center gap-2.5 rounded-md px-2.5 py-2",
                          on ? "bg-white/[0.06] text-paper" : "text-paper/45",
                        )}
                      >
                        <I className="size-4" strokeWidth={1.75} />
                        {label as string}
                      </li>
                    );
                  })}
                </ul>
              </aside>

              <div className="min-w-0 p-4 sm:p-6">
                <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-white/8 bg-white/8 lg:grid-cols-4">
                  {kpis.slice(0, 4).map((k) => (
                    <div key={k.label} className="bg-[#08080a] p-4">
                      <p className="text-xs text-paper/45">{k.label}</p>
                      <p className="tabular mt-2 text-2xl font-semibold tracking-tight">{k.value}</p>
                      <p className={cn("tabular mt-1 text-xs", k.up ? "text-violet" : "text-paper/50")}>
                        {k.delta} <span className="text-paper/35">vs last week</span>
                      </p>
                    </div>
                  ))}
                </div>

                <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                  <div className="rounded-xl border border-white/8 p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <p className="text-sm font-medium">Engagement, last 7 days</p>
                      <div className="flex gap-3 text-[11px] text-paper/45">
                        <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 bg-violet" />Engagements</span>
                        <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 border-t border-dashed border-paper/60" />QR scans</span>
                      </div>
                    </div>
                    <EngagementTrend height={210} />
                  </div>

                  <div className="flex flex-col gap-4">
                    <div className="rounded-xl border border-violet/40 bg-violet/[0.08] p-4">
                      <p className="flex items-center gap-1.5 text-xs font-medium text-violet">
                        <Sparkles className="size-3.5" /> Next best action
                      </p>
                      <p className="mt-2 text-sm font-medium">{recommendations[2].title}</p>
                      <p className="mt-1 text-xs leading-relaxed text-paper/55">{recommendations[2].body}</p>
                    </div>
                    <div className="rounded-xl border border-white/8 p-4">
                      <p className="text-sm font-medium">Top campaigns</p>
                      <ul className="mt-3 space-y-2.5">
                        {campaigns.slice(0, 3).map((c) => (
                          <li key={c.name} className="flex items-center gap-3 text-xs">
                            <span className="min-w-0 flex-1 truncate text-paper/75">{c.name}</span>
                            <span className="h-1 w-16 overflow-hidden rounded-full bg-white/10">
                              <span className="block h-full bg-violet" style={{ width: `${c.engagement}%` }} />
                            </span>
                            <span className="tabular w-10 text-right text-paper/50">{c.conversion}%</span>
                          </li>
                        ))}
                      </ul>
                      <a href="#dashboard" className="mt-4 inline-flex items-center gap-1 text-xs text-paper/60 hover:text-paper">
                        Explore the dashboard <ArrowUpRight className="size-3" />
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </WindowFrame>
        </div>
      </Container>
      <div aria-hidden className="relative h-px bg-white/10" />
    </section>
  );
}
