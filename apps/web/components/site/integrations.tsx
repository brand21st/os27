import {
  MessageCircle,
  ShoppingBag,
  MessagesSquare,
  Contact,
  CreditCard,
  Mail,
  Webhook,
  Code2,
  type LucideIcon,
} from "lucide-react";
import { Container, Section, SectionHeader, Logo } from "./primitives";
import { cn } from "@/lib/utils";

type Status = "available" | "planned";

/**
 * Integration roadmap. Flip `status` to "available" as each integration
 * ships. Listing a platform here does not imply a partnership.
 */
const integrations: { icon: LucideIcon; name: string; body: string; status: Status }[] = [
  { icon: MessageCircle, name: "WhatsApp", body: "Send rewards, reminders and offers where customers already chat.", status: "planned" },
  { icon: ShoppingBag, name: "Shopify", body: "Connect online orders to in-store engagement and loyalty.", status: "planned" },
  { icon: MessagesSquare, name: "Vachat", body: "Bring conversations into unified customer profiles.", status: "planned" },
  { icon: Contact, name: "CRM platforms", body: "Sync contacts and campaign activity with your CRM.", status: "planned" },
  { icon: CreditCard, name: "Payment gateways", body: "Tie rewards and offers to completed payments.", status: "planned" },
  { icon: Mail, name: "Email marketing", body: "Send campaign audiences to your email tools.", status: "planned" },
  { icon: Webhook, name: "Webhooks", body: "Trigger your own systems when customers engage.", status: "planned" },
  { icon: Code2, name: "Custom APIs", body: "Build on Engage OS data with a developer API.", status: "planned" },
];

const statusLabel: Record<Status, string> = {
  available: "Available",
  planned: "Planned",
};

export function Integrations() {
  const available = integrations.filter((i) => i.status === "available").length;

  return (
    <Section id="integrations" labelledBy="integrations-title" className="border-t border-rule">
      <Container>
        <SectionHeader
          id="integrations-title"
          title="Connects to the tools you already use."
          description={
            available === 0
              ? "Integrations are on our roadmap and will roll out during early access. Each one is labelled with its current status — nothing listed here implies a partnership."
              : "Each integration is labelled with its current status. Listing a platform here does not imply a partnership."
          }
        />

        <div className="mt-16 grid gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-center">
          {/* hub */}
          <div className="relative mx-auto aspect-square w-full max-w-[380px]" aria-hidden>
            <svg viewBox="0 0 100 100" className="absolute inset-0 size-full">
              {integrations.map((_, i) => {
                const a = ((i / integrations.length) * 360 - 90) * (Math.PI / 180);
                return (
                  <line
                    key={i}
                    x1="50"
                    y1="50"
                    x2={50 + 40 * Math.cos(a)}
                    y2={50 + 40 * Math.sin(a)}
                    stroke="#d6d6d1"
                    strokeWidth="0.4"
                    strokeDasharray="1 1.5"
                  />
                );
              })}
              <circle cx="50" cy="50" r="40" fill="none" stroke="#e3e3df" strokeWidth="0.4" />
            </svg>
            {integrations.map((it, i) => {
              const a = ((i / integrations.length) * 360 - 90) * (Math.PI / 180);
              return (
                <span
                  key={it.name}
                  className={cn(
                    "absolute flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-2xl border bg-white",
                    it.status === "available" ? "border-violet text-violet" : "border-dashed border-ink/25 text-ink/55",
                  )}
                  style={{ left: `${50 + 40 * Math.cos(a)}%`, top: `${50 + 40 * Math.sin(a)}%` }}
                >
                  <it.icon className="size-5" strokeWidth={1.75} />
                </span>
              );
            })}
            <span className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center rounded-2xl bg-ink px-4 py-3 text-paper shadow-xl">
              <Logo />
            </span>
          </div>

          <div>
            <div className="mb-4 flex items-center gap-4 text-xs text-graphite">
              <span className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-violet" /> Available
              </span>
              <span className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full border border-dashed border-ink/40" /> Planned
              </span>
            </div>
            <ul className="grid gap-px overflow-hidden rounded-3xl border border-rule bg-rule sm:grid-cols-2">
              {integrations.map((it) => (
                <li key={it.name} className="flex gap-4 bg-paper p-5">
                  <it.icon className="mt-0.5 size-5 shrink-0 text-ink/70" strokeWidth={1.75} aria-hidden />
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {it.name}
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px] font-medium",
                          it.status === "available"
                            ? "bg-violet-soft text-violet-deep"
                            : "border border-dashed border-ink/25 text-graphite",
                        )}
                      >
                        {statusLabel[it.status]}
                      </span>
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-graphite">{it.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Container>
    </Section>
  );
}
