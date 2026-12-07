import { Plus } from "lucide-react";
import { Container, Section, SectionHeader } from "./primitives";

const faqs = [
  {
    q: "Is Engage OS available today?",
    a: "Engage OS is in private early access. Join the waitlist and we'll invite businesses in batches as we open the platform.",
  },
  {
    q: "Do my customers need to download an app?",
    a: "No. Customers scan a QR code or open a link, and the campaign runs in their phone's browser.",
  },
  {
    q: "How much will it cost?",
    a: "Pricing will be announced at launch. Waitlist members will see plans first, and you can book a demo to talk through your needs.",
  },
  {
    q: "Are the numbers on this page real?",
    a: "No. Every dashboard, chart and figure on this page uses sample data to show how the product works. They're labelled as demo data, and the festival campaign is a proposed concept.",
  },
  {
    q: "Which integrations are supported?",
    a: "WhatsApp, Shopify, Vachat, CRM platforms, payment gateways, email marketing, webhooks and custom APIs are on the roadmap. The integrations section shows the current status of each.",
  },
  {
    q: "Can I use Engage OS for more than one business or brand?",
    a: "Yes. Agencies and enterprises will be able to manage multiple brands and locations from one account.",
  },
];

export function Faq() {
  return (
    <Section id="resources" labelledBy="faq-title" className="border-t border-rule">
      <Container>
        <SectionHeader
          id="faq-title"
          title="Questions, answered."
          description="Can't find what you're looking for? Book a demo and ask us directly."
        />
        <div className="mt-14 divide-y divide-rule border-y border-rule">
          {faqs.map((f) => (
            <details key={f.q} className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-6 text-lg font-medium tracking-tight focus-visible:outline-2 focus-visible:outline-violet [&::-webkit-details-marker]:hidden">
                {f.q}
                <Plus className="size-5 shrink-0 text-graphite transition-transform duration-200 group-open:rotate-45" aria-hidden />
              </summary>
              <p className="-mt-2 max-w-2xl pb-6 text-[15px] leading-relaxed text-graphite">{f.a}</p>
            </details>
          ))}
        </div>
      </Container>
    </Section>
  );
}
