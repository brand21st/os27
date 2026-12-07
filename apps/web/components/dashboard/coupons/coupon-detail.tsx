"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useDeferredValue, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowLeft, Download, Pause, Play, Plus, Search, Square, Tag } from "lucide-react";
import { cn } from "@/lib/utils";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError } from "@/lib/dashboard/api";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { CouponCode, CouponSummary } from "@/lib/dashboard/contracts";
import {
  useCoupon,
  useCouponAnalytics,
  useCouponCodes,
  useExportCodes,
  useIssueCodes,
  useSetCouponStatus,
} from "@/lib/dashboard/coupon-queries";
import { downloadFile, formatDate, formatNumber } from "@/lib/dashboard/format";
import { FieldError } from "../network/shared";
import { FilterSelect, Pager, formatDateTime } from "../rewards/shared";
import { DemoBadge, EmptyState, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import {
  CODE_STATUS,
  CodeStatusBadge,
  CouponStatusBadge,
  discountText,
  kindText,
  scopeText,
  usage,
} from "./shared";

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular">{value}</p>
      <p className="text-xs text-muted-foreground">{sub}</p>
    </div>
  );
}

function Trend({ id }: { id: string }) {
  const { data, isPending } = useCouponAnalytics(id);
  if (isPending) return <Skeleton className="h-56" />;
  if (!data) return null;
  const total = data.series.reduce((a, d) => a + d.redeemed, 0);
  const maxLoc = Math.max(1, ...data.byLocation.map((l) => l.redeemed));
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="rounded-lg border bg-card p-4">
        <h2 className="text-sm font-medium">Redemptions · last 30 days</h2>
        <p className="mb-3 text-xs text-muted-foreground">{formatNumber(total)} in total</p>
        <div className="h-48">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.series} margin={{ top: 4, right: 4, bottom: 0, left: -16 }}>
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
              <ChartTooltip
                cursor={{ fill: "var(--muted)" }}
                contentStyle={{
                  background: "var(--popover)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  fontSize: 12,
                  color: "var(--popover-foreground)",
                }}
                labelFormatter={(d) => formatDate(String(d))}
                formatter={(v) => [formatNumber(Number(v)), "Redeemed"]}
              />
              <Bar dataKey="redeemed" fill="var(--chart-1)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <section className="rounded-lg border bg-card p-4">
        <h2 className="mb-3 text-sm font-medium">Where it was redeemed</h2>
        {data.byLocation.length === 0 ? (
          <p className="text-sm text-muted-foreground">No redemptions yet.</p>
        ) : (
          <ul className="space-y-2.5">
            {data.byLocation.map((l) => (
              <li key={l.id} className="space-y-1">
                <div className="flex justify-between gap-2 text-sm">
                  <Link href={`/dashboard/locations/${l.id}`} className="truncate hover:underline">
                    {l.name}
                  </Link>
                  <span className="font-medium tabular">{formatNumber(l.redeemed)}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-[var(--chart-1)]"
                    style={{ width: `${(l.redeemed / maxLoc) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted-foreground">All time, by the location staff used.</p>
      </section>
    </div>
  );
}

const CODE_STATUS_ITEMS = [
  { value: "all", label: "All codes" },
  ...(Object.keys(CODE_STATUS) as CouponCode["status"][]).map((s) => ({
    value: s,
    label: CODE_STATUS[s].label,
  })),
];

function Codes({ coupon }: { coupon: CouponSummary }) {
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [status, setStatus] = useState<CouponCode["status"] | "all">("all");
  const [page, setPage] = useState(1);
  const { data, error, isPending, isPlaceholderData, refetch } = useCouponCodes(coupon.id, {
    q,
    status,
    page,
  });
  const shared = coupon.kind === "shared";

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{shared ? "Uses" : "Codes and redemptions"}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder={shared ? "Customer" : "Code or customer"}
              aria-label="Search codes"
              className="h-8 pl-7"
            />
          </div>
          {!shared && (
            <FilterSelect
              label="Code status"
              value={status}
              onChange={(v) => {
                setStatus(v as CouponCode["status"] | "all");
                setPage(1);
              }}
              items={CODE_STATUS_ITEMS}
              className="w-36"
            />
          )}
        </div>
      </div>
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error && !data ? (
        <QueryErrorState
          error={error}
          endpoint={`GET /api/v1/coupons/${coupon.id}/codes`}
          onRetry={() => refetch()}
          className="py-12"
        />
      ) : data.items.length === 0 ? (
        <EmptyState className="py-10" title={shared ? "No uses yet" : "No codes match"}>
          {shared
            ? "Each time the code is redeemed it’s listed here."
            : "Try another status or search."}
        </EmptyState>
      ) : (
        <>
          <div
            className={cn(
              "overflow-x-auto rounded-lg border bg-card transition-opacity",
              isPlaceholderData && "opacity-60",
            )}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  {!shared && <TableHead className="pl-4">Code</TableHead>}
                  {!shared && <TableHead>Status</TableHead>}
                  <TableHead className={shared ? "pl-4" : undefined}>Customer</TableHead>
                  <TableHead>{shared ? "Used" : "Redeemed"}</TableHead>
                  <TableHead className="pr-4">Where</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((x, i) => (
                  <TableRow key={shared ? `${x.redeemedAt}-${i}` : x.code}>
                    {!shared && <TableCell className="pl-4 font-mono text-sm">{x.code}</TableCell>}
                    {!shared && (
                      <TableCell>
                        <CodeStatusBadge status={x.status} />
                      </TableCell>
                    )}
                    <TableCell className={shared ? "pl-4" : undefined}>
                      {x.customer?.label ?? (
                        <span className="text-muted-foreground">Not given out yet</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {formatDateTime(x.redeemedAt)}
                    </TableCell>
                    <TableCell className="pr-4">
                      {x.location ? (
                        <>
                          <Link
                            href={`/dashboard/locations/${x.location.id}`}
                            className="block hover:underline"
                          >
                            {x.location.name}
                          </Link>
                          {x.verifiedBy && (
                            <span className="block text-xs text-muted-foreground">
                              by {x.verifiedBy}
                            </span>
                          )}
                        </>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pager
            page={page}
            total={data.total}
            noun={shared ? ["use", "uses"] : ["code", "codes"]}
            onPage={setPage}
          />
        </>
      )}
    </section>
  );
}

function IssueDialog({
  coupon,
  open,
  onOpenChange,
}: {
  coupon: CouponSummary;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const issue = useIssueCodes();
  const [n, setN] = useState("100");
  const qty = Number(n);
  const err =
    !Number.isInteger(qty) || qty < 1
      ? "At least 1"
      : qty > 5000
        ? "5,000 per batch at most"
        : undefined;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Add codes</DialogTitle>
          <DialogDescription>
            New single-use codes for {coupon.name}, with the prefix {coupon.code}. Export them
            afterwards to print.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="issue-n">How many</Label>
          <Input
            id="issue-n"
            type="number"
            min={1}
            value={n}
            onChange={(e) => setN(e.target.value)}
            aria-invalid={!!err}
          />
          <FieldError message={err} />
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            disabled={!!err || issue.isPending}
            onClick={() =>
              issue.mutate(
                { id: coupon.id, quantity: qty },
                { onSuccess: () => onOpenChange(false) },
              )
            }
          >
            <Plus /> Add {err ? "" : formatNumber(qty)} codes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CouponDetail() {
  const { id } = useParams<{ id: string }>();
  const { demo } = useWorkspace();
  const { data: c, error, isPending, refetch } = useCoupon(id);
  const setStatus = useSetCouponStatus();
  const exportCodes = useExportCodes();
  const can = useCanWrite("coupons");
  const [issuing, setIssuing] = useState(false);
  const [ending, setEnding] = useState(false);

  if (isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
        <Skeleton className="h-56" />
      </div>
    );
  }
  if (error) {
    if (error instanceof ApiError && error.status === 404)
      return (
        <StatePanel icon={<Tag />} title="Coupon not found" className="py-16">
          It may belong to another workspace.{" "}
          <Link href="/dashboard/coupons" className="text-primary hover:underline">
            Back to coupons
          </Link>
        </StatePanel>
      );
    return (
      <QueryErrorState
        error={error}
        endpoint={`GET /api/v1/coupons/${id}`}
        onRetry={() => refetch()}
        className="py-16"
      />
    );
  }

  const u = usage(c);
  const fromReward = c.source.kind === "reward";
  const manual = !fromReward;
  const unused = c.stats.issued - c.stats.redeemed - c.stats.expired;

  return (
    <div className="space-y-5">
      <Link
        href="/dashboard/coupons"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Coupons
      </Link>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {c.name} <CouponStatusBadge status={c.status} />
            {demo && <DemoBadge />}
          </h1>
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
              {c.kind === "shared" ? c.code : `${c.code}-XXXXXX`}
            </span>
            <span>{discountText(c.discount)}</span>
            <span>· {scopeText(c)}</span>
            <span>· {kindText(c)}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={exportCodes.isPending}
            onClick={() =>
              exportCodes.mutate(c.id, {
                onSuccess: (csv) => downloadFile(`${c.code.toLowerCase()}-codes.csv`, csv),
              })
            }
          >
            <Download /> Export CSV
          </Button>
          {manual && c.kind === "single_use" && c.status !== "ended" && (
            <Button
              size="sm"
              variant="outline"
              disabled={!can.allowed}
              onClick={() => setIssuing(true)}
            >
              <Plus /> Add codes
            </Button>
          )}
          {manual && c.status !== "ended" && (
            <Button
              size="sm"
              variant="outline"
              disabled={!can.allowed || setStatus.isPending}
              onClick={() =>
                setStatus.mutate({ id: c.id, status: c.status === "active" ? "paused" : "active" })
              }
            >
              {c.status === "active" ? <Pause /> : <Play />}
              {c.status === "active" ? "Pause" : "Resume"}
            </Button>
          )}
          {manual && c.status !== "ended" && (
            <Button
              size="sm"
              variant="ghost"
              disabled={!can.allowed}
              onClick={() => setEnding(true)}
            >
              <Square /> End coupon
            </Button>
          )}
        </div>
      </div>
      {!can.allowed && manual && <p className="text-xs text-muted-foreground">{can.reason}</p>}
      {fromReward && c.source.kind === "reward" && (
        <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          Issued by the reward{" "}
          <Link
            href={`/dashboard/rewards/${c.source.id}`}
            className="font-medium text-primary hover:underline"
          >
            {c.source.name}
          </Link>
          . Each claim gets its own code. Pause, stock and limits are managed on the reward.
        </p>
      )}
      {c.status === "paused" && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
          Paused. Codes are refused at the till until you resume.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {c.kind === "single_use" ? (
          <>
            <Stat label="Codes issued" value={formatNumber(c.stats.issued)} sub="Single-use" />
            <Stat
              label="Redeemed"
              value={formatNumber(c.stats.redeemed)}
              sub={u.rate !== null ? `${Math.round(u.rate * 100)}% of issued` : "—"}
            />
            <Stat
              label="Not used yet"
              value={formatNumber(Math.max(0, unused))}
              sub="Still valid"
            />
            <Stat
              label="Expired or void"
              value={formatNumber(c.stats.expired)}
              sub="Can’t be used"
            />
          </>
        ) : (
          <>
            <Stat label="Uses" value={formatNumber(c.stats.redeemed)} sub="Every redemption" />
            <Stat
              label="Usage limit"
              value={c.usageLimit === null ? "None" : formatNumber(c.usageLimit)}
              sub={u.rate !== null ? `${Math.round(u.rate * 100)}% used` : "No cap on total uses"}
            />
            <Stat
              label="Per customer"
              value={formatNumber(c.perCustomer)}
              sub={c.perCustomer === 1 ? "use each" : "uses each"}
            />
            <Stat
              label="Valid"
              value={c.validUntil ? formatDate(c.validUntil) : "Open"}
              sub={c.validFrom ? `From ${formatDate(c.validFrom)}` : "No start date"}
            />
          </>
        )}
      </div>

      <Trend id={c.id} />

      {c.campaign && (
        <p className="text-sm text-muted-foreground">
          Part of the campaign <span className="text-foreground">{c.campaign.name}</span>.
        </p>
      )}

      <Codes coupon={c} />

      {manual && c.kind === "single_use" && (
        <IssueDialog coupon={c} open={issuing} onOpenChange={setIssuing} />
      )}
      <Dialog open={ending} onOpenChange={setEnding}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>End {c.name}?</DialogTitle>
            <DialogDescription>
              {c.kind === "single_use"
                ? `${formatNumber(Math.max(0, unused))} unused codes become void and are refused at the till.`
                : `${c.code} is refused at the till from now on.`}{" "}
              Redemption history is kept. This can’t be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
            <Button
              variant="destructive"
              disabled={setStatus.isPending}
              onClick={() =>
                setStatus.mutate(
                  { id: c.id, status: "ended" },
                  { onSuccess: () => setEnding(false) },
                )
              }
            >
              <Square /> End coupon
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
