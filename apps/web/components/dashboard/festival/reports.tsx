"use client";

import Link from "next/link";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { FestivalOverview } from "@/lib/dashboard/contracts";
import { useFestivalOverview } from "@/lib/dashboard/festival-queries";
import { downloadFile, formatNumber, toCsv } from "@/lib/dashboard/format";
import { Panel } from "../overview/panels";
import { QueryErrorState } from "../states";
import { FestivalGate, FestivalHeader, METRIC_LABEL, PERIOD_LABEL } from "./shared";

const n = (v: number | null) => (v === null ? "—" : formatNumber(v));
const sum = (xs: (number | null)[]) => xs.reduce<number>((a, x) => a + (x ?? 0), 0);

function exportCsv(o: FestivalOverview) {
  const slug = o.profile.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const rows: (string | number | null)[][] = [
    ["Section", "Name", "Measure", "Value", "Period"],
    ...o.metrics.map((m) => [
      "Festival",
      o.profile.name,
      METRIC_LABEL[m.key].label,
      m.value,
      m.note ?? PERIOD_LABEL[m.period],
    ]),
    ...o.merchants.flatMap((m) => [
      ["Merchant", m.name, "Locations", m.locations, "Right now"],
      ["Merchant", m.name, "Active checkpoints", m.checkpoints, "Right now"],
      ["Merchant", m.name, "QR scans", m.qrScans30d, "Last 30 days"],
      ["Merchant", m.name, "Verified visits", m.verifiedVisits30d, "Last 30 days"],
      ["Merchant", m.name, "Rewards redeemed", m.rewardsRedeemed, "This edition"],
      ["Merchant", m.name, "Sponsor reward claims", m.sponsorClaims, "This edition"],
    ]),
    ...o.sponsors.flatMap((s) => [
      ["Sponsor", s.sponsor, "Claims", s.claims, "This edition"],
      ["Sponsor", s.sponsor, "Used", s.redeemed, "This edition"],
    ]),
  ];
  downloadFile(`${slug}-report.csv`, toCsv(rows));
}

function Reports() {
  const { data, error, isPending, refetch } = useFestivalOverview("all");

  return (
    <div className="space-y-5">
      <FestivalHeader
        profile={data?.profile}
        title="Festival reports"
        description="Results for the whole festival and each merchant, ready to share with organisers and sponsors."
        actions={
          <Button
            size="sm"
            variant="outline"
            disabled={!data}
            onClick={() => data && exportCsv(data)}
          >
            <Download /> Export CSV
          </Button>
        }
      />
      {isPending ? (
        <Skeleton className="h-96" />
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /festivals/:id/overview"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : (
        <>
          <Panel title="Festival totals">
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {data.metrics.map((m) => (
                <div
                  key={m.key}
                  className="flex items-baseline justify-between gap-2 border-b pb-2"
                >
                  <dt className="text-muted-foreground">
                    {METRIC_LABEL[m.key].label}
                    <span className="block text-xs">{m.note ?? PERIOD_LABEL[m.period]}</span>
                  </dt>
                  <dd className="font-semibold tabular-nums">{n(m.value)}</dd>
                </div>
              ))}
            </dl>
          </Panel>

          <Panel title="By merchant">
            <div className="-m-4 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Merchant</TableHead>
                    <TableHead className="text-right">Locations</TableHead>
                    <TableHead className="text-right">Checkpoints</TableHead>
                    <TableHead className="text-right">QR scans, 30 d</TableHead>
                    <TableHead className="text-right">Visits, 30 d</TableHead>
                    <TableHead className="text-right">Redeemed</TableHead>
                    <TableHead className="pr-4 text-right">Sponsor claims</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.merchants.map((m) => (
                    <TableRow key={m.businessId}>
                      <TableCell className="pl-4">
                        <Link
                          href={`/dashboard/businesses/${m.businessId}`}
                          className="hover:underline"
                        >
                          {m.name}
                        </Link>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{m.locations}</TableCell>
                      <TableCell className="text-right tabular-nums">{m.checkpoints}</TableCell>
                      <TableCell className="text-right tabular-nums">{n(m.qrScans30d)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {n(m.verifiedVisits30d)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{m.rewardsRedeemed}</TableCell>
                      <TableCell className="pr-4 text-right tabular-nums">
                        {m.sponsorClaims}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell className="pl-4 font-medium">All merchants</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {sum(data.merchants.map((m) => m.locations))}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {sum(data.merchants.map((m) => m.checkpoints))}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatNumber(sum(data.merchants.map((m) => m.qrScans30d)))}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatNumber(sum(data.merchants.map((m) => m.verifiedVisits30d)))}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {sum(data.merchants.map((m) => m.rewardsRedeemed))}
                    </TableCell>
                    <TableCell className="pr-4 text-right tabular-nums">
                      {sum(data.merchants.map((m) => m.sponsorClaims))}
                    </TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </div>
            <p className="mt-4 text-xs text-muted-foreground">
              Merchant columns only count activity tied to a merchant’s venue, so festival totals
              can be higher (for example, QR codes on festival posters).
            </p>
          </Panel>

          <Panel title="Sponsors">
            {data.sponsors.length === 0 ? (
              <p className="text-sm text-muted-foreground">No sponsored rewards yet.</p>
            ) : (
              <div className="-m-4 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Sponsor</TableHead>
                      <TableHead>Rewards</TableHead>
                      <TableHead className="text-right">Claims</TableHead>
                      <TableHead className="pr-4 text-right">Used</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.sponsors.map((s) => (
                      <TableRow key={s.sponsor}>
                        <TableCell className="pl-4 font-medium">{s.sponsor}</TableCell>
                        <TableCell className="text-sm">
                          {s.rewards.map((r) => r.name).join(", ")}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{s.claims}</TableCell>
                        <TableCell className="pr-4 text-right tabular-nums">{s.redeemed}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}

export function FestivalReportsPage() {
  return (
    <FestivalGate>
      <Reports />
    </FestivalGate>
  );
}
