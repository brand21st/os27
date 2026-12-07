"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useDeferredValue, useState } from "react";
import { MapPin, MoreHorizontal, Pencil, Plus, Power, PowerOff, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { LocationStatus, LocationSummary } from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import { useBusinesses, useLocations, useSetLocationStatus } from "@/lib/dashboard/network-queries";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { LocationFormSheet } from "./location-form";
import { Coordinates, Measured, NetworkStatusBadge } from "./shared";

const STATUS_OPTIONS = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
] as const;

export function LocationsPage() {
  const { demo } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const businessId = searchParams.get("business") ?? "all";
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [status, setStatus] = useState<LocationStatus | "all">("all");
  const [editing, setEditing] = useState<LocationSummary | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  const businesses = useBusinesses({
    q: "",
    status: "all",
    category: "all",
    page: 1,
    pageSize: 100,
  });
  const businessOptions = (businesses.data?.items ?? [])
    .filter((b) => b.status !== "archived")
    .map((b) => ({ id: b.id, name: b.name }));
  const { data, error, isPending, isPlaceholderData, refetch } = useLocations({
    q,
    businessId,
    status,
  });
  const setLocationStatus = useSetLocationStatus();
  const can = useCanWrite("locations");
  const filtered = !!q || status !== "all" || businessId !== "all";

  const setBusiness = (id: string) => {
    const next = new URLSearchParams(searchParams);
    if (id === "all") next.delete("business");
    else next.set("business", id);
    router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false });
  };

  const openForm = (l: LocationSummary | null) => {
    setEditing(l);
    setFormOpen(true);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="flex items-center gap-2">Locations {demo && <DemoBadge />}</span>}
        description="Where customers visit, scan and redeem. Each location belongs to one business."
        actions={
          <Button size="sm" onClick={() => openForm(null)}>
            <Plus /> Add location
          </Button>
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or address"
            aria-label="Search locations"
            className="h-8 pl-7"
          />
        </div>
        <Select
          value={businessId}
          onValueChange={(v) => v && setBusiness(v)}
          items={[
            { value: "all", label: "All businesses" },
            ...businessOptions.map((b) => ({ value: b.id, label: b.name })),
          ]}
        >
          <SelectTrigger size="sm" className="w-48" aria-label="Business">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All businesses</SelectItem>
            {businessOptions.map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {b.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={status}
          onValueChange={(v) => v && setStatus(v as LocationStatus | "all")}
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

      {isPending ? (
        <div className="space-y-2 rounded-lg border bg-card p-4">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : error && !data ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/locations"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : data.length === 0 ? (
        <EmptyState
          className="py-16"
          title={filtered ? "No locations match these filters" : "No locations yet"}
          actions={
            filtered ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setStatus("all");
                  setBusiness("all");
                }}
              >
                Clear filters
              </Button>
            ) : (
              <Button size="sm" onClick={() => openForm(null)}>
                <Plus /> Add location
              </Button>
            )
          }
        >
          {filtered
            ? "Try a different search, business or status."
            : "Add the places where customers will visit and verify."}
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
                <TableHead className="pl-4">Location</TableHead>
                <TableHead>Business</TableHead>
                <TableHead>Coordinates</TableHead>
                <TableHead className="text-right">Checkpoints</TableHead>
                <TableHead className="text-right">Staff</TableHead>
                <TableHead className="text-right">Verified visits · 30d</TableHead>
                <TableHead className="text-right">QR scans · 30d</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-10 pr-4">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="pl-4">
                    <Link
                      href={`/dashboard/locations/${l.id}`}
                      className="flex items-start gap-2 outline-none hover:underline focus-visible:underline"
                    >
                      <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{l.name}</span>
                        <span className="block max-w-64 truncate text-xs text-muted-foreground">
                          {l.address ?? "No address"}
                        </span>
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Link
                      href={`/dashboard/businesses/${l.businessId}`}
                      className="text-muted-foreground hover:text-foreground hover:underline"
                    >
                      {l.businessName}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Coordinates l={l} />
                  </TableCell>
                  <TableCell className="text-right tabular">
                    {formatNumber(l.stats.checkpoints)}
                  </TableCell>
                  <TableCell className="text-right tabular">
                    {formatNumber(l.stats.staff)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Measured value={l.stats.verifiedVisits30d} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Measured value={l.stats.qrScans30d} />
                  </TableCell>
                  <TableCell>
                    <NetworkStatusBadge status={l.status} />
                  </TableCell>
                  <TableCell className="pr-4">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Actions for ${l.name}`}
                          />
                        }
                      >
                        <MoreHorizontal />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-48">
                        <DropdownMenuItem render={<Link href={`/dashboard/locations/${l.id}`} />}>
                          <MapPin /> View details
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => openForm(l)}>
                          <Pencil /> Edit
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={!can.allowed}
                          onClick={() =>
                            setLocationStatus.mutate({
                              id: l.id,
                              status: l.status === "active" ? "inactive" : "active",
                            })
                          }
                        >
                          {l.status === "active" ? <PowerOff /> : <Power />}
                          {l.status === "active" ? "Deactivate" : "Reactivate"}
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

      <LocationFormSheet
        open={formOpen}
        onOpenChange={setFormOpen}
        location={editing}
        businesses={businessOptions}
        defaultBusinessId={businessId !== "all" ? businessId : undefined}
      />
    </div>
  );
}
