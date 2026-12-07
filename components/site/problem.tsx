import { Store, BarChart3, Layers, RotateCcw, HelpCircle, ArrowDown } from "lucide-react";
import { Container, Section, Logo } from "./primitives";

const problems = [
  {
    icon: Store,
    title: "Offline customers are difficult to track",
    body: "Someone buys in your store, leaves, and becomes a stranger again. There's no record of who they are or what brought them in.",
  },
  {
    icon: BarChart3,
    title: "Marketing campaigns lack measurable results",
    body: "Posters, flyers and in-store promotions go out, but nobody can say which one actually drove a visit or a sale.",
  },
  {
    icon: Layers,
    title: "Customer data is scattered across platforms",
    body: "Billing software, social inboxes, spreadsheets and paper loyalty cards each hold a fragment of the same customer.",
  },
  {
    icon: RotateCcw,
    title: "Repeat purchases are hard to earn",
    body: "Winning a first visit is expensive. Without a way to reconnect, most first-time customers never come back.",
  },
  {
    icon: HelpCircle,
    title: "Decisions are based on assumptions",
    body: "Which offer works? Which customers are slipping away? Without data, every marketing call is a guess.",
  },
];

const sources = ["Billing", "WhatsApp", "Instagram", "Spreadsheets", "Loyalty cards", "Website"];

export function Problem() {
  return (
    <Section labelledBy="problem-title" className="bg-paper">
      <Container>
        <h2
          id="problem-title"
          className="type-title max-w-3xl text-balance text-[2.5rem] sm:text-5xl lg:text-[3.5rem]"
        >
          Your customers are everywhere.
          <br />
          Your data shouldn&apos;t be.
        </h2>

        <div className="mt-16 grid gap-12 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:gap-20">
          <ul className="divide-y divide-rule border-y border-rule">
            {problems.map((p) => (
              <li key={p.title} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 py-6">
                <span className="mt-0.5 flex size-9 items-center justify-center rounded-full border border-rule bg-white">
                  <p.icon className="size-4 text-ink/70" strokeWidth={1.75} aria-hidden />
                </span>
                <div>
                  <h3 className="text-[17px] font-medium tracking-tight">{p.title}</h3>
                  <p className="mt-1.5 max-w-prose text-[15px] leading-relaxed text-graphite">{p.body}</p>
                </div>
              </li>
            ))}
          </ul>

          {/* scattered → unified */}
          <div className="relative flex flex-col justify-center" aria-label="Scattered data sources consolidated into Engage OS">
            <div className="dot-grid-light rounded-3xl border border-rule bg-white/60 p-6 sm:p-8">
              <p className="text-sm text-graphite">Today, one customer lives in six places</p>
              <ul className="mt-5 flex flex-wrap gap-2">
                {sources.map((s, i) => (
                  <li
                    key={s}
                    className="rounded-lg border border-dashed border-ink/20 bg-paper px-3 py-1.5 text-sm text-ink/60"
                    style={{ transform: `rotate(${[-2, 1.5, -1, 2, -1.5, 1][i]}deg)` }}
                  >
                    {s}
                  </li>
                ))}
              </ul>

              <div className="my-7 flex items-center gap-3 text-graphite" aria-hidden>
                <span className="h-px flex-1 bg-rule" />
                <ArrowDown className="size-4" />
                <span className="h-px flex-1 bg-rule" />
              </div>

              <div className="rounded-2xl bg-ink p-5 text-paper">
                <Logo className="text-paper" />
                <p className="mt-4 text-[15px] leading-relaxed text-paper/70">
                  One customer profile. Every visit, scan, reward and purchase
                  in one place — ready to act on.
                </p>
              </div>
            </div>
          </div>
        </div>
      </Container>
    </Section>
  );
}
