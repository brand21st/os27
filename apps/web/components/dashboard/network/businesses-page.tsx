"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useState } from "react";
import {
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  MapPin,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Search,
  UserCheck,
} from "lucide-react";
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
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  BUSINESS_CATEGORIES,
  type BusinessStatus,
  type BusinessSummary,
} from "@/lib/dashboard/contracts";
import { formatNumber } from "@/lib/dashboard/format";
import {
  useBusinessAction,
  useBusinesses,
  type BusinessAction,
} from "@/lib/dashboard/network-queries";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { BusinessFormSheet } from "./business-form";
import { BusinessMark, Measured, NetworkStatusBadge } from "./shared";

const PAGE_SIZE = 20;

const STATUS_OPTIONS = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "pending", label: "Pending approval" },
  { value: "suspended", label: "Suspended" },
] as const;

export function BusinessActionsMenu({
  business,
  onRun,
  onArchive,
  showView = true,
}: {
  business: BusinessSummary;
  onRun: (a: BusinessAction) => void;
  onArchive: () => void;
  showView?: boolean;
}) {
  const can = useCanWrite("businesses");
  const router = useRouter();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${business.name}`} />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {showView && (
          <DropdownMenuItem onClick={() => router.push(`/dashboard/businesses/${business.id}`)}>
            <Eye /> View profile
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onClick={() => router.push(`/dashboard/locations?business=${business.id}`)}
        >
          <MapPin /> Locations
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {business.status === "pending" && (
          <DropdownMenuItem disabled={!can.allowed} onClick={() => onRun("approve")}>
            <UserCheck /> Approve merchant
          </DropdownMenuItem>
        )}
        {business.status === "active" && (
          <DropdownMenuItem disabled={!can.allowed} onClick={() => onRun("suspend")}>
            <Pause /> Suspend
          </DropdownMenuItem>
        )}
        {business.status === "suspended" && (
          <DropdownMenuItem disabled={!can.allowed} onClick={() => onRun("reactivate")}>
            <Play /> Reactivate
          </DropdownMenuItem>
        )}
        <DropdownMenuItem variant="destructive" disabled={!can.allowed} onClick={onArchive}>
          <Archive /> Archive
        </DropdownMenuItem>
        {!can.allowed && <p className="px-2 py-1.5 text-xs text-muted-foreground">{can.reason}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ArchiveBusinessDialog({
  business,
  onCancel,
  onConfirm,
  pending,
}: {
  business: BusinessSummary | null;
  onCancel: () => void;
  onConfirm: () => void;
  pending: boolean;
}) {
  return (
    <Dialog open={!!business} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Archive {business?.name}?</DialogTitle>
          <DialogDescription>
            It leaves every campaign and its staff lose access. Visit history and rewards already
            issued are kept.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button variant="destructive" onClick={onConfirm} disabled={pending}>
            <Archive /> Archive business
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PendingMerchants({
  items,
  onApprove,
}: {
  items: BusinessSummary[];
  onApprove: (id: string) => void;
}) {
  const can = useCanWrite("businesses");
  if (items.length === 0) return null;
  return (
    <section
      aria-label="Merchants waiting for approval"
      className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4"
    >
      <p className="text-sm font-medium">
        {items.length} merchant{items.length === 1 ? "" : "s"} waiting for approval
      </p>
      <p className="mb-3 text-sm text-muted-foreground">
        Approved merchants can join festival campaigns and add their own staff.
      </p>
      <ul className="space-y-2">
        {items.map((b) => (
          <li key={b.id} className="flex items-center gap-3 rounded-md border bg-card p-2">
            <BusinessMark name={b.name} />
            <div className="min-w-0 flex-1">
              <Link
                href={`/dashboard/businesses/${b.id}`}
                className="block truncate text-sm font-medium hover:underline"
              >
                {b.name}
              </Link>
              <p className="truncate text-xs text-muted-foreground">
                {b.category ?? "No category"} · applied {b.createdAt}
              </p>
            </div>
            <Button
              size="sm"
              onClick={() => onApprove(b.id)}
              disabled={!can.allowed}
              title={can.reason}
            >
              <Check /> Approve
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function BusinessesPage() {
  const { demo, viewer } = useWorkspace();
  const isFestival = viewer.orgType === "festival";
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [status, setStatus] = useState<BusinessStatus | "all">("all");
  const [category, setCategory] = useState("all");
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [archiving, setArchiving] = useState<BusinessSummary | null>(null);

  const { data, error, isPending, isPlaceholderData, refetch } = useBusinesses({
    q,
    status,
    category,
    page,
    pageSize: PAGE_SIZE,
  });
  const pendingList = useBusinesses({
    q: "",
    status: "pending",
    category: "all",
    page: 1,
    pageSize: 50,
  });
  const action = useBusinessAction();
  const filtered = !!q || status !== "all" || category !== "all";
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const resetPage =
    <T,>(fn: (v: T) => void) =>
    (v: T) => {
      fn(v);
      setPage(1);
    };

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {isFestival ? "Participating businesses" : "Businesses"} {demo && <DemoBadge />}
          </span>
        }
        description={
          isFestival
            ? "Onboard merchants, approve applications and see how each one takes part."
            : "Your businesses, their locations and how they take part in campaigns."
        }
        actions={
          <Button size="sm" onClick={() => setFormOpen(true)}>
            <Plus /> {isFestival ? "Onboard merchant" : "Add business"}
          </Button>
        }
      />

      {isFestival && pendingList.data && (
        <PendingMerchants
          items={pendingList.data.items}
          onApprove={(id) => action.mutate({ id, action: "approve" })}
        />
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => resetPage(setQuery)(e.target.value)}
            placeholder="Search by name"
            aria-label="Search businesses"
            className="h-8 pl-7"
          />
        </div>
        <Select
          value={status}
          onValueChange={(v) => v && resetPage(setStatus)(v as BusinessStatus | "all")}
          items={STATUS_OPTIONS.map((o) => ({ ...o }))}
        >
          <SelectTrigger size="sm" className="w-44" aria-label="Status">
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
        <Select
          value={category}
          onValueChange={(v) => v && resetPage(setCategory)(v)}
          items={[
            { value: "all", label: "All categories" },
            ...BUSINESS_CATEGORIES.map((c) => ({ value: c, label: c })),
          ]}
        >
          <SelectTrigger size="sm" className="w-44" aria-label="Category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {BUSINESS_CATEGORIES.map((c) => (
              <SelectItem key={c} value={c}>
                {c}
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
          endpoint="GET /api/v1/businesses"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : data.items.length === 0 ? (
        <EmptyState
          className="py-16"
          title={
            filtered
              ? "No businesses match these filters"
              : isFestival
                ? "No merchants yet"
                : "No businesses yet"
          }
          actions={
            filtered ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setStatus("all");
                  setCategory("all");
                }}
              >
                Clear filters
              </Button>
            ) : (
              <Button size="sm" onClick={() => setFormOpen(true)}>
                <Plus /> {isFestival ? "Onboard merchant" : "Add business"}
              </Button>
            )
          }
        >
          {filtered
            ? "Try a different search, status or category."
            : "Add a business to start creating locations and campaigns."}
        </EmptyState>
      ) : (
        <div className={cn("space-y-3 transition-opacity", isPlaceholderData && "opacity-60")}>
          <div className="overflow-hidden rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Business</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Locations</TableHead>
                  <TableHead className="text-right">Active campaigns</TableHead>
                  <TableHead className="text-right" title="Verified visits in the last 30 days">
                    Verified visits · 30d
                  </TableHead>
                  <TableHead className="w-10 pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="pl-4">
                      <Link
                        href={`/dashboard/businesses/${b.id}`}
                        className="flex items-center gap-2.5 outline-none hover:underline focus-visible:underline"
                      >
                        <BusinessMark name={b.name} className="size-7" />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{b.name}</span>
                          <span className="block font-mono text-xs text-muted-foreground">
                            {b.slug}
                          </span>
                        </span>
                      </Link>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{b.category ?? "—"}</TableCell>
                    <TableCell>
                      <NetworkStatusBadge status={b.status} />
                    </TableCell>
                    <TableCell className="text-right tabular">
                      {formatNumber(b.stats.locations)}
                    </TableCell>
                    <TableCell className="text-right tabular">
                      {formatNumber(b.stats.activeCampaigns)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Measured value={b.stats.verifiedVisits30d} />
                    </TableCell>
                    <TableCell className="pr-4">
                      <BusinessActionsMenu
                        business={b}
                        onRun={(a) => action.mutate({ id: b.id, action: a })}
                        onArchive={() => setArchiving(b)}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {formatNumber(data.total)} business{data.total === 1 ? "" : "es"}
            </span>
            {pages > 1 && (
              <div className="flex items-center gap-2">
                <span>
                  Page {data.page} of {pages}
                </span>
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label="Previous page"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  <ChevronLeft />
                </Button>
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label="Next page"
                  disabled={page >= pages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  <ChevronRight />
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <BusinessFormSheet open={formOpen} onOpenChange={setFormOpen} isFestival={isFestival} />
      <ArchiveBusinessDialog
        business={archiving}
        pending={action.isPending}
        onCancel={() => setArchiving(null)}
        onConfirm={() =>
          archiving &&
          action.mutate(
            { id: archiving.id, action: "archive" },
            { onSettled: () => setArchiving(null) },
          )
        }
      />
    </div>
  );
}
