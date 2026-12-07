import { Store, ShoppingCart, PartyPopper, Briefcase, Building } from "lucide-react";
import { Container, Section, SectionHeader } from "./primitives";
import { cn } from "@/lib/utils";

const solutions = [
  {
    icon: Store,
    title: "Small businesses",
    line: "Build customer relationships and increase repeat sales.",
    points: ["Scan-to-join loyalty", "WhatsApp follow-ups", "Simple monthly insights"],
  },
  {
    icon: ShoppingCart,
    title: "Retail & e-commerce",
    line: "Connect customer experiences across every channel.",
    points: ["In-store to online profiles", "Shopping rewards", "Behaviour-based retargeting"],
  },
  {
    icon: PartyPopper,
    title: "Events & festivals",
    line: "Turn visitors into active participants.",
    points: ["Digital passports and hunts", "Sponsor and vendor analytics", "Post-event follow-up"],
  },
  {
    icon: Briefcase,
    title: "Agencies",
    line: "Manage multiple brands and measurable campaigns.",
    points: ["Multi-brand workspaces", "Client-ready reporting", "Reusable templates"],
  },
  {
    icon: Building,
    title: "Enterprises",
    line: "Build intelligent customer engagement at scale.",
    points: ["Multi-location rollout", "Roles and permissions", "APIs and custom integrations"],
  },
];

export function Solutions() {
  return (
    <Section id="solutions" labelledBy="solutions-title" className="border-t border-rule">
      <Container>
        <SectionHeader
          id="solutions-title"
          title="Built for every business that meets customers."
          description="From a single café to a multi-city retail chain, Engage OS scales with the way you work."
        />

        <ul className="mt-16 grid gap-4 md:grid-cols-2 lg:grid-cols-6">
          {solutions.map((s, i) => (
            <li
              key={s.title}
              className={cn(
                "group flex flex-col rounded-3xl border border-rule bg-white p-6 transition-colors hover:border-ink/25 sm:p-7",
                i < 2 ? "lg:col-span-3" : "lg:col-span-2",
                i === 4 && "md:col-span-2 lg:col-span-2",
              )}
            >
              <span className="flex size-10 items-center justify-center rounded-xl bg-paper text-ink transition-colors group-hover:bg-violet group-hover:text-white">
                <s.icon className="size-5" strokeWidth={1.75} aria-hidden />
              </span>
              <h3 className="mt-6 text-xl font-semibold tracking-tight">{s.title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-graphite">{s.line}</p>
              <ul className="mt-6 space-y-2 border-t border-rule pt-5 text-sm">
                {s.points.map((p) => (
                  <li key={p} className="flex items-center gap-2.5">
                    <span aria-hidden className="size-1 rounded-full bg-violet" />
                    {p}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}
