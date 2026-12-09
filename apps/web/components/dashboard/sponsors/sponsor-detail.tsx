"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, Download, Handshake, Pencil, ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { Sponsor, SponsorReport } from "@/lib/dashboard/contracts";
import { downloadFile, formatDate, formatNumber, toCsv } from "@/lib/dashboard/format";
import { useDeleteSponsor, useSponsor, useSponsorReport } from "@/lib/dashboard/sponsor-queries";
import { Panel } from "../overview/panels";
import { formatDateTime } from "../settings/audit-shared";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { PLACEMENT, SponsorStatusBadge, ValueKind, rupees } from "./shared";

const KIND_WORD = {
  measured: "Measured",
  estimated: "Estimated",
  unavailable: "Not available",
  suppressed: "Hidden for privacy",
};

function reportCsv(r: SponsorReport) {
  const rows: (string | number | null)[][] = [
    ["Sponsor report", r.sponsor.name],
    ["Period", `${r.period.from ?? "start"} to ${r.period.to}`],
    ["Generated", r.generatedAt],
    ["Privacy", `Counts under ${r.privacyThreshold} are withheld. No customer-level data.`],
    [],
    ["Metric", "Value", "Type", "Note"],
    ...r.metrics.map((m) => [m.label, m.value, KIND_WORD[m.kind], m.note]),
    [],
    ["Placement", "Type", "Impressions"],
    ...r.placements.map((p) => [
      p.label,
      PLACEMENT[p.kind].label,
      p.measurable ? p.impressions : "Not measurable",
    ]),
    [],
    ["Funded reward", "Claims", "Redeemed"],
    ...r.rewards.map((x) => [
      x.name,
      x.suppressed ? "Hidden" : x.claims,
      x.suppressed ? "Hidden" : x.redeemed,
    ]),
    [],
    ["Campaign", "Contributed (INR)"],
    ...r.campaigns.map((c) => [c.name, c.contributed]),
  ];
  return toCsv(rows);
}

export function Report({ s }: { s: Sponsor }) {
  const report = useSponsorReport(s.id, s.status !== "prospect");
  if (s.status === "prospect")
    return (
      <p className="text-sm text-muted-foreground">Results start once the sponsorship is active.</p>
    );
  if (report.isPending) return <Skeleton className="h-48" />;
  if (report.error)
    return (
      <QueryErrorState
        error={report.error}
        endpoint="GET /api/v1/sponsors/:id/report"
        onRetry={() => report.refetch()}
        className="py-8"
      />
    );
  const r = report.data;
  if (r.period.from && r.period.from > r.period.to)
    return (
      <p className="text-sm text-muted-foreground">
        The sponsorship starts on {formatDate(r.period.from)}. Results appear once it begins.
      </p>
    );
  return (
    <>
      <dl className="divide-y text-sm">
        {r.metrics.map((m) => (
          <div key={m.key} className="grid gap-1 py-2.5 first:pt-0 sm:grid-cols-[1fr_8rem]">
            <dt>
              {m.label}
              <span className="block text-xs text-muted-foreground">{m.note}</span>
            </dt>
            <dd className="sm:text-right">
              <span className="block text-base font-semibold tabular-nums">
                {m.value === null
                  ? "—"
                  : m.key === "contributed"
                    ? rupees(m.value)
                    : formatNumber(m.value)}
              </span>
              <ValueKind kind={m.kind} />
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <p className="text-xs text-muted-foreground">
          {r.period.from ? formatDate(r.period.from) : "Start"} – {formatDate(r.period.to)} ·
          generated {formatDateTime(r.generatedAt)}
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            downloadFile(
              `sponsor-report-${s.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${r.period.to}.csv`,
              reportCsv(r),
            )
          }
        >
          <Download /> Download report (CSV)
        </Button>
      </div>
    </>
  );
}

function Detail({ s }: { s: Sponsor }) {
  const { demo } = useWorkspace();
  const can = useCanWrite("sponsors");
  const router = useRouter();
  const del = useDeleteSponsor();
  const [confirm, setConfirm] = useState(false);
  const contributed = s.contributions.reduce((a, c) => a + c.amount, 0);

  return (
    <div className="space-y-5">
      <Link
        href="/dashboard/sponsors"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Sponsors
      </Link>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {s.name} <SponsorStatusBadge status={s.status} /> {demo && <DemoBadge />}
          </h1>
          <p className="text-sm text-muted-foreground">
            {s.package ? `${s.package.name} package` : "No package"}
            {s.startsAt &&
              ` · ${formatDate(s.startsAt)} – ${s.endsAt ? formatDate(s.endsAt) : "open"}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can.allowed ? (
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<Link href={`/dashboard/sponsors/${s.id}/edit`} />}
            >
              <Pencil /> Edit
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled title={can.reason}>
              <Pencil /> Edit
            </Button>
          )}
          {s.status === "prospect" && (
            <Button
              size="sm"
              variant="ghost"
              disabled={!can.allowed}
              title={can.reason}
              onClick={() => setConfirm(true)}
            >
              <Trash2 /> Delete
            </Button>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["Contract", s.contractValue === null ? "—" : rupees(s.contractValue)],
            ["Contributed to campaigns", contributed ? rupees(contributed) : "—"],
            ["Placements", String(s.placements.length)],
            ["Funded rewards", String(s.rewards.length)],
          ] as const
        ).map(([label, v]) => (
          <div key={label} className="rounded-lg border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-lg font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="grid items-start gap-3 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Panel title="Sponsor report">
            <Report s={s} />
          </Panel>
          <Panel title="Brand placements">
            {s.placements.length === 0 ? (
              <p className="text-sm text-muted-foreground">No placements yet.</p>
            ) : (
              <ul className="divide-y text-sm">
                {s.placements.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                  >
                    <span>
                      {p.label}
                      <span className="block text-xs text-muted-foreground">
                        {PLACEMENT[p.kind].label}
                      </span>
                    </span>
                    <span className="text-right text-xs text-muted-foreground">
                      {!PLACEMENT[p.kind].measurable ? (
                        "Not measurable"
                      ) : p.impressions === null ? (
                        "Not counted yet"
                      ) : (
                        <>
                          <span className="block text-sm font-medium text-foreground tabular-nums">
                            {formatNumber(p.impressions)}
                          </span>
                          impressions
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Campaign contributions">
            {s.contributions.length === 0 ? (
              <p className="text-sm text-muted-foreground">No contributions recorded.</p>
            ) : (
              <ul className="divide-y text-sm">
                {s.contributions.map((c) => (
                  <li
                    key={c.id}
                    className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                  >
                    <span>
                      <Link
                        href={`/dashboard/campaigns/${c.campaign.id}`}
                        className="font-medium hover:underline"
                      >
                        {c.campaign.name}
                      </Link>
                      <span className="block text-xs text-muted-foreground">
                        {c.kind === "cash" ? "Cash" : "In kind"}
                        {c.note && ` · ${c.note}`}
                      </span>
                    </span>
                    <span className="tabular-nums">{rupees(c.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
        <div className="space-y-3">
          <Panel title="Contact">
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Name</dt>
                <dd>{s.contact.name || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Email</dt>
                <dd className="break-all">{s.contact.email || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Phone</dt>
                <dd>{s.contact.phone || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Website</dt>
                <dd className="break-all">
                  {s.website ? (
                    <a
                      href={s.website}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hover:underline"
                    >
                      {s.website.replace(/^https:\/\//, "")}
                    </a>
                  ) : (
                    "—"
                  )}
                </dd>
              </div>
              {s.notes && (
                <div>
                  <dt className="text-xs text-muted-foreground">Notes</dt>
                  <dd className="whitespace-pre-line">{s.notes}</dd>
                </div>
              )}
            </dl>
          </Panel>
          <Panel title="Funded rewards">
            {s.rewards.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                None. To link one, set the sponsor on a{" "}
                <Link href="/dashboard/rewards" className="underline">
                  sponsor reward
                </Link>{" "}
                to “{s.name}”.
              </p>
            ) : (
              <ul className="space-y-1 text-sm">
                {s.rewards.map((r) => (
                  <li key={r.id}>
                    <Link href={`/dashboard/rewards/${r.id}`} className="hover:underline">
                      {r.name}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="What the sponsor sees">
            <p className="flex gap-2 text-sm">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>
                Team members with the Sponsor role can read this report: combined figures only, with
                counts under 10 hidden. They never see names, contact details or individual
                activity.{" "}
                <Link href="/dashboard/team" className="underline">
                  Manage the team
                </Link>
              </span>
            </p>
          </Panel>
        </div>
      </div>

      {confirm && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Delete {s.name}?</DialogTitle>
              <DialogDescription>
                It’s only a prospect, so nothing else refers to it. This can’t be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button
                variant="destructive"
                disabled={del.isPending}
                onClick={() =>
                  del.mutate(s.id, { onSuccess: () => router.push("/dashboard/sponsors") })
                }
              >
                {del.isPending ? "Deleting…" : "Delete"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function SponsorDetail() {
  const { id } = useParams<{ id: string }>();
  const { data, error, isPending, refetch } = useSponsor(id);
  if (isPending) return <Skeleton className="h-96" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/sponsors/:id"
        onRetry={() => refetch()}
        className="py-16"
      />
    );
  if (!data)
    return (
      <StatePanel icon={<Handshake />} title="Sponsor not found" className="py-16">
        It may have been deleted, or it belongs to another organisation.
      </StatePanel>
    );
  return <Detail key={data.id} s={data} />;
}
