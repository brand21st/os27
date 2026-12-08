"use client";

import { useState } from "react";
import { FlaskConical } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import type { AutomationOptions } from "@/lib/dashboard/automation-format";
import { useTestWorkflow } from "@/lib/dashboard/automation-queries";
import type { TestProfile, WorkflowStep, WorkflowTrigger } from "@/lib/dashboard/contracts";
import { cn } from "@/lib/utils";
import { OUTCOME, Pick } from "./shared";

const n = (s: string) => Math.max(0, Math.floor(Number(s) || 0));

export function TestDialog({
  id,
  steps,
  trigger,
  o,
  onClose,
}: {
  id: string;
  steps: WorkflowStep[];
  trigger: WorkflowTrigger;
  o: AutomationOptions;
  onClose: () => void;
}) {
  const test = useTestWorkflow(id);
  const [p, setP] = useState<TestProfile>({
    pointsBalance: 120,
    verifiedVisits: 1,
    tier: o.tiers[0] ?? "",
    tags: "",
    whatsappConsent: false,
    daysSinceLastVisit: 3,
  });
  const set = (patch: Partial<TestProfile>) => {
    setP((x) => ({ ...x, ...patch }));
    test.reset();
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Test workflow</DialogTitle>
          <DialogDescription>
            Walks the steps on screen, including unsaved changes, for a sample customer. Nothing is
            sent, no points or codes are issued and nothing is saved. Waits are skipped.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="tp-points">Points balance</Label>
            <Input
              id="tp-points"
              type="number"
              min={0}
              value={p.pointsBalance}
              onChange={(e) => set({ pointsBalance: n(e.target.value) })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="tp-visits">Verified visits</Label>
            <Input
              id="tp-visits"
              type="number"
              min={0}
              value={p.verifiedVisits}
              onChange={(e) => set({ verifiedVisits: n(e.target.value) })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="tp-days">Days since last visit</Label>
            <Input
              id="tp-days"
              type="number"
              min={0}
              value={p.daysSinceLastVisit}
              onChange={(e) => set({ daysSinceLastVisit: n(e.target.value) })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="tp-tier">Loyalty tier</Label>
            {o.tiers.length ? (
              <Pick
                id="tp-tier"
                value={p.tier}
                onChange={(tier) => set({ tier })}
                items={o.tiers.map((t) => ({ value: t, label: t }))}
              />
            ) : (
              <p className="py-2 text-xs text-muted-foreground">No loyalty programme</p>
            )}
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="tp-tags">Tags (comma-separated)</Label>
            <Input
              id="tp-tags"
              maxLength={200}
              value={p.tags}
              onChange={(e) => set({ tags: e.target.value })}
            />
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-3">
            <Switch
              checked={p.whatsappConsent}
              onCheckedChange={(v) => set({ whatsappConsent: v })}
            />
            Agreed to WhatsApp messages
          </label>
        </div>

        {test.data && (
          <div className="space-y-2" aria-live="polite">
            <p className="text-sm font-medium">Result</p>
            {test.data.length === 0 ? (
              <p className="text-sm text-muted-foreground">There are no steps to run yet.</p>
            ) : (
              <ol className="space-y-1.5">
                {test.data.map((r, i) => (
                  <li key={`${r.stepId}-${i}`} className="rounded-md border px-3 py-2 text-sm">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate">{r.label}</span>
                      <span className={cn("shrink-0 text-xs font-medium", OUTCOME[r.outcome].tone)}>
                        {OUTCOME[r.outcome].label}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">{r.detail}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
          <Button
            disabled={test.isPending}
            onClick={() => test.mutate({ steps, trigger, profile: p })}
          >
            <FlaskConical /> {test.isPending ? "Running…" : test.data ? "Run again" : "Run test"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
