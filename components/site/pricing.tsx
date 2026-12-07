import { Check } from "lucide-react";
import { Container, Section, SectionHeader } from "./primitives";
import { WaitlistLink } from "./cta-link";
import { cn } from "@/lib/utils";

const tiers = [
  {
    name: "Starter",
    for: "For single-location businesses getting started with customer engagement.",
    features: [
      "QR campaigns and landing pages",
      "Points, coupons and simple rewards",
      "Customer profiles",
      "Campaign analytics",
    ],
    cta: { label: "Join waitlist", intent: "early-access" as const },
  },
  {
    name: "Growth",
    for: "For growing brands running several campaigns across locations and channels.",
    features: [
      "Everything in Starter",
      "Gamification and contests",
      "AI growth recommendations",
      "Retargeting and automation",
      "A/B testing",
    ],
    cta: { label: "Join waitlist", intent: "early-access" as const },
    featured: true,
  },
  {
    name: "Enterprise",
    for: "For malls, chains, agencies and event organisers operating at scale.",
    features: [
      "Everything in Growth",
      "Multi-brand and multi-location",
      "Roles and permissions",
      "Custom integrations and APIs",
      "Dedicated onboarding",
    ],
    cta: { label: "Contact sales", intent: "sales" as const },
  },
];

export function Pricing() {
  return (
    <Section id="pricing" labelledBy="pricing-title" className="border-t border-rule">
      <Container>
        <SectionHeader
          id="pricing-title"
          title="Flexible plans that grow with you."
          description="Pricing will be announced at launch. Join the waitlist and we'll share plans with you first."
        />

        <ul className="mt-16 grid gap-4 lg:grid-cols-3">
          {tiers.map((t) => (
            <li
              key={t.name}
              className={cn(
                "flex flex-col rounded-3xl border p-7 sm:p-8",
                t.featured ? "dark border-ink bg-ink text-paper" : "border-rule bg-white",
              )}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xl font-semibold tracking-tight">{t.name}</h3>
                {t.featured && (
                  <span className="rounded-full bg-violet px-2.5 py-0.5 text-xs font-medium text-white">
                    Most flexible
                  </span>
                )}
              </div>
              <p className={cn("mt-3 text-[15px] leading-relaxed", t.featured ? "text-paper/60" : "text-graphite")}>
                {t.for}
              </p>
              <p className={cn("mt-8 text-sm", t.featured ? "text-paper/50" : "text-graphite")}>
                Price announced at launch
              </p>
              <ul className={cn("mt-6 flex-1 space-y-3 border-t pt-6 text-[15px]", t.featured ? "border-white/10" : "border-rule")}>
                {t.features.map((f) => (
                  <li key={f} className="flex items-start gap-2.5">
                    <Check className="mt-0.5 size-4 shrink-0 text-violet" aria-hidden />
                    {f}
                  </li>
                ))}
              </ul>
              <WaitlistLink
                intent={t.cta.intent}
                variant={t.featured ? "primary" : t.cta.intent === "sales" ? "inverse" : "secondary"}
                size="lg"
                className="mt-8 w-full"
              >
                {t.cta.label}
              </WaitlistLink>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}
