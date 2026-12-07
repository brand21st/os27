"use client";

import * as React from "react";
import { motion, useInView, useReducedMotion } from "motion/react";
import {
  Store,
  QrCode,
  UserRound,
  Gift,
  BadgePercent,
  Repeat2,
  ShoppingBag,
  UtensilsCrossed,
  Building2,
  Presentation,
  PartyPopper,
  MapPin,
} from "lucide-react";
import { Container, Section, SectionHeader } from "./primitives";
import { cn } from "@/lib/utils";

const journey = [
  { icon: Store, title: "Physical store", body: "A customer walks in." },
  { icon: QrCode, title: "QR scan", body: "They scan at the counter." },
  { icon: UserRound, title: "Digital profile", body: "They're no longer anonymous." },
  { icon: Gift, title: "Reward", body: "An instant thank-you." },
  { icon: BadgePercent, title: "Personalised offer", body: "Sent at the right moment." },
  { icon: Repeat2, title: "Repeat visit", body: "They come back." },
];

const useCases = [
  { icon: ShoppingBag, title: "Retail stores", body: "Scan-to-join loyalty at the till, with points that bring shoppers back." },
  { icon: UtensilsCrossed, title: "Restaurants", body: "Table QR codes for feedback, rewards and a reason to return next week." },
  { icon: Building2, title: "Shopping malls", body: "Mall-wide hunts that move visitors between stores and floors." },
  { icon: Presentation, title: "Exhibitions", body: "Booth check-ins that turn visitors into qualified, followed-up leads." },
  { icon: PartyPopper, title: "Festivals", body: "Digital passports, challenges and prizes across the whole event." },
  { icon: MapPin, title: "Local businesses", body: "Simple scan-and-win campaigns that build a customer list from day one." },
];

export function OfflineOnline() {
  const ref = React.useRef<HTMLOListElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.5 });
  const reduce = useReducedMotion();
  const [step, setStep] = React.useState(0);
  // With reduced motion, show the whole journey at once instead of animating.
  const lit = reduce ? journey.length : step;

  React.useEffect(() => {
    if (!inView || reduce) return;
    let i = 0;
    const id = window.setInterval(() => {
      i += 1;
      setStep(i);
      if (i >= journey.length) window.clearInterval(id);
    }, 380);
    return () => window.clearInterval(id);
  }, [inView, reduce]);

  const progress = lit <= 1 ? 0 : (lit - 1) / (journey.length - 1);

  return (
    <Section id="offline-to-online" labelledBy="o2o-title" className="border-t border-rule">
      <Container>
        <SectionHeader
          id="o2o-title"
          title="Make your offline business intelligent."
          description="Every walk-in can become a known, reachable customer. One scan connects the physical visit to everything that happens next."
        />

        <div className="dot-grid-light mt-16 rounded-3xl border border-rule bg-white p-6 shadow-[0_30px_80px_-50px_rgb(0_0_0/0.3)] sm:p-10">
          <ol
            ref={ref}
            className="relative grid gap-6 md:grid-cols-6 md:gap-3"
            aria-label="Offline to online customer journey"
          >
            {/* track: vertical on mobile, horizontal on desktop */}
            <span aria-hidden className="absolute bottom-6 left-[23px] top-6 w-px bg-rule md:bottom-auto md:left-[8.33%] md:right-[8.33%] md:top-[23px] md:h-px md:w-auto" />
            <motion.span
              aria-hidden
              className="absolute left-[23px] top-6 hidden w-px origin-top bg-violet max-md:block"
              style={{ height: "calc(100% - 48px)" }}
              initial={false}
              animate={{ scaleY: progress }}
              transition={{ duration: 0.38, ease: "linear" }}
            />
            <motion.span
              aria-hidden
              className="absolute left-[8.33%] right-[8.33%] top-[23px] hidden h-px origin-left bg-violet md:block"
              initial={false}
              animate={{ scaleX: progress }}
              transition={{ duration: 0.38, ease: "linear" }}
            />

            {journey.map((j, i) => {
              const on = i < lit;
              return (
                <li key={j.title} className="relative flex items-start gap-4 md:flex-col md:items-center md:text-center">
                  <span
                    className={cn(
                      "relative z-10 flex size-12 shrink-0 items-center justify-center rounded-full border transition-all duration-500",
                      on
                        ? "border-violet bg-violet text-white shadow-[0_0_28px_rgb(123_97_255/0.55)]"
                        : "border-rule bg-white text-ink/35",
                    )}
                  >
                    <j.icon className="size-5" strokeWidth={1.75} aria-hidden />
                  </span>
                  <div className="pt-1.5 md:pt-0">
                    <p className={cn("text-[15px] font-medium transition-colors duration-500", on ? "text-ink" : "text-ink/40")}>
                      {j.title}
                    </p>
                    <p className="mt-0.5 text-sm text-graphite">{j.body}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        <h3 className="mt-20 text-xl font-semibold tracking-tight">Built for places where customers show up in person</h3>
        <ul className="mt-6 grid gap-px overflow-hidden rounded-3xl border border-rule bg-rule sm:grid-cols-2 lg:grid-cols-3">
          {useCases.map((u) => (
            <li key={u.title} className="bg-paper p-6 transition-colors hover:bg-white sm:p-7">
              <u.icon className="size-5 text-violet" strokeWidth={1.75} aria-hidden />
              <p className="mt-4 font-medium tracking-tight">{u.title}</p>
              <p className="mt-1.5 text-[15px] leading-relaxed text-graphite">{u.body}</p>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}
