"use client";

import { toast } from "sonner";
import { CheckCircle2, Gift, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { PlayCampaign, PlayerState } from "@/lib/play/contracts";
import { useClaimReward } from "@/lib/play/play-queries";
import { Card, JoinFirst, PlayGate, dateText } from "./shell";

function RewardView({ g, me }: { g: PlayCampaign; me: PlayerState }) {
  const claim = useClaimReward(g.slug);
  if (!g.reward)
    return (
      <Card className="text-center text-sm text-muted-foreground">
        This game is played for points only. There’s no reward to collect.
      </Card>
    );
  const need = g.reward.minCheckpoints;
  const have = me.found.length;
  const c = me.claim;

  return (
    <Card className="space-y-4 text-center">
      <Gift className="mx-auto size-8 text-primary" />
      <h1 className="text-base font-semibold">{g.reward.description}</h1>
      {c ? (
        c.status === "redeemed" ? (
          <div className="space-y-1">
            <CheckCircle2 className="mx-auto size-6 text-emerald-600" />
            <p className="text-sm font-medium">Collected</p>
            <p className="text-xs text-muted-foreground">
              {c.location ? `At ${c.location}` : "Handed over"}
              {c.redeemedAt && ` on ${dateText(c.redeemedAt)}`}. Enjoy!
            </p>
          </div>
        ) : (
          <div className="space-y-2" role="status">
            <p className="text-sm">Show this pickup code at the counter:</p>
            <p className="font-mono text-4xl font-semibold tracking-[0.2em]">{c.pickupCode}</p>
            <p className="text-xs text-muted-foreground">
              Staff check it on their screen and hand over your reward. One per player.
            </p>
          </div>
        )
      ) : have >= need ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            You’ve unlocked it. Claim it to get your pickup code.
          </p>
          <Button
            className="w-full"
            disabled={claim.isPending}
            onClick={() =>
              claim.mutate(undefined, {
                onSuccess: () => toast.success("Reward claimed. Show the code at the counter."),
                onError: (e) => toast.error(e.message),
              })
            }
          >
            {claim.isPending ? "Claiming…" : "Claim reward"}
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
            <Lock className="size-4" /> Find {need - have} more checkpoint
            {need - have === 1 ? "" : "s"} to unlock
          </p>
          <Progress
            value={(have / need) * 100}
            aria-label={`${have} of ${need} checkpoints found`}
          />
        </div>
      )}
    </Card>
  );
}

export function PlayRewardsPage() {
  return (
    <PlayGate>
      {(g, me, slug) => (me ? <RewardView g={g} me={me} /> : <JoinFirst slug={slug} />)}
    </PlayGate>
  );
}
