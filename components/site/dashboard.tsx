import { Sparkles, ArrowUpRight, ArrowDownRight, Calendar } from "lucide-react";
import { Container, Section, SectionHeader, DemoTag } from "./primitives";
import { EngagementTrend, ConversionBars } from "./charts";
import { kpis, campaigns, recommendations, journey } from "@/lib/demo-data";
import { cn } from "@/lib/utils";

const statusStyle: Record<string, string> = {
  Live: "bg-violet-soft text-violet-deep",
  Testing: "bg-paper text-ink ring-1 ring-rule",
  Paused: "bg-paper text-graphite",
};

export function Dashboard() {
  return (
    <Section id="dashboard" labelledBy="dashboard-title" className="border-t border-rule">
      <Container>
        <SectionHeader
          id="dashboard-title"
          title="Know what's working. Know what to do next."
          description="Every campaign, scan and customer in one live view — with the next move suggested right beside the numbers."
        />

        <div className="mt-16 overflow-hidden rounded-3xl border border-rule bg-white shadow-[0_40px_80px_-50px_rgb(0_0_0/0.35)]">
          {/* toolbar */}
          <div className="flex flex-wrap items-center gap-3 border-b border-rule px-5 py-4 sm:px-6">
            <p className="font-semibold tracking-tight">Growth overview</p>
            <DemoTag className="text-ink/70" />
            <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-paper px-3 py-1.5 text-xs text-graphite">
              <Calendar className="size-3.5" aria-hidden /> Last 7 days
            </span>
          </div>

          {/* KPIs */}
          <dl className="grid grid-cols-2 gap-px border-b border-rule bg-rule sm:grid-cols-4 lg:grid-cols-7 [&>div:last-child]:col-span-2 lg:[&>div:last-child]:col-span-1">
            {kpis.map((k) => (
              <div key={k.label} className="bg-white p-5">
                <dt className="text-xs text-graphite">{k.label}</dt>
                <dd className="tabular mt-2 text-2xl font-semibold tracking-tight">{k.value}</dd>
                <dd className={cn("tabular mt-1 flex items-center gap-0.5 text-xs", k.up ? "text-violet-deep" : "text-graphite")}>
                  {k.up ? <ArrowUpRight className="size-3" aria-hidden /> : <ArrowDownRight className="size-3" aria-hidden />}
                  {k.delta}
                </dd>
              </div>
            ))}
          </dl>

          <div className="grid grid-cols-[minmax(0,1fr)] gap-px bg-rule lg:grid-cols-3">
            <div className="bg-white p-5 sm:p-6 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">Engagement and QR scans</p>
                <div className="flex gap-3 text-[11px] text-graphite">
                  <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 bg-violet" />Engagements</span>
                  <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 border-t border-dashed border-ink/60" />QR scans</span>
                </div>
              </div>
              <div className="mt-4">
                <EngagementTrend tone="light" height={260} />
              </div>
            </div>
            <div className="bg-white p-5 sm:p-6">
              <p className="text-sm font-medium">Daily conversions</p>
              <div className="mt-4">
                <ConversionBars height={260} />
              </div>
            </div>

            <div className="bg-white p-5 sm:p-6 lg:col-span-2">
              <p className="text-sm font-medium">Campaign performance</p>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[520px] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-graphite">
                      <th scope="col" className="pb-3 font-normal">Campaign</th>
                      <th scope="col" className="pb-3 font-normal">Channel</th>
                      <th scope="col" className="pb-3 font-normal">Engagement</th>
                      <th scope="col" className="pb-3 text-right font-normal">Conversion</th>
                      <th scope="col" className="pb-3 text-right font-normal">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule">
                    {campaigns.map((c) => (
                      <tr key={c.name}>
                        <td className="py-3 pr-3 font-medium">{c.name}</td>
                        <td className="py-3 pr-3 text-graphite">{c.channel}</td>
                        <td className="py-3 pr-3">
                          <span className="flex items-center gap-2">
                            <span className="h-1.5 w-20 overflow-hidden rounded-full bg-paper">
                              <span className="block h-full rounded-full bg-violet" style={{ width: `${c.engagement}%` }} />
                            </span>
                            <span className="tabular text-xs text-graphite">{c.engagement}</span>
                          </span>
                        </td>
                        <td className="tabular py-3 text-right">{c.conversion}%</td>
                        <td className="py-3 text-right">
                          <span className={cn("rounded-full px-2 py-0.5 text-xs", statusStyle[c.status])}>{c.status}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-violet-soft p-5 sm:p-6">
              <p className="flex items-center gap-1.5 text-sm font-medium">
                <Sparkles className="size-4 text-violet" aria-hidden /> AI growth recommendations
              </p>
              <ol className="mt-4 space-y-4">
                {recommendations.map((r, i) => (
                  <li key={r.title} className="grid grid-cols-[auto_minmax(0,1fr)] gap-3">
                    <span className="tabular flex size-6 items-center justify-center rounded-full bg-white text-xs text-violet-deep ring-1 ring-violet/20">{i + 1}</span>
                    <div>
                      <p className="text-sm font-medium">{r.title}</p>
                      <p className="mt-1 text-xs leading-relaxed text-ink/60">{r.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div className="bg-white p-5 sm:p-6 lg:col-span-3">
              <p className="text-sm font-medium">Customer journey</p>
              <p className="mt-1 text-xs text-graphite">From first scan to repeat visit</p>
              <ol className="mt-5 space-y-3">
                {journey.map((j, i) => {
                  const pct = (j.value / journey[0].value) * 100;
                  return (
                    <li key={j.stage} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-3 text-sm sm:grid-cols-[12rem_minmax(0,1fr)_7rem]">
                      <span className="truncate text-ink/75">{j.stage}</span>
                      <span className="h-7 overflow-hidden rounded-md bg-paper">
                        <span
                          className="block h-full rounded-md bg-violet"
                          style={{ width: `${pct}%`, opacity: 1 - i * 0.12 }}
                        />
                      </span>
                      <span className="tabular text-right">
                        {j.value.toLocaleString("en-US")}
                        <span className="ml-2 hidden text-xs text-graphite sm:inline">{pct.toFixed(0)}%</span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        </div>
      </Container>
    </Section>
  );
}
