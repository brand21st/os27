"use client";

import * as React from "react";
import { AnimatePresence, motion, useInView, useReducedMotion } from "motion/react";
import { Check, Star, Sparkles, Heart, Share2, Camera, Users, Gift, Bell, MessageCircle } from "lucide-react";
import { Container, Section, SectionHeader, DemoTag } from "./primitives";
import { Marquee, Reveal, AnimatedNumber } from "./motion";
import {
  InstagramIcon,
  WhatsAppIcon,
  FacebookIcon,
  YouTubeIcon,
  GoogleReviewsIcon,
} from "./social-icons";
import { cn } from "@/lib/utils";

type Platform = {
  key: string;
  name: string;
  icon: (p: React.SVGProps<SVGSVGElement>) => React.ReactElement;
  tint: string;
  metric: string;
  start: number;
  campaigns: { title: string; body: string }[];
  screen: { headline: string; body: string; cta: string; done: string; reward: string };
};

const platforms: Platform[] = [
  {
    key: "instagram",
    name: "Instagram",
    icon: InstagramIcon,
    tint: "from-[#f9ce34]/25 via-[#ee2a7b]/20 to-[#6228d7]/25",
    metric: "followers gained today",
    start: 184,
    campaigns: [
      { title: "Follow to unlock", body: "Customers follow your account to reveal a coupon or prize." },
      { title: "Story share & win", body: "Visitors share a story tagging you for a lucky-draw entry." },
      { title: "Reel & photo contests", body: "Collect user content, let fans vote, reward the best." },
    ],
    screen: {
      headline: "Follow us to unlock 10% off",
      body: "Tap follow, then come back for your coupon. Valid today in store.",
      cta: "Follow on Instagram",
      done: "You're following!",
      reward: "Coupon WELCOME10 unlocked",
    },
  },
  {
    key: "whatsapp",
    name: "WhatsApp",
    icon: WhatsAppIcon,
    tint: "from-[#25d366]/25 to-[#128c7e]/15",
    metric: "contacts opted in today",
    start: 96,
    campaigns: [
      { title: "VIP offers list", body: "Scan to join a WhatsApp list for weekly deals and early access." },
      { title: "Reminders & receipts", body: "Send points balances, reminders and rewards straight to chat." },
      { title: "Refer via WhatsApp", body: "One-tap referral messages that reward both friends." },
    ],
    screen: {
      headline: "Join our VIP list on WhatsApp",
      body: "Get first access to offers and new arrivals. One message a week.",
      cta: "Join on WhatsApp",
      done: "You're on the VIP list!",
      reward: "50 bonus points added",
    },
  },
  {
    key: "facebook",
    name: "Facebook",
    icon: FacebookIcon,
    tint: "from-[#1877f2]/25 to-[#1877f2]/5",
    metric: "page followers gained today",
    start: 72,
    campaigns: [
      { title: "Like & share giveaways", body: "Grow page reach with share-to-enter lucky draws." },
      { title: "Event check-ins", body: "Turn event visitors into page followers with a check-in reward." },
      { title: "Community polls", body: "Ask fans what to launch next and reward every vote." },
    ],
    screen: {
      headline: "Follow our page to enter the lucky draw",
      body: "Winners announced every Sunday on our page.",
      cta: "Follow on Facebook",
      done: "Entry confirmed!",
      reward: "Lucky draw ticket #1,284",
    },
  },
  {
    key: "youtube",
    name: "YouTube",
    icon: YouTubeIcon,
    tint: "from-[#ff0000]/20 to-[#ff0000]/5",
    metric: "subscribers gained today",
    start: 41,
    campaigns: [
      { title: "Subscribe to unlock", body: "Reveal a recipe, tutorial or behind-the-scenes video after subscribing." },
      { title: "Watch & answer", body: "Short quiz about your video — correct answers earn points." },
      { title: "Premiere parties", body: "Reward fans who join your live premiere." },
    ],
    screen: {
      headline: "Subscribe to watch the secret recipe",
      body: "Our chef reveals the signature dish. Subscribers get a free dessert.",
      cta: "Subscribe on YouTube",
      done: "Thanks for subscribing!",
      reward: "Free dessert unlocked",
    },
  },
  {
    key: "google",
    name: "Google reviews",
    icon: GoogleReviewsIcon,
    tint: "from-[#fbbc05]/25 via-[#34a853]/10 to-[#4285f4]/20",
    metric: "reviews collected today",
    start: 12,
    campaigns: [
      { title: "Review at the right moment", body: "Ask happy customers for a review right after a great visit." },
      { title: "Private feedback first", body: "Catch unhappy feedback privately before it goes public." },
      { title: "Thank-you rewards", body: "Thank every reviewer with points or a small treat." },
    ],
    screen: {
      headline: "How was your visit today?",
      body: "Tap the stars to rate us. Every review earns 50 points.",
      cta: "Rate your visit",
      done: "Thank you for your review!",
      reward: "50 points added",
    },
  },
];

const ideas = [
  { icon: Heart, label: "Follow to unlock" },
  { icon: Share2, label: "Share & win" },
  { icon: Camera, label: "Photo contest" },
  { icon: Star, label: "Review & reward" },
  { icon: Users, label: "Tag a friend" },
  { icon: Bell, label: "Subscribe for early access" },
  { icon: MessageCircle, label: "WhatsApp VIP list" },
  { icon: Gift, label: "Reel challenge" },
  { icon: Sparkles, label: "Influencer collab codes" },
];

function PhoneScreen({ p }: { p: Platform }) {
  const reduce = useReducedMotion();
  const ref = React.useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { amount: 0.4 });
  const [count, setCount] = React.useState(p.start);
  const [done, setDone] = React.useState(false);
  const [stars, setStars] = React.useState(0);

  // Live-looking counter while visible (demo).
  React.useEffect(() => {
    if (!inView || reduce) return;
    const id = window.setInterval(() => setCount((c) => c + 1), 1800);
    return () => window.clearInterval(id);
  }, [inView, reduce]);

  const Icon = p.icon;
  const act = () => {
    if (done) return;
    setDone(true);
    setCount((c) => c + 1);
  };

  return (
    <div ref={ref} className="relative mx-auto w-full max-w-[320px]">
      <div className="overflow-hidden rounded-[2.5rem] border-[10px] border-ink bg-white shadow-[0_50px_100px_-40px_rgb(0_0_0/0.4)]">
        <div className={cn("relative h-[560px] bg-gradient-to-br p-5", p.tint)}>
          <div className="flex items-center justify-between text-[11px] text-ink/60">
            <span className="font-medium text-ink">Your Brand</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 backdrop-blur">
              <Icon className="size-3" /> {p.name}
            </span>
          </div>

          <div className="mt-10 rounded-3xl bg-white p-6 text-center shadow-xl shadow-black/5">
            <motion.span
              className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-ink text-white"
              animate={reduce ? undefined : { y: [0, -6, 0] }}
              transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
            >
              <Icon className="size-7" />
            </motion.span>
            <p className="mt-5 text-lg font-semibold leading-snug tracking-tight">{p.screen.headline}</p>
            <p className="mt-2 text-sm leading-relaxed text-graphite">{p.screen.body}</p>

            {p.key === "google" && !done && (
              <div className="mt-5 flex justify-center gap-1" role="group" aria-label="Rate your visit">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-label={`${n} star${n > 1 ? "s" : ""}`}
                    onClick={() => setStars(n)}
                    className="rounded p-0.5 focus-visible:outline-2 focus-visible:outline-violet"
                  >
                    <Star className={cn("size-7 transition-colors", n <= stars ? "fill-[#fbbc05] text-[#fbbc05]" : "text-ink/20")} />
                  </button>
                ))}
              </div>
            )}

            <AnimatePresence mode="wait" initial={false}>
              {!done ? (
                <motion.button
                  key="cta"
                  type="button"
                  onClick={act}
                  disabled={p.key === "google" && stars === 0}
                  exit={{ opacity: 0, scale: 0.95 }}
                  whileTap={{ scale: 0.97 }}
                  className="mt-6 h-11 w-full rounded-full bg-violet text-sm font-medium text-white transition-colors hover:bg-violet-deep disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet"
                >
                  {p.key === "google" && stars > 0 ? "Submit review" : p.screen.cta}
                </motion.button>
              ) : (
                <motion.div
                  key="done"
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ type: "spring", stiffness: 300, damping: 20 }}
                  className="mt-6 rounded-2xl bg-violet-soft p-4"
                  role="status"
                >
                  <p className="flex items-center justify-center gap-1.5 text-sm font-semibold text-violet-deep">
                    <Check className="size-4" aria-hidden /> {p.screen.done}
                  </p>
                  <p className="mt-1 text-xs text-ink/70">{p.screen.reward}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="absolute inset-x-5 bottom-5 rounded-2xl bg-white/85 p-4 backdrop-blur">
            <p className="text-[11px] text-graphite">Live · {p.metric}</p>
            <p className="mt-1 flex items-baseline gap-2">
              <AnimatedNumber value={count} className="text-3xl font-semibold tracking-tight" />
              <span className="flex items-center gap-1 text-xs font-medium text-violet-deep">
                <span className="relative flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-violet opacity-60" />
                  <span className="relative inline-flex size-2 rounded-full bg-violet" />
                </span>
                growing
              </span>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SocialCampaigns() {
  const [active, setActive] = React.useState(0);
  const p = platforms[active];

  return (
    <Section id="social" tone="white" labelledBy="social-title" className="overflow-hidden">
      <Container>
        <SectionHeader
          id="social-title"
          title="Grow your social media with every campaign."
          description="Turn in-store visitors into followers, subscribers and reviewers. Add a social step to any campaign and watch every channel grow together."
        />

        <div className="mt-14 grid gap-12 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-center lg:gap-16">
          <Reveal>
            <div role="tablist" aria-label="Social platforms" className="flex flex-wrap gap-2">
              {platforms.map((x, i) => {
                const on = i === active;
                const Icon = x.icon;
                return (
                  <button
                    key={x.key}
                    role="tab"
                    id={`social-tab-${x.key}`}
                    aria-selected={on}
                    aria-controls="social-panel"
                    onClick={() => setActive(i)}
                    className={cn(
                      "relative inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet",
                      on ? "text-white" : "bg-paper text-ink/70 ring-1 ring-rule hover:text-ink",
                    )}
                  >
                    {on && (
                      <motion.span
                        layoutId="social-pill"
                        className="absolute inset-0 rounded-full bg-ink"
                        transition={{ type: "spring", stiffness: 400, damping: 32 }}
                      />
                    )}
                    <Icon className="relative size-4" />
                    <span className="relative">{x.name}</span>
                  </button>
                );
              })}
            </div>

            <div id="social-panel" role="tabpanel" aria-labelledby={`social-tab-${p.key}`} className="mt-8">
              <AnimatePresence mode="wait" initial={false}>
                <motion.ul
                  key={p.key}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.25 }}
                  className="space-y-3"
                >
                  {p.campaigns.map((c, i) => (
                    <motion.li
                      key={c.title}
                      initial={{ opacity: 0, x: -12 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: 0.05 + i * 0.07, duration: 0.35 }}
                      className="group flex gap-4 rounded-2xl border border-rule bg-white p-5 transition-[border-color,box-shadow,transform] hover:-translate-y-0.5 hover:border-violet/40 hover:shadow-[0_16px_40px_-24px_rgb(123_97_255/0.6)]"
                    >
                      <span className="tabular flex size-8 shrink-0 items-center justify-center rounded-full bg-violet-soft text-sm font-semibold text-violet-deep">
                        {i + 1}
                      </span>
                      <div>
                        <p className="font-medium tracking-tight">{c.title}</p>
                        <p className="mt-1 text-[15px] leading-relaxed text-graphite">{c.body}</p>
                      </div>
                    </motion.li>
                  ))}
                </motion.ul>
              </AnimatePresence>
              <DemoTag className="mt-6 text-ink/70">Phone preview is a demo — try the button</DemoTag>
            </div>
          </Reveal>

          <Reveal delay={0.15}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={p.key}
                initial={{ opacity: 0, rotate: -2, y: 20 }}
                animate={{ opacity: 1, rotate: 0, y: 0 }}
                exit={{ opacity: 0, rotate: 2, y: -20 }}
                transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
              >
                <PhoneScreen p={p} />
              </motion.div>
            </AnimatePresence>
          </Reveal>
        </div>
      </Container>

      <div className="mt-20">
        <Marquee speed={45}>
          {ideas.map((x) => (
            <span
              key={x.label}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-rule bg-paper px-4 py-2 text-sm text-ink/75"
            >
              <x.icon className="size-4 text-violet" aria-hidden /> {x.label}
            </span>
          ))}
        </Marquee>
      </div>
    </Section>
  );
}
