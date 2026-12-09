"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useDeferredValue, useMemo, useState } from "react";
import {
  BarChart3,
  Download,
  FileCode2,
  Layers,
  MoreHorizontal,
  Palette,
  Pencil,
  Plus,
  Power,
  PowerOff,
  Printer,
  QrCode,
  Search,
  TextCursorInput,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  QR_VERIFIES_VISITS,
  type QrCodeSummary,
  type QrStatus,
  type QrType,
} from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { useLocations } from "@/lib/dashboard/network-queries";
import { useQrCodes, useSetQrStatus } from "@/lib/dashboard/qr-queries";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { BulkQrSheet } from "./bulk-form";
import { EditDestinationDialog } from "./destination-dialog";
import { RenameQrDialog } from "./rename-dialog";
import { DisableQrDialog } from "./disable-dialog";
import { GenerateQrSheet } from "./qr-form";
import {
  QR_TYPE_ORDER,
  QR_TYPES,
  QrImage,
  QrMetric,
  QrStatusBadge,
  QrTypeLabel,
  qrContext,
  qrExport,
  shortLinkText,
} from "./shared";

const STATUS_OPTIONS = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "disabled", label: "Disabled" },
] as const;

function sum(items: QrCodeSummary[], pick: (c: QrCodeSummary) => number | null) {
  let total = 0;
  for (const c of items) {
    const v = pick(c);
    if (v === null) return null;
    total += v;
  }
  return total;
}

function Totals({ items }: { items: QrCodeSummary[] }) {
  const verifying = items.filter((c) => QR_VERIFIES_VISITS[c.type]);
  const stats = [
    {
      label: "Active codes",
      value: items.filter((c) => c.status === "active").length as number | null,
      sub: `of ${formatNumber(items.length)} shown`,
    },
    {
      label: "Scans · 30d",
      value: sum(items, (c) => c.stats.scans30d),
      sub: "Every scan, including repeats",
    },
    {
      label: "Unique visitors · 30d",
      value: sum(items, (c) => c.stats.uniqueVisitors30d),
      sub: "Counted per code, then added up",
    },
    {
      label: "Verified visits · 30d",
      value: verifying.length ? sum(verifying, (c) => c.stats.verifiedVisits30d) : null,
      sub: "Location and checkpoint codes only",
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {stats.map((s) => (
        <div key={s.label} className="rounded-lg border bg-card p-3">
          <p className="text-xs text-muted-foreground">{s.label}</p>
          <p className="mt-1 text-xl font-semibold tabular">
            {s.value === null ? (
              <span className="text-muted-foreground" title="Available with analytics (M6)">
                —
              </span>
            ) : (
              formatNumber(s.value)
            )}
          </p>
          <p className="text-xs text-muted-foreground">{s.sub}</p>
        </div>
      ))}
    </div>
  );
}

export function QrPage() {
  const { demo } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const locationId = searchParams.get("location") ?? "all";
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [type, setType] = useState<QrType | "all">("all");
  const [status, setStatus] = useState<QrStatus | "all">("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [generateOpen, setGenerateOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [editing, setEditing] = useState<QrCodeSummary | null>(null);
  const [renaming, setRenaming] = useState<QrCodeSummary | null>(null);
  const [disabling, setDisabling] = useState<QrCodeSummary | null>(null);

  const { data, error, isPending, isPlaceholderData, refetch } = useQrCodes({
    q,
    type,
    status,
    locationId,
  });
  const locations = useLocations({ q: "", businessId: "all", status: "all" });
  const locationName = locations.data?.find((l) => l.id === locationId)?.name;
  const setQrStatus = useSetQrStatus();
  const can = useCanWrite("qr");
  const filtered = !!q || type !== "all" || status !== "all" || locationId !== "all";

  const items = useMemo(() => data ?? [], [data]);
  const visibleSelected = items.filter((c) => selected.has(c.id));
  const allChecked = items.length > 0 && visibleSelected.length === items.length;

  const clearLocation = () => {
    const next = new URLSearchParams(searchParams);
    next.delete("location");
    router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false });
  };
  const clearFilters = () => {
    setQuery("");
    setType("all");
    setStatus("all");
    clearLocation();
  };
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex items-center gap-2">Smart QR Codes {demo && <DemoBadge />}</span>
        }
        description="Codes for campaigns, businesses, locations, checkpoints and coupons. Scans and verified visits are counted separately."
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => setBulkOpen(true)}>
              <Layers /> Bulk generate
            </Button>
            <Button size="sm" onClick={() => setGenerateOpen(true)}>
              <Plus /> Generate QR
            </Button>
          </>
        }
      />

      {data && data.length > 0 && <Totals items={items} />}

      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
          <Tabs value={type} onValueChange={(v) => setType(v as QrType | "all")}>
            <TabsList>
              <TabsTrigger value="all">All</TabsTrigger>
              {QR_TYPE_ORDER.map((t) => (
                <TabsTrigger key={t} value={t}>
                  {QR_TYPES[t].label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {locationId !== "all" && (
            <span className="inline-flex h-7 items-center gap-1 rounded-md border bg-muted/40 pr-1 pl-2 text-xs">
              Location: {locationName ?? locationId}
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Clear location filter"
                onClick={clearLocation}
              >
                <X />
              </Button>
            </span>
          )}
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name, code or campaign"
              aria-label="Search QR codes"
              className="h-8 pl-7"
            />
          </div>
          <Select
            value={status}
            onValueChange={(v) => v && setStatus(v as QrStatus | "all")}
            items={STATUS_OPTIONS.map((o) => ({ ...o }))}
          >
            <SelectTrigger size="sm" className="w-36" aria-label="Status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {visibleSelected.length > 0 && (
        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          <span className="font-medium">{visibleSelected.length} selected</span>
          <Button size="sm" variant="outline" onClick={() => qrExport.print(visibleSelected)}>
            <Printer /> Print sheet
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      )}

      {isPending ? (
        <div className="space-y-2 rounded-lg border bg-card p-4">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : error && !data ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/qr-codes"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : items.length === 0 ? (
        <EmptyState
          className="py-16"
          title={filtered ? "No QR codes match these filters" : "No QR codes yet"}
          actions={
            filtered ? (
              <Button size="sm" variant="outline" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : (
              <Button size="sm" onClick={() => setGenerateOpen(true)}>
                <Plus /> Generate QR
              </Button>
            )
          }
        >
          {filtered
            ? "Try a different type, status or search."
            : "Create a code for a campaign poster, a till counter or a treasure-hunt checkpoint."}
        </EmptyState>
      ) : (
        <div
          className={cn(
            "overflow-hidden rounded-lg border bg-card transition-opacity",
            isPlaceholderData && "opacity-60",
          )}
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 pl-4">
                  <Checkbox
                    checked={allChecked}
                    indeterminate={visibleSelected.length > 0 && !allChecked}
                    onCheckedChange={(on) =>
                      setSelected(on ? new Set(items.map((c) => c.id)) : new Set())
                    }
                    aria-label="Select all codes"
                  />
                </TableHead>
                <TableHead>Code</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Used for</TableHead>
                <TableHead className="text-right">Scans · 30d</TableHead>
                <TableHead className="text-right">Unique · 30d</TableHead>
                <TableHead className="text-right">Verified · 30d</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-10 pr-4">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((c) => (
                <TableRow key={c.id} data-state={selected.has(c.id) ? "selected" : undefined}>
                  <TableCell className="pl-4">
                    <Checkbox
                      checked={selected.has(c.id)}
                      onCheckedChange={(on) => toggle(c.id, !!on)}
                      aria-label={`Select ${c.label}`}
                    />
                  </TableCell>
                  <TableCell>
                    <Link
                      href={`/dashboard/qr/${c.id}`}
                      className="group flex items-center gap-3 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      <QrImage
                        value={c.shortUrl}
                        color={c.style.color}
                        ecc={c.style.ecc}
                        margin={1}
                        className={cn(
                          "size-10 shrink-0 border",
                          c.status === "disabled" && "opacity-40",
                        )}
                        title={`QR code for ${c.label}`}
                      />
                      <span className="min-w-0">
                        <span className="flex max-w-48 items-center gap-1 font-medium">
                          <span className="truncate group-hover:underline group-focus-visible:underline">
                            {c.label}
                          </span>
                          {c.design && (
                            <Palette
                              className="size-3.5 shrink-0 text-muted-foreground"
                              aria-label="Has a visual design"
                            />
                          )}
                        </span>
                        <span className="block font-mono text-xs text-muted-foreground">
                          {shortLinkText(c.shortUrl)}
                        </span>
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <QrTypeLabel type={c.type} />
                  </TableCell>
                  <TableCell className="max-w-52">
                    <span className="block truncate">
                      {c.campaign?.name ?? c.business?.name ?? "—"}
                    </span>
                    {qrContext(c) && qrContext(c) !== (c.campaign?.name ?? c.business?.name) && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {qrContext(c)}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <QrMetric value={c.stats.scans30d} type={c.type} />
                  </TableCell>
                  <TableCell className="text-right">
                    <QrMetric value={c.stats.uniqueVisitors30d} type={c.type} />
                  </TableCell>
                  <TableCell className="text-right">
                    <QrMetric value={c.stats.verifiedVisits30d} type={c.type} verified />
                  </TableCell>
                  <TableCell>
                    <QrStatusBadge status={c.status} />
                  </TableCell>
                  <TableCell className="pr-4">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Actions for ${c.label}`}
                          />
                        }
                      >
                        <MoreHorizontal />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52">
                        <DropdownMenuItem render={<Link href={`/dashboard/qr/${c.id}`} />}>
                          <BarChart3 /> View analytics
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={!can.allowed} onClick={() => setRenaming(c)}>
                          <TextCursorInput /> Rename / short link
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setEditing(c)}>
                          <Pencil /> Edit destination
                        </DropdownMenuItem>
                        <DropdownMenuItem render={<Link href={`/dashboard/qr/${c.id}/design`} />}>
                          <Palette /> {c.design ? "Edit design" : "Design in studio"}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => qrExport.png(c)}>
                          <Download /> {c.design ? "Download plain PNG" : "Download PNG"}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => qrExport.svg(c)}>
                          <FileCode2 /> {c.design ? "Download plain SVG" : "Download SVG"}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => qrExport.print([c])}>
                          <Printer /> Print
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          disabled={!can.allowed}
                          onClick={() =>
                            c.status === "active"
                              ? setDisabling(c)
                              : setQrStatus.mutate({ id: c.id, status: "active" })
                          }
                        >
                          {c.status === "active" ? <PowerOff /> : <Power />}
                          {c.status === "active" ? "Disable" : "Enable"}
                        </DropdownMenuItem>
                        {!can.allowed && (
                          <p className="px-2 py-1.5 text-xs text-muted-foreground">{can.reason}</p>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <QrCode className="size-3.5" />A scan is counted every time a code is opened. A visit is
        verified only at a location or checkpoint, by staff or a rotating code.
      </p>

      <GenerateQrSheet
        open={generateOpen}
        onOpenChange={setGenerateOpen}
        defaults={locationId !== "all" ? { type: "location", locationId } : undefined}
      />
      <BulkQrSheet open={bulkOpen} onOpenChange={setBulkOpen} />
      <EditDestinationDialog qr={editing} onOpenChange={(o) => !o && setEditing(null)} />
      <RenameQrDialog qr={renaming} onOpenChange={(o) => !o && setRenaming(null)} />
      <DisableQrDialog
        qr={disabling}
        pending={setQrStatus.isPending}
        onCancel={() => setDisabling(null)}
        onConfirm={() =>
          disabling &&
          setQrStatus.mutate(
            { id: disabling.id, status: "disabled" },
            { onSuccess: () => setDisabling(null) },
          )
        }
      />
    </div>
  );
}
