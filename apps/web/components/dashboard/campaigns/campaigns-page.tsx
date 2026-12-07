"use client";

import Link from "next/link";
import { useDeferredValue, useState } from "react";
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  LayoutGrid,
  LayoutTemplate,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  Rocket,
  Rows3,
  Search,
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
import { CAMPAIGN_TYPE_BY_ID } from "@/lib/dashboard/campaign-types";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import type { CampaignStatus, CampaignSummary } from "@/lib/dashboard/contracts";
import { formatDate, formatNumber } from "@/lib/dashboard/format";
import { usePreference } from "@/lib/dashboard/preferences";
import { useCampaignAction, useCampaigns, type CampaignAction } from "@/lib/dashboard/queries";
import { CampaignStatusBadge } from "../campaign-status";
import { DemoBadge, EmptyState, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";

const TABS: { value: CampaignStatus | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "scheduled", label: "Scheduled" },
  { value: "draft", label: "Draft" },
  { value: "completed", label: "Completed" },
  { value: "paused", label: "Paused" },
];

const PAGE_SIZE = 10;

function money(b: CampaignSummary["budget"]) {
  if (!b) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: b.currency,
    maximumFractionDigits: 0,
  }).format(b.amount);
}

function CampaignActions({
  campaign,
  onRun,
  onPreview,
  onArchive,
}: {
  campaign: CampaignSummary;
  onRun: (action: CampaignAction) => void;
  onPreview: () => void;
  onArchive: () => void;
}) {
  const can = useCanWrite("campaigns");
  const s = campaign.status;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${campaign.name}`} />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onClick={onPreview}>
          <Eye /> Preview
        </DropdownMenuItem>
        {s !== "completed" && s !== "archived" && (
          <DropdownMenuItem render={<Link href={`/dashboard/campaigns/${campaign.id}/edit`} />}>
            <Pencil /> Edit
          </DropdownMenuItem>
        )}
        <DropdownMenuItem disabled={!can.allowed} onClick={() => onRun("duplicate")}>
          <Copy /> Duplicate
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {(s === "draft" || s === "scheduled") && (
          <DropdownMenuItem disabled={!can.allowed} onClick={() => onRun("publish")}>
            <Rocket /> Publish now
          </DropdownMenuItem>
        )}
        {s === "active" && (
          <DropdownMenuItem disabled={!can.allowed} onClick={() => onRun("pause")}>
            <Pause /> Pause
          </DropdownMenuItem>
        )}
        {s === "paused" && (
          <DropdownMenuItem disabled={!can.allowed} onClick={() => onRun("resume")}>
            <Play /> Resume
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

export function PreviewDialog({
  campaign,
  onClose,
}: {
  campaign: CampaignSummary | null;
  onClose: () => void;
}) {
  if (!campaign) return null;
  const info = CAMPAIGN_TYPE_BY_ID[campaign.type];
  const Icon = info.icon;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{campaign.name}</DialogTitle>
          <DialogDescription>
            {info.label} · config v{campaign.configVersion}
          </DialogDescription>
        </DialogHeader>
        <div className="mx-auto w-60 rounded-[1.75rem] border-4 border-foreground/80 bg-background p-3 shadow-sm">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-muted" />
          <div className="space-y-3 rounded-xl bg-primary p-4 text-primary-foreground">
            <Icon className="size-6" />
            <p className="text-lg leading-tight font-semibold">{campaign.name}</p>
            <p className="text-xs opacity-80">{info.description}</p>
          </div>
          <div className="mt-3 rounded-lg border p-2 text-center text-xs text-muted-foreground">
            {formatDate(campaign.startsAt)} – {formatDate(campaign.endsAt)}
          </div>
          <div className="mt-2 rounded-lg bg-foreground py-2 text-center text-xs font-medium text-background">
            Join campaign
          </div>
        </div>
        <p className="text-center text-xs text-muted-foreground">
          Layout preview. The customer page at /play/… ships with M7.
        </p>
      </DialogContent>
    </Dialog>
  );
}

export function ArchiveDialog({
  campaign,
  onCancel,
  onConfirm,
  pending,
}: {
  campaign: CampaignSummary | null;
  onCancel: () => void;
  onConfirm: () => void;
  pending: boolean;
}) {
  return (
    <Dialog open={!!campaign} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Archive “{campaign?.name}”?</DialogTitle>
          <DialogDescription>
            Customers can no longer join or earn in this campaign. Its history and analytics are
            kept.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button variant="destructive" onClick={onConfirm} disabled={pending}>
            <Archive /> Archive campaign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CampaignTable({
  items,
  actions,
}: {
  items: CampaignSummary[];
  actions: (c: CampaignSummary) => React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Campaign</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Participants</TableHead>
            <TableHead className="text-right">Engagements</TableHead>
            <TableHead
              className="text-right"
              title="Conversions confirmed by a merchant, checkpoint or receipt"
            >
              Verified conv.
            </TableHead>
            <TableHead className="text-right">Budget</TableHead>
            <TableHead>Start</TableHead>
            <TableHead>End</TableHead>
            <TableHead className="w-10 pr-4">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((c) => {
            const info = CAMPAIGN_TYPE_BY_ID[c.type];
            const Icon = info.icon;
            return (
              <TableRow key={c.id}>
                <TableCell className="pl-4">
                  <div className="flex items-center gap-2.5">
                    <span className="grid size-7 shrink-0 place-items-center rounded-md border bg-muted/50">
                      <Icon className="size-3.5 text-muted-foreground" />
                    </span>
                    <div className="min-w-0">
                      <Link
                        href={`/dashboard/campaigns/${c.id}`}
                        className="block truncate font-medium hover:underline"
                      >
                        {c.name}
                      </Link>
                      <p className="text-xs text-muted-foreground">{info.label}</p>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <CampaignStatusBadge status={c.status} />
                </TableCell>
                <TableCell className="text-right tabular">{formatNumber(c.participants)}</TableCell>
                <TableCell className="text-right tabular">{formatNumber(c.engagements)}</TableCell>
                <TableCell className="text-right tabular">
                  {formatNumber(c.verifiedConversions)}
                </TableCell>
                <TableCell className="text-right tabular">{money(c.budget)}</TableCell>
                <TableCell className="text-muted-foreground">{formatDate(c.startsAt)}</TableCell>
                <TableCell className="text-muted-foreground">{formatDate(c.endsAt)}</TableCell>
                <TableCell className="pr-4">{actions(c)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function CampaignGrid({
  items,
  actions,
}: {
  items: CampaignSummary[];
  actions: (c: CampaignSummary) => React.ReactNode;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {items.map((c) => {
        const info = CAMPAIGN_TYPE_BY_ID[c.type];
        const Icon = info.icon;
        return (
          <article key={c.id} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
            <div className="flex items-start gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-md border bg-muted/50">
                <Icon className="size-4 text-muted-foreground" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-sm font-medium">
                  <Link href={`/dashboard/campaigns/${c.id}`} className="hover:underline">
                    {c.name}
                  </Link>
                </h3>
                <p className="text-xs text-muted-foreground">{info.label}</p>
              </div>
              {actions(c)}
            </div>
            <dl className="grid grid-cols-3 gap-2 text-xs">
              {[
                ["Participants", c.participants],
                ["Engagements", c.engagements],
                ["Verified", c.verifiedConversions],
              ].map(([label, v]) => (
                <div key={label as string}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="text-sm font-semibold tabular">{formatNumber(v as number)}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-auto flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
              <CampaignStatusBadge status={c.status} />
              <span>
                {formatDate(c.startsAt)} – {formatDate(c.endsAt)}
              </span>
            </div>
          </article>
        );
      })}
    </div>
  );
}

export function CampaignsPage() {
  const { demo } = useWorkspace();
  const [status, setStatus] = useState<CampaignStatus | "all">("all");
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [page, setPage] = useState(1);
  const [view, setView] = usePreference<"table" | "grid">("eos.campaigns.view", "table");
  const [previewing, setPreviewing] = useState<CampaignSummary | null>(null);
  const [archiving, setArchiving] = useState<CampaignSummary | null>(null);

  const { data, error, isPending, isPlaceholderData, refetch } = useCampaigns({
    status,
    q,
    page,
    pageSize: PAGE_SIZE,
  });
  const action = useCampaignAction();

  const actions = (c: CampaignSummary) => (
    <CampaignActions
      campaign={c}
      onRun={(a) => action.mutate({ id: c.id, action: a })}
      onPreview={() => setPreviewing(c)}
      onArchive={() => setArchiving(c)}
    />
  );

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="flex items-center gap-2">Campaigns {demo && <DemoBadge />}</span>}
        description="Create, publish and monitor every campaign across your locations."
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<Link href="/dashboard/campaigns/templates" />}
            >
              <LayoutTemplate /> Templates
            </Button>
            <Button
              size="sm"
              nativeButton={false}
              render={<Link href="/dashboard/campaigns/create" />}
            >
              <Plus /> Create campaign
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
          <Tabs
            value={status}
            onValueChange={(v) => {
              setStatus(v as CampaignStatus | "all");
              setPage(1);
            }}
          >
            <TabsList>
              {TABS.map((t) => (
                <TabsTrigger key={t.value} value={t.value}>
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search campaigns"
              aria-label="Search campaigns"
              className="h-8 w-56 pl-7"
            />
          </div>
          <div className="flex rounded-md border p-0.5" role="group" aria-label="View">
            {(
              [
                ["table", Rows3, "Table view"],
                ["grid", LayoutGrid, "Grid view"],
              ] as const
            ).map(([v, Icon, label]) => (
              <button
                key={v}
                type="button"
                aria-label={label}
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={cn(
                  "grid size-7 place-items-center rounded text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  view === v && "bg-muted text-foreground",
                )}
              >
                <Icon className="size-3.5" />
              </button>
            ))}
          </div>
        </div>
      </div>

      {isPending ? (
        <div className="space-y-2 rounded-lg border bg-card p-4">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      ) : error && !data ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/campaigns"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : data.items.length === 0 ? (
        <EmptyState
          className="py-16"
          title={q || status !== "all" ? "No campaigns match these filters" : "No campaigns yet"}
          actions={
            q || status !== "all" ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setStatus("all");
                }}
              >
                Clear filters
              </Button>
            ) : (
              <Button
                size="sm"
                nativeButton={false}
                render={<Link href="/dashboard/campaigns/create" />}
              >
                <Plus /> Create campaign
              </Button>
            )
          }
        >
          {q || status !== "all"
            ? "Try a different status or search term."
            : "Start from a template or build one step by step."}
        </EmptyState>
      ) : (
        <div className={cn("space-y-3 transition-opacity", isPlaceholderData && "opacity-60")}>
          {view === "table" ? (
            <CampaignTable items={data.items} actions={actions} />
          ) : (
            <CampaignGrid items={data.items} actions={actions} />
          )}
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {formatNumber(data.total)} campaign{data.total === 1 ? "" : "s"}
            </span>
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
          </div>
        </div>
      )}

      <PreviewDialog campaign={previewing} onClose={() => setPreviewing(null)} />
      <ArchiveDialog
        campaign={archiving}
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
