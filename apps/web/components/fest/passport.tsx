"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Check, Gift, Lock, MapPin, ScanLine } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth/auth-context";
import {
  type FestCampaign,
  type FestReward,
  useClaimReward,
  useFestCampaign,
  useFestRewards,
  referralKey,
  useJoinCampaign,
} from "@/lib/fest/queries";
import { cn } from "@/lib/utils";
import { festError } from "./errors";
import { JourneyCard } from "./journey-card";
import { FestButton, FestLoading, FestNotice, FestShell } from "./shell";
import { Stamp } from "./stamp";

const dayFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });
const stampFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short" });

function window_(c: FestCampaign) {
  return `${dayFmt.format(new Date(c.startsAt))} – ${dayFmt.format(new Date(c.endsAt))}`;
}

const STATUS_COPY: Record<FestCampaign["status"], string | null> = {
  active: null,
  scheduled: "Opens soon. You can join now and start collecting on day one.",
  paused: "Stamping is paused for a moment.",
  completed: "This passport has closed. Your rewards are still in My rewards.",
};

export function Passport() {
  const { id } = useParams<{ id: string }>();
  const campaign = useFestCampaign(id);

  if (campaign.isPending) {
    return (
      <FestShell>
        <FestLoading label="Opening your passport" />
      </FestShell>
    );
  }
  if (campaign.isError) {
    return (
      <FestShell>
        <FestNotice title="Passport not found">{festError(campaign.error)}</FestNotice>
      </FestShell>
    );
  }
  return <PassportBody campaign={campaign.data} />;
}

function PassportBody({ campaign }: { campaign: FestCampaign }) {
  const { status } = useAuth();
  const router = useRouter();
  const join = useJoinCampaign(campaign.id);
  const [consent, setConsent] = useState(false);

  // A friend's invite link (`?ref=`, phase 13): keep the code until this visitor joins.
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get("ref");
    if (ref && /^[0-9a-f]{12}$/.test(ref)) {
      try {
        window.sessionStorage.setItem(referralKey(campaign.id), ref);
      } catch {
        // Storage blocked: the invite just isn't counted.
      }
    }
  }, [campaign.id]);

  const visits = campaign.me?.visits ?? [];
  const stampedAt = new Map(visits.map((v) => [v.checkpointId, v.verifiedAt]));
  const collected = campaign.checkpoints.filter((c) => stampedAt.has(c.id)).length;
  const points = visits.reduce((a, v) => a + v.points, 0);
  const joined = campaign.me?.joined ?? false;
  const total = campaign.checkpoints.length;
  const note = STATUS_COPY[campaign.status];

  const onJoin = () => {
    if (status !== "signed-in") {
      router.push(`/sign-in?next=${encodeURIComponent(`/c/${campaign.id}`)}`);
      return;
    }
    join.mutate(campaign.requireMarketingConsent || consent ? ["marketing_email"] : [], {
      onSuccess: () => toast.success("You're in. Visit a stall to collect your first stamp."),
      onError: (e) => toast.error(festError(e)),
    });
  };

  return (
    <FestShell title={campaign.name}>
      <section aria-labelledby="passport-title">
        <p className="text-sm text-moss">{window_(campaign)}</p>
        <h1
          id="passport-title"
          className="mt-1 font-display text-[2rem] leading-[1.05] font-extrabold tracking-tight text-forest"
        >
          {campaign.headline ?? campaign.name}
        </h1>
        {note ? <p className="mt-3 text-sm text-forest-ink/70">{note}</p> : null}

        {joined ? (
          <div className="mt-5 flex items-end justify-between gap-4 border-b border-lichen pb-4">
            <p className="font-display text-forest">
              <span className="text-5xl font-extrabold tabular-nums">{collected}</span>
              <span className="text-xl font-bold text-forest/50"> / {total}</span>
              <span className="mt-0.5 block text-sm font-medium text-forest-ink/70">
                stamps collected
              </span>
            </p>
            <p className="text-right font-display text-forest">
              <span className="text-3xl font-extrabold tabular-nums">{points}</span>
              <span className="block text-sm font-medium text-forest-ink/70">points earned</span>
            </p>
          </div>
        ) : (
          <div className="mt-6 space-y-3">
            {!campaign.requireMarketingConsent && status === "signed-in" ? (
              <label className="flex items-start gap-2.5 text-sm text-forest-ink/80">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  className="mt-0.5 size-4 accent-[var(--color-moss)]"
                />
                Email me festival news and offers (optional)
              </label>
            ) : null}
            {campaign.requireMarketingConsent ? (
              <p className="text-sm text-forest-ink/70">
                Joining includes festival updates by email. You can opt out any time.
              </p>
            ) : null}
            <FestButton
              className="w-full"
              onClick={onJoin}
              disabled={join.isPending || campaign.status === "completed"}
            >
              {status === "signed-in" ? "Join the passport" : "Sign in to join"}
            </FestButton>
          </div>
        )}
      </section>

      <JourneyCard campaignId={campaign.id} joined={joined} />

      <section aria-labelledby="stamps-title" className="mt-8">
        <h2 id="stamps-title" className="font-display text-lg font-bold text-forest">
          Stalls
        </h2>
        <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-6">
          {campaign.checkpoints.map((cp) => {
            const at = stampedAt.get(cp.id);
            return (
              <li key={cp.id} className="flex flex-col items-center text-center">
                <Stamp
                  name={cp.business.name}
                  stamped={!!at}
                  date={at ? stampFmt.format(new Date(at)).toUpperCase() : undefined}
                />
                <p className="mt-2 text-sm leading-tight font-semibold text-forest">
                  {cp.business.name}
                </p>
                <p className="mt-0.5 text-xs text-forest-ink/60">
                  {at ? (
                    <span className="inline-flex items-center gap-1 text-moss">
                      <Check className="size-3" /> Stamped · +{cp.points}
                    </span>
                  ) : (
                    `${cp.points} points`
                  )}
                </p>
              </li>
            );
          })}
        </ul>
        {total === 0 ? (
          <p className="text-sm text-forest-ink/70">Stalls will appear here before the festival.</p>
        ) : null}
      </section>

      <section
        aria-labelledby="how-title"
        className="mt-10 rounded-2xl bg-forest px-5 py-5 text-mist"
      >
        <h2 id="how-title" className="font-display text-lg font-bold">
          How to collect a stamp
        </h2>
        <ol className="mt-3 space-y-2.5 text-sm text-mist/85">
          <li className="flex gap-2.5">
            <MapPin className="mt-0.5 size-4 shrink-0 text-turmeric" />
            Visit any stall above.
          </li>
          <li className="flex gap-2.5">
            <ScanLine className="mt-0.5 size-4 shrink-0 text-turmeric" />
            {campaign.verification === "rotating_qr"
              ? "Ask for their passport code and scan it with your phone camera."
              : "Scan the stall's passport sign, then show staff the 4-digit code."}
          </li>
          <li className="flex gap-2.5">
            <Gift className="mt-0.5 size-4 shrink-0 text-turmeric" />
            Spend your points on rewards below.
          </li>
        </ol>
      </section>

      <Rewards campaignId={campaign.id} joined={joined} />
    </FestShell>
  );
}

function Rewards({ campaignId, joined }: { campaignId: string; joined: boolean }) {
  const rewards = useFestRewards(campaignId);
  const claim = useClaimReward();
  const router = useRouter();

  if (rewards.isPending || !rewards.data || rewards.data.items.length === 0) return null;

  const onClaim = (r: FestReward) =>
    claim.mutate(r.id, {
      onSuccess: (res) => {
        if (res.redemptionToken) {
          router.push(`/r/${res.redemptionToken}`);
        } else {
          toast.success(`${r.name} is yours.`);
        }
      },
      onError: (e) => toast.error(festError(e)),
    });

  return (
    <section aria-labelledby="rewards-title" className="mt-10">
      <div className="flex items-baseline justify-between">
        <h2 id="rewards-title" className="font-display text-lg font-bold text-forest">
          Rewards
        </h2>
        <Link href="/me" className="text-sm font-medium text-moss hover:underline">
          My rewards
        </Link>
      </div>
      <ul className="mt-3 divide-y divide-lichen rounded-2xl bg-white">
        {rewards.data.items.map((r) => {
          const me = r.me;
          const claimedOut = me ? me.claimed >= me.limit : false;
          const short = me ? Math.max(0, r.pointsCost - me.balance) : 0;
          const soldOut = r.available === 0;
          const locked = me ? !me.eligible : false;
          const canClaim = joined && me && !claimedOut && !soldOut && !locked && short === 0;
          const visitRule = me?.rules.find((x) => x.type === "verified_visits" && !x.met);
          return (
            <li key={r.id} className="flex items-start gap-3 px-4 py-4">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-forest">{r.name}</p>
                {r.description ? (
                  <p className="mt-0.5 text-sm text-forest-ink/70">{r.description}</p>
                ) : null}
                <p className="mt-1.5 text-xs text-forest-ink/60">
                  {r.pointsCost} points
                  {r.redeemAt.length > 0
                    ? ` · Pick up at ${r.redeemAt.map((l) => l.name).join(", ")}`
                    : ""}
                </p>
                {claimedOut ? (
                  <p className="mt-1 text-xs font-medium text-moss">Claimed</p>
                ) : soldOut ? (
                  <p className="mt-1 text-xs font-medium text-forest-ink/60">All gone</p>
                ) : visitRule ? (
                  <p className="mt-1 inline-flex items-center gap-1 text-xs text-forest-ink/60">
                    <Lock className="size-3" /> Collect {visitRule.required} stamps to unlock (
                    {visitRule.current ?? 0} so far)
                  </p>
                ) : me && short > 0 ? (
                  <p className="mt-1 text-xs text-forest-ink/60">{short} more points needed</p>
                ) : null}
              </div>
              {me ? (
                <button
                  type="button"
                  onClick={() => onClaim(r)}
                  disabled={!canClaim || claim.isPending}
                  className={cn(
                    "h-9 shrink-0 rounded-lg px-3.5 text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-turmeric/60",
                    canClaim
                      ? "bg-turmeric text-forest-ink hover:bg-turmeric-deep hover:text-white"
                      : "bg-mist text-forest/40",
                  )}
                >
                  Claim
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {!joined ? (
        <p className="mt-3 text-sm text-forest-ink/70">
          Join the passport to start earning points.
        </p>
      ) : null}
    </section>
  );
}
