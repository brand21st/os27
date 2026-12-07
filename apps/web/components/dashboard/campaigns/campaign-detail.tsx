"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Copy,
  Eye,
  Gift,
  Map as MapIcon,
  Megaphone,
  Pause,
  Pencil,
  Play,
  QrCode,
  Rocket,
  Ticket,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ApiError } from "@/lib/dashboard/api";
import {
  useCampaign,
  useCampaignAnalytics,
  useCampaignLinks,
} from "@/lib/dashboard/campaign-queries";
import { CAMPAIGN_TYPE_BY_ID } from "@/lib/dashboard/campaign-types";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  CAMPAIGN_OBJECTIVES,
  CampaignConfig,
  type CampaignDetail as Campaign,
  type CampaignLinks,
} from "@/lib/dashboard/contracts";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import { useCampaignAction, type CampaignAction } from "@/lib/dashboard/queries";
import { useRewards } from "@/lib/dashboard/reward-queries";
import { CampaignStatusBadge } from "../campaign-status";
import { Panel } from "../overview/panels";
import { useQrOptions } from "../qr/qr-form";
import { DemoBadge, EmptyState, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { ArchiveDialog, PreviewDialog } from "./campaigns-page";

const AUDIENCE: Record<string, string> = {
  everyone: "Everyone",
  new: "New customers only",
  returning: "Returning customers only",
  segment: "A saved segment",
};
const VERIFICATION: Record<string, string> = {
  merchant_confirm: "Merchant confirms on their device",
  rotating_qr: "Rotating checkpoint code",
  purchase_receipt: "Purchase receipt",
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular">{value}</p>
      <p className="text-xs text-muted-foreground">{sub}</p>
    </div>
  );
}

/** Problems that would stop a publish, from the same schema the editor validates with. */
function setupProblems(c: Campaign) {
  if (!c.config) return ["Set the campaign up first"];
  const r = CampaignConfig.safeParse(c.config);
  return r.success ? [] : [...new Set(r.error.issues.map((i) => i.message))];
}

/* ---------- Overview ---------- */

const SERIES = {
  joined: { label: "Joined", color: "var(--chart-1)" },
  engagements: { label: "Engagements", color: "var(--chart-3)" },
  verified: { label: "Verified", color: "var(--chart-2)" },
} as const;
type SeriesKey = keyof typeof SERIES;

function Activity({ campaign }: { campaign: Campaign }) {
  const { data, error, isPending, refetch } = useCampaignAnalytics(campaign);
  const [key, setKey] = useState<SeriesKey>("joined");
  if (isPending) return <Skeleton className="h-72" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/campaigns/:id/analytics"
        onRetry={() => refetch()}
        className="py-12"
      />
    );
  const maxLoc = Math.max(1, ...data.byLocation.map((l) => l.verifiedVisits));
  const total = data.daily.reduce((a, d) => a + d[key], 0);
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <Panel
        title="Daily activity"
        action={
          <div className="flex rounded-md border p-0.5" role="group" aria-label="Series">
            {(Object.keys(SERIES) as SeriesKey[]).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={key === k}
                onClick={() => setKey(k)}
                className={cn(
                  "rounded px-2 py-0.5 text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  key === k && "bg-muted font-medium text-foreground",
                )}
              >
                {SERIES[k].label}
              </button>
            ))}
          </div>
        }
      >
        {data.daily.length === 0 ? (
          <EmptyState title="No activity yet" className="py-10">
            {campaign.status === "scheduled"
              ? `It starts on ${formatDate(campaign.startsAt)}.`
              : "Activity appears here once the campaign is live."}
          </EmptyState>
        ) : (
          <>
            <p className="mb-3 text-xs text-muted-foreground">
              {formatNumber(total)} {SERIES[key].label.toLowerCase()} over {data.daily.length} day
              {data.daily.length === 1 ? "" : "s"}
            </p>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.daily} margin={{ top: 4, right: 4, bottom: 0, left: -16 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis
                    dataKey="date"
                    tickLine={false}
                    axisLine={false}
                    tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                    tickFormatter={(d: string) =>
                      new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short" })
                    }
                    minTickGap={24}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={40}
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--muted)" }}
                    contentStyle={{
                      background: "var(--popover)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      fontSize: 12,
                      color: "var(--popover-foreground)",
                    }}
                    labelFormatter={(d) => formatDate(String(d))}
                    formatter={(v) => [formatNumber(Number(v)), SERIES[key].label]}
                  />
                  <Bar dataKey={key} fill={SERIES[key].color} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Verified means confirmed by a merchant, checkpoint code or receipt. A scan alone is an
              engagement, not a verified conversion.
            </p>
          </>
        )}
      </Panel>
      <Panel title="Verified visits by location">
        {data.byLocation.length === 0 ? (
          <p className="text-sm text-muted-foreground">No verified visits at a location yet.</p>
        ) : (
          <ul className="space-y-2.5">
            {data.byLocation.map((l) => (
              <li key={l.id} className="space-y-1">
                <div className="flex justify-between gap-2 text-sm">
                  <span className="truncate">{l.name}</span>
                  <span className="font-medium tabular">{formatNumber(l.verifiedVisits)}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-[var(--chart-2)]"
                    style={{ width: `${(l.verifiedVisits / maxLoc) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          All time. Locations of this organisation only.
        </p>
      </Panel>
    </div>
  );
}

/* ---------- Setup ---------- */

function Setup({ campaign, canEdit }: { campaign: Campaign; canEdit: boolean }) {
  const options = useQrOptions();
  const rewards = useRewards({ q: "", type: "all", status: "all" });
  const c = campaign.config;
  if (!c) {
    return (
      <StatePanel icon={<Megaphone />} title="No saved configuration" className="py-12">
        This campaign was created before settings were versioned.
      </StatePanel>
    );
  }
  const loc = new Map(options.locations.map((l) => [l.id, l.name]));
  const rew = new Map((rewards.data ?? []).map((r) => [r.id, r.name]));
  const names = (ids: string[], m: Map<string, string>, none: string) =>
    ids.length ? ids.map((id) => m.get(id) ?? "Unavailable").join(", ") : none;
  const sections: [string, [string, React.ReactNode][]][] = [
    [
      "Goal and audience",
      [
        ["Objective", CAMPAIGN_OBJECTIVES.find((o) => o.value === c.objective)?.label ?? "—"],
        ["Type", CAMPAIGN_TYPE_BY_ID[c.type].label],
        ["Who can join", AUDIENCE[c.audience.scope]],
        [
          "Follow-up messages",
          c.audience.requireMarketingConsent
            ? "Only to customers who opted in"
            : "Anyone who joined",
        ],
      ],
    ],
    [
      "Rules",
      [
        [
          "Dates",
          c.rules.startsAt
            ? `${formatDate(c.rules.startsAt)} – ${c.rules.endsAt ? formatDate(c.rules.endsAt) : "no end date"}`
            : "Not set",
        ],
        [
          "Per customer",
          c.rules.maxParticipationsPerCustomer === 1
            ? "Once"
            : `Up to ${formatNumber(c.rules.maxParticipationsPerCustomer)} times`,
        ],
        ["Visit verification", VERIFICATION[c.rules.verification]],
      ],
    ],
    [
      "Where and what",
      [
        ["Locations", names(c.locationIds, loc, "None chosen")],
        ["Points per verified action", `${formatNumber(c.rewards.pointsPerAction)} pts`],
        ["Rewards", names(c.rewards.rewardIds, rew, "None")],
      ],
    ],
    [
      "Branding",
      [
        ["Headline", c.branding.headline || "—"],
        [
          "Accent colour",
          <span key="c" className="inline-flex items-center gap-2 font-mono text-xs">
            <span
              className="size-4 rounded border"
              style={{ background: c.branding.accentColor }}
              aria-hidden
            />
            {c.branding.accentColor}
          </span>,
        ],
      ],
    ],
  ];
  return (
    <div className="space-y-4">
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {sections.map(([title, rows]) => (
          <Panel key={title} title={title}>
            <dl className="divide-y text-sm">
              {rows.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[10rem_1fr] gap-2 py-1.5">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="min-w-0">{v}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Showing version {campaign.configVersion}.{" "}
        {canEdit
          ? "Editing saves a new version; activity already recorded keeps the version it ran under."
          : `A ${campaign.status} campaign can’t be changed.`}
      </p>
    </div>
  );
}

/* ---------- Linked ---------- */

function LinkList({
  title,
  icon,
  items,
  empty,
}: {
  title: string;
  icon: React.ReactNode;
  items: { key: string; href: string; name: string; meta: string }[];
  empty: React.ReactNode;
}) {
  return (
    <Panel title={`${title} · ${items.length}`}>
      {items.length === 0 ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0">
          {icon}
          <span>{empty}</span>
        </p>
      ) : (
        <ul className="-my-1.5 divide-y">
          {items.map((i) => (
            <li key={i.key} className="flex items-center justify-between gap-3 py-1.5 text-sm">
              <Link href={i.href} className="min-w-0 truncate font-medium hover:underline">
                {i.name}
              </Link>
              <span className="shrink-0 text-right text-xs text-muted-foreground">{i.meta}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Linked({ links }: { links: CampaignLinks }) {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <LinkList
        title="Treasure hunts"
        icon={<MapIcon />}
        items={links.hunts.map((h) => ({
          key: h.id,
          href: `/dashboard/treasure-hunts/${h.id}`,
          name: h.name,
          meta: cap(h.status),
        }))}
        empty="No hunt runs under this campaign."
      />
      <LinkList
        title="QR codes"
        icon={<QrCode />}
        items={links.qrCodes.map((q) => ({
          key: q.id,
          href: `/dashboard/qr/${q.id}`,
          name: q.name,
          meta: `${cap(q.type)} · ${q.scans === null ? "—" : formatNumber(q.scans)} scans in 30 days · ${q.status}`,
        }))}
        empty={
          <>
            No QR codes point at this campaign.{" "}
            <Link href="/dashboard/qr" className="text-primary hover:underline">
              Create one in Smart QR
            </Link>
            .
          </>
        }
      />
      <LinkList
        title="Rewards"
        icon={<Gift />}
        items={links.rewards.map((r) => ({
          key: r.id,
          href: `/dashboard/rewards/${r.id}`,
          name: r.name,
          meta: `${r.via === "config" ? "Offered in this campaign" : "Requires joining this campaign"} · ${r.status}`,
        }))}
        empty="No rewards are offered here or require joining this campaign."
      />
      <LinkList
        title="Coupons"
        icon={<Ticket />}
        items={links.coupons.map((c) => ({
          key: c.id,
          href: `/dashboard/coupons/${c.id}`,
          name: c.name,
          meta: `${c.code} · ${c.status}`,
        }))}
        empty="No coupons are tagged with this campaign."
      />
    </div>
  );
}

function LinkedTab({ id }: { id: string }) {
  const { data, error, isPending, refetch } = useCampaignLinks(id);
  if (isPending) return <Skeleton className="h-56" />;
  if (error)
    return (
      <QueryErrorState
        error={error}
        endpoint="GET /api/v1/campaigns/:id/links"
        onRetry={() => refetch()}
        className="py-12"
      />
    );
  return <Linked links={data} />;
}

/* ---------- History ---------- */

function History({ campaign }: { campaign: Campaign }) {
  const versions = [...campaign.versions].reverse();
  return (
    <Panel title={`Configuration versions · ${versions.length}`}>
      <ol className="-my-2 divide-y">
        {versions.map((v) => (
          <li key={v.version} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-2.5">
            <span className="w-24 shrink-0 text-sm font-medium tabular">
              Version {v.version}
              {v.version === campaign.configVersion && (
                <span className="block text-xs font-normal text-primary">Current</span>
              )}
            </span>
            <span className="min-w-0 flex-1 text-sm">
              {v.changed.length === 0 ? (
                "Created"
              ) : (
                <span className="flex flex-wrap gap-1">
                  {v.changed.map((s) => (
                    <span key={s} className="rounded border bg-muted/50 px-1.5 text-xs">
                      {s}
                    </span>
                  ))}
                </span>
              )}
            </span>
            <span className="text-xs text-muted-foreground">
              {formatDate(v.savedAt)} · {v.savedBy}
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-xs text-muted-foreground">
        Versions are never edited in place. Each point, visit and claim records the version it ran
        under, so reports stay accurate after a change.
      </p>
    </Panel>
  );
}

/* ---------- Page ---------- */

export function CampaignDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { demo } = useWorkspace();
  const { data: c, error, isPending, refetch } = useCampaign(id);
  const links = useCampaignLinks(id);
  const action = useCampaignAction();
  const can = useCanWrite("campaigns");
  const [previewing, setPreviewing] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const back = (
    <Link
      href="/dashboard/campaigns"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" /> Campaigns
    </Link>
  );

  if (isPending) {
    return (
      <div className="space-y-5">
        {back}
        <Skeleton className="h-6 w-64" />
        <div className="grid gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
        <Skeleton className="h-72" />
      </div>
    );
  }

  if (error || !c) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <div className="space-y-5">
        {back}
        {notFound ? (
          <StatePanel icon={<Megaphone />} title="Campaign not found" className="py-16">
            It may have been removed, or belong to another organisation.
          </StatePanel>
        ) : (
          <QueryErrorState
            error={error}
            endpoint="GET /api/v1/campaigns/:id"
            onRetry={() => refetch()}
            className="py-16"
          />
        )}
      </div>
    );
  }

  const info = CAMPAIGN_TYPE_BY_ID[c.type];
  const Icon = info.icon;
  const run = (a: CampaignAction) =>
    action.mutate(
      { id: c.id, action: a },
      { onSuccess: (r) => a === "duplicate" && router.push(`/dashboard/campaigns/${r.id}`) },
    );
  const editable = c.status !== "completed" && c.status !== "archived";
  const problems = c.status === "draft" || c.status === "scheduled" ? setupProblems(c) : [];
  const linkCount = links.data
    ? links.data.hunts.length +
      links.data.qrCodes.length +
      links.data.rewards.length +
      links.data.coupons.length
    : null;

  return (
    <div className="space-y-5">
      {back}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg border bg-muted/50">
            <Icon className="size-5 text-muted-foreground" />
          </span>
          <div className="min-w-0 space-y-1">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
              {c.name} <CampaignStatusBadge status={c.status} />
              {demo && <DemoBadge />}
            </h1>
            <p className="text-sm text-muted-foreground">
              {info.label} ·{" "}
              {c.startsAt
                ? `${formatDate(c.startsAt)} – ${c.endsAt ? formatDate(c.endsAt) : "no end date"}`
                : "No dates set"}{" "}
              · version {c.configVersion}, updated {formatDate(c.updatedAt)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setPreviewing(true)}>
            <Eye /> Preview
          </Button>
          {editable && (
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<Link href={`/dashboard/campaigns/${c.id}/edit`} />}
            >
              <Pencil /> Edit
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={!can.allowed || action.isPending}
            onClick={() => run("duplicate")}
          >
            <Copy /> Duplicate
          </Button>
          {(c.status === "draft" || c.status === "scheduled") && (
            <Button
              size="sm"
              disabled={!can.allowed || action.isPending || problems.length > 0}
              title={problems.length ? "Finish the setup to publish" : undefined}
              onClick={() => run("publish")}
            >
              <Rocket /> {c.status === "scheduled" ? "Start now" : "Publish"}
            </Button>
          )}
          {c.status === "active" && (
            <Button
              size="sm"
              variant="outline"
              disabled={!can.allowed || action.isPending}
              onClick={() => run("pause")}
            >
              <Pause /> Pause
            </Button>
          )}
          {c.status === "paused" && (
            <Button
              size="sm"
              disabled={!can.allowed || action.isPending}
              onClick={() => run("resume")}
            >
              <Play /> Resume
            </Button>
          )}
          {c.status !== "archived" && (
            <Button
              size="sm"
              variant="outline"
              disabled={!can.allowed}
              onClick={() => setArchiving(true)}
            >
              <Archive /> Archive
            </Button>
          )}
        </div>
      </div>
      {!can.allowed && <p className="text-xs text-muted-foreground">{can.reason}</p>}

      {problems.length > 0 && (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <div>
              <p className="font-medium">Finish the setup before publishing</p>
              <ul className="text-muted-foreground">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          </div>
          {editable && (
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<Link href={`/dashboard/campaigns/${c.id}/edit`} />}
            >
              <Pencil /> Finish setup
            </Button>
          )}
        </div>
      )}
      {c.status === "paused" && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
          Paused. Customers can see the campaign, but nobody can join or earn until you resume.
        </p>
      )}
      {c.status === "scheduled" && problems.length === 0 && (
        <p className="rounded-lg border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-sm">
          Scheduled. It goes live automatically on {formatDate(c.startsAt)}.
        </p>
      )}
      {c.status === "archived" && (
        <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          Archived. Customers can’t join or earn, and it’s hidden from the campaign list. Its
          history is kept.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Participants" value={formatNumber(c.participants)} sub="Joined the campaign" />
        <Stat
          label="Engagements"
          value={formatNumber(c.engagements)}
          sub={
            c.participants
              ? `${(c.engagements / c.participants).toFixed(1)} per participant`
              : "Scans, check-ins and entries"
          }
        />
        <Stat
          label="Verified conversions"
          value={formatNumber(c.verifiedConversions)}
          sub={
            c.participants
              ? `${pct(c.verifiedConversions, c.participants)} of participants`
              : "Confirmed by staff, code or receipt"
          }
        />
        <Stat
          label="Budget"
          value={
            c.budget
              ? new Intl.NumberFormat("en-IN", {
                  style: "currency",
                  currency: c.budget.currency,
                  maximumFractionDigits: 0,
                }).format(c.budget.amount)
              : "—"
          }
          sub={
            c.budget && c.verifiedConversions
              ? `${new Intl.NumberFormat("en-IN", {
                  style: "currency",
                  currency: c.budget.currency,
                  maximumFractionDigits: 0,
                }).format(c.budget.amount / c.verifiedConversions)} per verified conversion`
              : c.budget
                ? "Allocated"
                : "No budget set"
          }
        />
      </div>

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="setup">Setup</TabsTrigger>
          <TabsTrigger value="linked">
            Linked
            {linkCount !== null && <span className="text-muted-foreground"> {linkCount}</span>}
          </TabsTrigger>
          <TabsTrigger value="history">
            History <span className="text-muted-foreground"> {c.versions.length}</span>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="mt-4">
          <Activity campaign={c} />
        </TabsContent>
        <TabsContent value="setup" className="mt-4">
          <Setup campaign={c} canEdit={editable} />
        </TabsContent>
        <TabsContent value="linked" className="mt-4">
          <LinkedTab id={c.id} />
        </TabsContent>
        <TabsContent value="history" className="mt-4">
          <History campaign={c} />
        </TabsContent>
      </Tabs>

      <PreviewDialog campaign={previewing ? c : null} onClose={() => setPreviewing(false)} />
      <ArchiveDialog
        campaign={archiving ? c : null}
        pending={action.isPending}
        onCancel={() => setArchiving(false)}
        onConfirm={() =>
          action.mutate({ id: c.id, action: "archive" }, { onSettled: () => setArchiving(false) })
        }
      />
    </div>
  );
}
