"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Palette,
  Pencil,
  Power,
  PowerOff,
  Printer,
  QrCode,
  TextCursorInput,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/dashboard/api";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  DATE_RANGES,
  QR_COLORS,
  QR_VERIFIES_VISITS,
  type DateRange,
  type QrCodeDetail,
  slugify,
} from "@/lib/dashboard/contracts";
import { designDataUrl, downloadDesignPng, loadImage } from "@/lib/dashboard/qr-design";
import { printQrCodes } from "@/lib/dashboard/qr-render";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import { useQrAnalytics, useQrCode, useSetQrStatus } from "@/lib/dashboard/qr-queries";
import { Panel } from "../overview/panels";
import { DemoBadge, EmptyState, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { DesignedQr } from "./designed-qr";
import { EditDestinationDialog } from "./destination-dialog";
import { RenameQrDialog } from "./rename-dialog";
import { DisableQrDialog } from "./disable-dialog";
import {
  ECC_OPTIONS,
  QR_TYPES,
  QrImage,
  QrStatusBadge,
  QrTypeLabel,
  qrExport,
  shortLinkText,
} from "./shared";

const SERIES = [
  { key: "scans", label: "Scans", color: "var(--chart-1)" },
  { key: "uniqueVisitors", label: "Unique visitors", color: "var(--chart-4)" },
  { key: "verifiedVisits", label: "Verified visits", color: "var(--chart-3)" },
] as const;

function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label="Copy short link"
      onClick={() =>
        navigator.clipboard.writeText(url).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          },
          () => toast.error("Couldn’t copy the link"),
        )
      }
    >
      {copied ? <Check /> : <Copy />}
    </Button>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-2 py-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Studio design inputs for export (the picture is decoded first). */
async function designedImage(qr: QrCodeDetail) {
  const image = qr.designImage ? await loadImage(qr.designImage) : null;
  return { value: qr.shortUrl, ecc: qr.style.ecc, design: qr.design!, image };
}

/** PNG / print of a studio design; plain codes use the regular export. */
const designedExport = {
  async png(qr: QrCodeDetail) {
    if (!qr.design) return qrExport.png(qr);
    try {
      await downloadDesignPng(
        await designedImage(qr),
        4,
        `${slugify(qr.label) || "qr"}-${qr.code}.png`,
      );
    } catch (e) {
      toast.error("Download failed", { description: e instanceof Error ? e.message : undefined });
    }
  },
  async print(qr: QrCodeDetail) {
    if (!qr.design) return qrExport.print([qr]);
    try {
      printQrCodes([qr], { [qr.id]: designDataUrl(await designedImage(qr)) });
    } catch (e) {
      toast.error("That didn’t work in this browser", {
        description: e instanceof Error ? e.message : undefined,
      });
    }
  },
};

function Details({ qr }: { qr: QrCodeDetail }) {
  const colour = qr.design
    ? "Visual design"
    : (QR_COLORS.find((c) => c.value === qr.style.color)?.label ?? qr.style.color);
  const ecc =
    qr.style.ecc === "H"
      ? "High"
      : (ECC_OPTIONS.find((o) => o.value === qr.style.ecc)?.label ?? qr.style.ecc);
  return (
    <dl className="divide-y text-sm">
      <Row label="Short link">
        <span className="flex items-center gap-1">
          <code className="truncate text-xs">{shortLinkText(qr.shortUrl)}</code>
          <CopyLink url={qr.shortUrl} />
        </span>
        {qr.previousShortUrls.length > 0 && (
          <span className="mt-0.5 block text-xs text-muted-foreground">
            Old links still work: {qr.previousShortUrls.map((u) => u.split("/").pop()).join(", ")}
          </span>
        )}
      </Row>
      <Row label="Opens">
        {qr.destination.kind === "default" ? (
          <span>
            {QR_TYPES[qr.type].lands[0].toUpperCase() + QR_TYPES[qr.type].lands.slice(1)}
            <code className="block truncate text-xs text-muted-foreground">
              {qr.destination.url}
            </code>
          </span>
        ) : (
          <a
            href={qr.destination.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 break-all text-primary hover:underline"
          >
            {qr.destination.url} <ExternalLink className="size-3 shrink-0" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        )}
      </Row>
      {qr.campaign && (
        <Row label="Campaign">
          <Link href={`/dashboard/campaigns/${qr.campaign.id}`} className="hover:underline">
            {qr.campaign.name}
          </Link>
        </Row>
      )}
      {qr.business && (
        <Row label="Business">
          <Link href={`/dashboard/businesses/${qr.business.id}`} className="hover:underline">
            {qr.business.name}
          </Link>
        </Row>
      )}
      {qr.location && (
        <Row label="Location">
          <Link href={`/dashboard/locations/${qr.location.id}`} className="hover:underline">
            {qr.location.name}
          </Link>
        </Row>
      )}
      {qr.checkpointName && <Row label="Checkpoint">{qr.checkpointName}</Row>}
      {qr.couponCode && (
        <Row label="Coupon">
          <code>{qr.couponCode}</code>
        </Row>
      )}
      <Row label="Style">
        {colour} · {ecc} error correction
      </Row>
      <Row label="Created">{formatDate(qr.createdAt)}</Row>
    </dl>
  );
}

function Analytics({ qr }: { qr: QrCodeDetail }) {
  const [range, setRange] = useState<DateRange>("30d");
  const { data, error, isPending, isPlaceholderData, refetch } = useQrAnalytics(qr.id, range);
  const verifies = QR_VERIFIES_VISITS[qr.type];
  const series = SERIES.filter((s) => s.key !== "verifiedVisits" || verifies);

  const t = data?.totals;
  const rate =
    t && verifies && t.verifiedVisits !== null && t.scans > 0
      ? Math.round((t.verifiedVisits / t.scans) * 100)
      : null;
  const cards = [
    { label: "Scans", value: t?.scans ?? null, help: "Every time the code was opened" },
    { label: "Unique visitors", value: t?.uniqueVisitors ?? null, help: "Distinct people" },
    verifies
      ? {
          label: "Verified visits",
          value: t?.verifiedVisits ?? null,
          help: rate === null ? "Confirmed at the place" : `${rate}% of scans were verified`,
        }
      : {
          label: "Verified visits",
          value: null,
          help: `${QR_TYPES[qr.type].label} codes don’t verify visits`,
          na: true,
        },
  ];

  return (
    <Panel
      title="Analytics"
      action={
        <Select
          value={range}
          onValueChange={(v) => v && setRange(v as DateRange)}
          items={DATE_RANGES.map((r) => ({ value: r.value, label: r.label }))}
        >
          <SelectTrigger size="sm" className="w-36" aria-label="Date range">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DATE_RANGES.map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    >
      {isPending ? (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
          <Skeleton className="h-64" />
        </div>
      ) : error && !data ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/qr-codes/:id/analytics"
          onRetry={() => refetch()}
          className="py-12"
        />
      ) : (
        <div className={isPlaceholderData ? "space-y-4 opacity-60" : "space-y-4"}>
          <div className="grid gap-3 sm:grid-cols-3">
            {cards.map((c) => (
              <div key={c.label} className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">{c.label}</p>
                <p className="mt-1 text-xl font-semibold tabular">
                  {"na" in c ? (
                    <span className="text-base text-muted-foreground">n/a</span>
                  ) : c.value === null ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    formatNumber(c.value)
                  )}
                </p>
                <p className="text-xs text-muted-foreground">{c.help}</p>
              </div>
            ))}
          </div>
          {data.series.every((p) => p.scans === 0) ? (
            <EmptyState title="No scans in this period" className="h-64">
              Scans appear here as soon as someone opens the code.
            </EmptyState>
          ) : (
            <div
              className="h-64"
              role="img"
              aria-label={`Daily ${series.map((s) => s.label.toLowerCase()).join(", ")} for this code`}
            >
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.series} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis
                    dataKey="date"
                    tickLine={false}
                    axisLine={false}
                    tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                    tickFormatter={(d: string) => formatDate(d)}
                    minTickGap={32}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={48}
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                    tickFormatter={(v: number) => formatNumber(v, { compact: true })}
                  />
                  <ChartTooltip
                    cursor={{ stroke: "var(--border)" }}
                    contentStyle={{
                      background: "var(--popover)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      fontSize: 12,
                      color: "var(--popover-foreground)",
                    }}
                    labelFormatter={(d) => formatDate(String(d))}
                    formatter={(v, name) => [formatNumber(Number(v)), name]}
                  />
                  <Legend
                    iconType="plainline"
                    wrapperStyle={{ fontSize: 12, color: "var(--muted-foreground)" }}
                    // Recharts colours the label with the series colour, which is too faint in dark mode.
                    formatter={(label) => (
                      <span style={{ color: "var(--muted-foreground)" }}>{label}</span>
                    )}
                  />
                  {series.map((s) => (
                    <Line
                      key={s.key}
                      type="monotone"
                      dataKey={s.key}
                      name={s.label}
                      stroke={s.color}
                      strokeWidth={s.key === "scans" ? 2 : 1.5}
                      dot={false}
                      animationDuration={500}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Scans and verified visits are separate counts. A scan alone never counts as a visit.
          </p>
        </div>
      )}
    </Panel>
  );
}

export function QrDetail() {
  const { id } = useParams<{ id: string }>();
  const { demo } = useWorkspace();
  const { data: qr, error, isPending, refetch } = useQrCode(id);
  const setStatus = useSetQrStatus();
  const can = useCanWrite("qr");
  const [editing, setEditing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [disabling, setDisabling] = useState(false);

  const back = (
    <Link
      href="/dashboard/qr"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" /> Smart QR Codes
    </Link>
  );

  if (isPending) {
    return (
      <div className="space-y-5">
        {back}
        <Skeleton className="h-6 w-64" />
        <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
          <Skeleton className="h-96" />
          <Skeleton className="h-96" />
        </div>
      </div>
    );
  }

  if (error || !qr) {
    const notFound = demo && error instanceof ApiError && error.status === 404;
    return (
      <div className="space-y-5">
        {back}
        {notFound ? (
          <StatePanel icon={<QrCode />} title="QR code not found" className="py-16">
            It may belong to another organisation.
          </StatePanel>
        ) : (
          <QueryErrorState
            error={error}
            endpoint="GET /api/v1/qr-codes/:id"
            onRetry={() => refetch()}
            className="py-16"
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {back}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {qr.label} <QrStatusBadge status={qr.status} />
            {demo && <DemoBadge />}
          </h1>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <QrTypeLabel type={qr.type} /> · <code className="text-xs">{qr.code}</code>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!can.allowed}
            title={can.allowed ? undefined : can.reason}
            onClick={() => setRenaming(true)}
          >
            <TextCursorInput /> Rename
          </Button>
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            <Pencil /> Edit destination
          </Button>
          <Button
            size="sm"
            nativeButton={false}
            render={<Link href={`/dashboard/qr/${qr.id}/design`} />}
          >
            <Palette /> {qr.design ? "Edit design" : "Design"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void designedExport.png(qr)}>
            <Download /> PNG
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => qrExport.svg(qr)}
            title={qr.design ? "Plain vector code, without the design" : undefined}
          >
            <FileCode2 /> {qr.design ? "Plain SVG" : "SVG"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void designedExport.print(qr)}>
            <Printer /> Print
          </Button>
          <Button
            size="sm"
            variant={qr.status === "active" ? "outline" : "default"}
            disabled={!can.allowed || setStatus.isPending}
            title={can.allowed ? undefined : can.reason}
            onClick={() =>
              qr.status === "active"
                ? setDisabling(true)
                : setStatus.mutate({ id: qr.id, status: "active" })
            }
          >
            {qr.status === "active" ? <PowerOff /> : <Power />}
            {qr.status === "active" ? "Disable" : "Enable"}
          </Button>
        </div>
      </div>

      {qr.status === "disabled" && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
          This code is disabled. People who scan it see “This code is no longer active”.
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[20rem_1fr]">
        <Panel title="Code">
          {qr.design ? (
            <DesignedQr
              value={qr.shortUrl}
              ecc={qr.style.ecc}
              design={qr.design}
              imageUrl={qr.designImage}
              className="mx-auto w-full max-w-64"
              title={`QR code for ${qr.label}`}
            />
          ) : (
            <QrImage
              value={qr.shortUrl}
              color={qr.style.color}
              ecc={qr.style.ecc}
              className="mx-auto w-full max-w-64 border"
              title={`QR code for ${qr.label}`}
            />
          )}
          {demo && (
            <p className="mt-2 text-center text-xs text-muted-foreground">
              Demo codes point at go.demo.invalid and won’t open anything.
            </p>
          )}
          <div className="mt-4">
            <Details qr={qr} />
          </div>
        </Panel>
        <Analytics qr={qr} />
      </div>

      <EditDestinationDialog qr={editing ? qr : null} onOpenChange={(o) => setEditing(o)} />
      <RenameQrDialog qr={renaming ? qr : null} onOpenChange={setRenaming} />
      <DisableQrDialog
        qr={disabling ? qr : null}
        pending={setStatus.isPending}
        onCancel={() => setDisabling(false)}
        onConfirm={() =>
          setStatus.mutate(
            { id: qr.id, status: "disabled" },
            { onSuccess: () => setDisabling(false) },
          )
        }
      />
    </div>
  );
}
