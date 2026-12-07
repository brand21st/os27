import {
  LayoutDashboard,
  Megaphone,
  QrCode,
  Users,
  Gift,
  Sparkles,
  Settings,
  Share2,
  ArrowUpRight,
} from "lucide-react";
import { Container, DemoTag, WindowFrame } from "./primitives";
import { WaitlistLink } from "./cta-link";
import { ctaClasses } from "@/lib/cta";
import { GrowthLoop } from "./growth-loop";
import { EngagementTrend } from "./charts";
import {
  InstagramIcon,
  WhatsAppIcon,
  FacebookIcon,
  YouTubeIcon,
  GoogleReviewsIcon,
} from "./social-icons";
import { kpis, campaigns, recommendations, socialGrowth } from "@/lib/demo-data";
import { cn } from "@/lib/utils";

const socialIcons = {
  Instagram: InstagramIcon,
  WhatsApp: WhatsAppIcon,
  Facebook: FacebookIcon,
  YouTube: YouTubeIcon,
  Google: GoogleReviewsIcon,
} as const;

const previewKpis = [
  kpis[0],
  kpis[1],
  kpis[3],
  { label: "New social followers", value: "3,048", delta: "+18.6%", up: true },
];

const sidebar = [
  { icon: LayoutDashboard, label: "Overview", on: true },
  { icon: Megaphone, label: "Campaigns" },
  { icon: QrCode, label: "QR codes" },
  { icon: Users, label: "Customers" },
  { icon: Share2, label: "Social growth" },
  { icon: Gift, label: "Rewards" },
  { icon: Sparkles, label: "AI insights" },
  { icon: Settings, label: "Settings" },
];

function SocialGrowth() {
  return (
    <div className="mt-20 grid gap-8 border-t border-rule pt-10 sm:mt-24 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:items-center lg:gap-12">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-balance">
          Your social accounts grow too.
        </h2>
        <p className="mt-3 max-w-sm text-[15px] leading-relaxed text-graphite">
          Add a follow, subscribe or review step to any campaign. Every scan
          can win you a new follower, subscriber or review.
        </p>
        <DemoTag className="mt-4 text-ink/70">Demo data · last 30 days</DemoTag>
      </div>

      <ul className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-rule bg-rule sm:grid-cols-3 lg:grid-cols-5">
        {socialGrowth.map((s, i) => {
          const Icon = socialIcons[s.platform];
          return (
            <li
              key={s.platform}
              className={cn(
                "bg-white p-4 sm:p-5",
                i === socialGrowth.length - 1 && "col-span-2 sm:col-span-1",
              )}
            >
              <p className="flex items-center gap-2 text-sm font-medium">
                <span className="flex size-7 items-center justify-center rounded-lg bg-paper text-ink">
                  <Icon className="size-4" />
                </span>
                {s.platform}
              </p>
              <p className="tabular mt-4 text-2xl font-semibold tracking-tight text-violet-deep">
                {s.gained}
              </p>
              <p className="mt-0.5 text-xs text-graphite">{s.unit}</p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Hero() {
  return (
    <section
      id="top"
      aria-labelledby="hero-title"
      className="relative overflow-hidden bg-white pt-28 text-ink sm:pt-36"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[720px] bg-[radial-gradient(55%_45%_at_75%_20%,rgb(123_97_255/0.12),transparent_70%)]"
      />
      <div aria-hidden className="dot-grid-light pointer-events-none absolute inset-0 [mask-image:linear-gradient(to_bottom,black,transparent_60%)]" />

      <Container className="relative">
        <div className="grid items-center gap-14 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-10">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-rule bg-white py-1 pl-1 pr-3 text-[13px] text-ink/70 shadow-sm">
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

            <p className="mt-7 max-w-xl text-pretty text-lg leading-relaxed text-graphite sm:text-xl">
              Connect your offline and online customers. Launch intelligent
              campaigns, automate engagement, and turn customer data into
              measurable business growth.
            </p>

            <div className="mt-10 flex flex-wrap items-center gap-3">
              <WaitlistLink size="lg">Start growing</WaitlistLink>
              <a href="#platform" className={ctaClasses("secondary", "lg")}>
                See how it works
              </a>
            </div>
          </div>

          <div className="relative">
            <GrowthLoop />
          </div>
        </div>

        <SocialGrowth />
      </Container>

      {/* Dashboard preview */}
      <Container className="relative mt-16 sm:mt-20">
        <div className="relative">
          <div aria-hidden className="absolute -inset-x-10 -top-10 h-40 bg-violet/15 blur-[90px]" />
          <WindowFrame
            title="Engage OS / Overview"
            right={<DemoTag className="text-ink/70" />}
            className="relative rounded-b-none border-b-0 bg-white shadow-[0_-20px_80px_-40px_rgb(0_0_0/0.25)]"
          >
            <div className="grid min-h-[420px] grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)]">
              <aside className="hidden border-r border-rule bg-paper/60 p-3 md:block" aria-label="Dashboard navigation (preview)">
                <ul className="space-y-0.5 text-[13px]">
                  {sidebar.map((s) => (
                    <li
                      key={s.label}
                      className={cn(
                        "flex items-center gap-2.5 rounded-md px-2.5 py-2",
                        s.on ? "bg-white text-ink shadow-sm ring-1 ring-rule" : "text-ink/50",
                      )}
                    >
                      <s.icon className="size-4" strokeWidth={1.75} aria-hidden />
                      {s.label}
                    </li>
                  ))}
                </ul>
              </aside>

              <div className="min-w-0 p-4 sm:p-6">
                <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-rule bg-rule lg:grid-cols-4">
                  {previewKpis.map((k) => (
                    <div key={k.label} className="bg-white p-4">
                      <p className="text-xs text-graphite">{k.label}</p>
                      <p className="tabular mt-2 text-2xl font-semibold tracking-tight">{k.value}</p>
                      <p className={cn("tabular mt-1 text-xs", k.up ? "text-violet-deep" : "text-graphite")}>
                        {k.delta} <span className="text-ink/40">vs last week</span>
                      </p>
                    </div>
                  ))}
                </div>

                <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                  <div className="rounded-xl border border-rule p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium">Engagement, last 7 days</p>
                      <div className="flex gap-3 text-[11px] text-graphite">
                        <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 bg-violet" />Engagements</span>
                        <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 border-t border-dashed border-ink/60" />QR scans</span>
                      </div>
                    </div>
                    <EngagementTrend tone="light" height={210} />
                  </div>

                  <div className="flex flex-col gap-4">
                    <div className="rounded-xl border border-violet/30 bg-violet-soft p-4">
                      <p className="flex items-center gap-1.5 text-xs font-medium text-violet-deep">
                        <Sparkles className="size-3.5" aria-hidden /> Next best action
                      </p>
                      <p className="mt-2 text-sm font-medium">{recommendations[2].title}</p>
                      <p className="mt-1 text-xs leading-relaxed text-ink/60">{recommendations[2].body}</p>
                    </div>
                    <div className="rounded-xl border border-rule p-4">
                      <p className="text-sm font-medium">Top campaigns</p>
                      <ul className="mt-3 space-y-2.5">
                        {campaigns.slice(0, 3).map((c) => (
                          <li key={c.name} className="flex items-center gap-3 text-xs">
                            <span className="min-w-0 flex-1 truncate text-ink/75">{c.name}</span>
                            <span className="h-1 w-16 overflow-hidden rounded-full bg-paper">
                              <span className="block h-full bg-violet" style={{ width: `${c.engagement}%` }} />
                            </span>
                            <span className="tabular w-10 text-right text-graphite">{c.conversion}%</span>
                          </li>
                        ))}
                      </ul>
                      <a href="#dashboard" className="mt-4 inline-flex items-center gap-1 text-xs text-graphite hover:text-ink">
                        Explore the dashboard <ArrowUpRight className="size-3" aria-hidden />
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </WindowFrame>
        </div>
      </Container>
      <div aria-hidden className="relative h-px bg-rule" />
    </section>
  );
}
