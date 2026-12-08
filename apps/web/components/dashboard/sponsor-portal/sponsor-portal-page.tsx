"use client";

import { useState } from "react";
import { Handshake, ShieldCheck } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { formatNumber } from "@/lib/dashboard/format";
import { useSponsorReport, useSponsors } from "@/lib/dashboard/sponsor-queries";
import type { Sponsor } from "@/lib/dashboard/contracts";
import { Pick } from "../automations/shared";
import { Panel } from "../overview/panels";
import { PLACEMENT, SponsorStatusBadge, rupees } from "../sponsors/shared";
import { Report } from "../sponsors/sponsor-detail";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";

/*
 * Sponsor portal (spec §19). A sponsor sees only their own sponsorship: the campaigns they fund,
 * the rewards they fund and aggregate results. With a real sponsor account the API returns just
 * that sponsor (GET /sponsors is scoped to the caller), and the report never carries
 * customer-level rows; counts under the privacy threshold are withheld.
 */

function FundedRewards({ s }: { s: Sponsor }) {
  const report = useSponsorReport(s.id, s.status !== "prospect");
  const rows = report.data?.rewards;
  if (s.rewards.length === 0)
    return <p className="text-sm text-muted-foreground">No rewards carry your name yet.</p>;
  return (
    <ul className="divide-y text-sm">
      {s.rewards.map((r) => {
        const x = rows?.find((y) => y.id === r.id);
        return (
          <li
            key={r.id}
            className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
          >
            <span className="font-medium">{r.name}</span>
            <span className="text-right text-xs text-muted-foreground">
              {!x ? (
                report.isPending && s.status !== "prospect" ? (
                  "…"
                ) : (
                  "No results yet"
                )
              ) : x.suppressed ? (
                "Hidden for privacy"
              ) : (
                <>
                  <span className="text-sm font-medium text-foreground tabular-nums">
                    {formatNumber(x.claims ?? 0)}
                  </span>{" "}
                  claimed ·{" "}
                  <span className="text-sm font-medium text-foreground tabular-nums">
                    {formatNumber(x.redeemed ?? 0)}
                  </span>{" "}
                  redeemed
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Portal({ s }: { s: Sponsor }) {
  const contributed = s.contributions.reduce((a, c) => a + c.amount, 0);
  const campaigns = [...new Map(s.contributions.map((c) => [c.campaign.id, c.campaign])).values()];
  return (
    <div className="grid items-start gap-3 lg:grid-cols-3">
      <div className="space-y-3 lg:col-span-2">
        <Panel title="Results">
          <Report s={s} />
        </Panel>
        <Panel title="Funded rewards">
          <FundedRewards s={s} />
        </Panel>
      </div>
      <div className="space-y-3">
        <Panel title="Campaigns you support">
          {campaigns.length === 0 ? (
            <p className="text-sm text-muted-foreground">No campaign contributions recorded.</p>
          ) : (
            <ul className="divide-y text-sm">
              {campaigns.map((c) => {
                const own = s.contributions.filter((x) => x.campaign.id === c.id);
                return (
                  <li key={c.id} className="py-2 first:pt-0 last:pb-0">
                    <span className="font-medium">{c.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {own
                        .map((x) => `${x.kind === "cash" ? "Cash" : "In kind"} ${rupees(x.amount)}`)
                        .join(" · ")}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {contributed > 0 && (
            <p className="mt-3 border-t pt-3 text-sm">
              Total contributed <span className="font-semibold">{rupees(contributed)}</span>
            </p>
          )}
        </Panel>
        <Panel title="Where your brand appears">
          {s.placements.length === 0 ? (
            <p className="text-sm text-muted-foreground">No placements yet.</p>
          ) : (
            <ul className="divide-y text-sm">
              {s.placements.map((p) => (
                <li key={p.id} className="py-2 first:pt-0 last:pb-0">
                  {p.label}
                  <span className="block text-xs text-muted-foreground">
                    {PLACEMENT[p.kind].label}
                    {PLACEMENT[p.kind].measurable && p.impressions !== null
                      ? ` · ${formatNumber(p.impressions)} impressions`
                      : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="mt-px size-3.5 shrink-0" />
          You see totals only. No customer names, contact details or individual activity are shared
          with sponsors, and small counts are hidden so no one can be singled out.
        </p>
      </div>
    </div>
  );
}

export function SponsorPortalPage() {
  const { demo } = useWorkspace();
  const sponsors = useSponsors();
  const visible = (sponsors.data ?? []).filter((s) => s.status !== "prospect");
  const [id, setId] = useState<string | null>(null);
  const s =
    visible.find((x) => x.id === id) ??
    visible.find((x) => x.status === "active" && x.rewards.length > 0) ??
    visible.find((x) => x.status === "active") ??
    visible[0];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {s ? s.name : "Sponsor portal"} {s && <SponsorStatusBadge status={s.status} />}
            {demo && <DemoBadge />}
          </h1>
          <p className="text-sm text-muted-foreground">
            What your sponsorship funds and how it’s doing.
          </p>
        </div>
        {demo && visible.length > 1 && s && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <DemoBadge label="Demo" /> Viewing as
            <Pick
              aria-label="Demo sponsor"
              value={s.id}
              onChange={setId}
              items={visible.map((x) => ({ value: x.id, label: x.name }))}
              className="min-w-44"
            />
          </div>
        )}
      </div>
      {sponsors.isPending ? (
        <Skeleton className="h-72" />
      ) : sponsors.error ? (
        <QueryErrorState
          error={sponsors.error}
          endpoint="GET /api/v1/sponsors"
          onRetry={() => sponsors.refetch()}
          className="py-16"
        />
      ) : !s ? (
        <StatePanel icon={<Handshake />} title="No sponsorship to show yet" className="py-16">
          Results appear here once the organiser activates your sponsorship.
        </StatePanel>
      ) : (
        <Portal key={s.id} s={s} />
      )}
    </div>
  );
}
