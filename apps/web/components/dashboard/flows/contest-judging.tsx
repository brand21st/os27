"use client";

import { Megaphone, Star } from "lucide-react";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type ContestView,
  useAnnounceContest,
  useContest,
  useJudgeEntry,
} from "@/lib/dashboard/flow-contest-queries";
import { formatDateTime } from "@/lib/dashboard/format";

// Phase 13: judging one contest step. Organisers shortlist entries, give placings, then announce
// the results once entries have closed. Announcing moves every entrant's journey on, so it can't
// be undone; placings are locked from then on.

export function ContestJudging({
  campaignId,
  nodeId,
  onClose,
}: {
  campaignId: string;
  nodeId: string | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={!!nodeId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        side="right"
        className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
      >
        {nodeId && <Judging campaignId={campaignId} nodeId={nodeId} />}
      </SheetContent>
    </Sheet>
  );
}

function Judging({ campaignId, nodeId }: { campaignId: string; nodeId: string }) {
  const { demo, permissions } = useWorkspace();
  const contest = useContest(campaignId, nodeId);
  const judge = useJudgeEntry(campaignId, nodeId);
  const announce = useAnnounceContest(campaignId, nodeId);
  const canManage = demo || permissions.has("campaigns.manage");
  const canJudge = canManage && (demo || permissions.has("customers.read"));

  if (contest.isPending) {
    return (
      <div className="space-y-3 p-4">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-32" />
      </div>
    );
  }
  if (contest.error) {
    return (
      <div className="p-4">
        <SheetTitle>Contest</SheetTitle>
        <p className="mt-2 text-sm text-muted-foreground">Couldn’t load this contest.</p>
      </div>
    );
  }
  const c = contest.data;
  const locked = !!c.announced;
  const placeLabel = (id: string | null) => c.placings.find((p) => p.id === id)?.label;

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>{c.title}</SheetTitle>
        <SheetDescription>{status(c)}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {c.prompt && <p className="text-sm text-muted-foreground">“{c.prompt}”</p>}
        {!c.canSeeEntries ? (
          <p className="text-sm text-muted-foreground">
            Entries are written by participants, so only people who can see customers can read them.{" "}
            {formatCount(c.entries.length)} so far.
          </p>
        ) : c.entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">No entries yet.</p>
        ) : (
          <ul className="space-y-2" aria-label="Entries">
            {c.entries.map((e) => (
              <li key={e.id} className="space-y-2 rounded-lg border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">
                      {e.participant} · {formatDateTime(e.createdAt)}
                    </p>
                    <p className="mt-1 text-sm whitespace-pre-wrap break-words">{e.text}</p>
                  </div>
                  {e.place ? (
                    <Badge>{placeLabel(e.place)}</Badge>
                  ) : e.shortlisted ? (
                    <Badge variant="secondary">Shortlisted</Badge>
                  ) : null}
                </div>
                {canJudge && !locked && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant={e.shortlisted ? "secondary" : "outline"}
                      size="sm"
                      disabled={judge.isPending || !!e.place}
                      aria-pressed={e.shortlisted}
                      onClick={() =>
                        judge.mutate({ entryId: e.id, shortlisted: !e.shortlisted, place: null })
                      }
                    >
                      <Star aria-hidden />
                      {e.shortlisted ? "Shortlisted" : "Shortlist"}
                    </Button>
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      Placing
                      <select
                        className="h-8 rounded-md border bg-background px-2 text-sm text-foreground"
                        value={e.place ?? ""}
                        disabled={judge.isPending}
                        onChange={(ev) =>
                          judge.mutate({
                            entryId: e.id,
                            shortlisted: e.shortlisted,
                            place: ev.target.value || null,
                          })
                        }
                      >
                        <option value="">Not placed</option>
                        {c.placings.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {canManage && !locked && (
        <div className="space-y-2 border-t p-4">
          <p className="text-xs text-muted-foreground">
            {c.closed
              ? "Announcing sends every entrant down their placing’s path, or “Not placed”. It can’t be undone."
              : "You can announce once entries have closed."}
          </p>
          <Button
            disabled={!c.closed || announce.isPending}
            onClick={() => {
              if (
                window.confirm(
                  "Announce the results now? Every entrant’s journey moves on and placings are locked.",
                )
              ) {
                announce.mutate();
              }
            }}
          >
            <Megaphone aria-hidden />
            {announce.isPending ? "Announcing…" : "Announce results"}
          </Button>
        </div>
      )}
    </>
  );
}

function status(c: ContestView): string {
  if (c.announced) {
    return `Results announced ${formatDateTime(c.announced.at)}: ${c.announced.placed} of ${formatCount(c.announced.entries)} placed.`;
  }
  if (c.closed) return "Entries have closed. Shortlist and place entries, then announce.";
  return c.closesAt
    ? `Entries close ${formatDateTime(c.closesAt)}. You can judge as entries come in.`
    : "Entries are open.";
}

const formatCount = (n: number) => `${n} ${n === 1 ? "entry" : "entries"}`;
