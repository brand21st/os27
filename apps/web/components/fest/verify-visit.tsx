"use client";

import { useEffect, useRef } from "react";
import { useParams, usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth/auth-context";
import { useFestCampaign, useVerifyVisit } from "@/lib/fest/queries";
import { festError } from "./errors";
import { FestLinkButton, FestLoading, FestNotice, FestShell } from "./shell";
import { Stamp } from "./stamp";

const stampFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short" });

/**
 * `/v/:token`: the visitor scanned a stall's rotating passport code. The token works once and
 * only for a minute or so, so it is used as soon as the visitor is signed in.
 */
export function VerifyVisit() {
  const { token } = useParams<{ token: string }>();
  const pathname = usePathname();
  const { status } = useAuth();
  const verify = useVerifyVisit();
  const started = useRef(false);

  useEffect(() => {
    if (status === "signed-in" && !started.current) {
      started.current = true;
      verify.mutate(decodeURIComponent(token));
    }
  }, [status, token, verify]);

  if (status === "signed-out") {
    return (
      <FestShell>
        <FestNotice
          title="Sign in to collect this stamp"
          action={
            <FestLinkButton href={`/sign-in?next=${encodeURIComponent(pathname)}`}>
              Sign in
            </FestLinkButton>
          }
        >
          Stall codes last about a minute. If it expires while you sign in, ask for a fresh one.
        </FestNotice>
      </FestShell>
    );
  }
  if (verify.isError) {
    return (
      <FestShell>
        <FestNotice title="No stamp this time">{festError(verify.error)}</FestNotice>
      </FestShell>
    );
  }
  if (!verify.data) {
    return (
      <FestShell>
        <FestLoading label="Stamping your passport" />
      </FestShell>
    );
  }
  return (
    <Stamped
      campaignId={verify.data.campaignId}
      checkpointId={verify.data.checkpointId}
      points={verify.data.points}
    />
  );
}

function Stamped({
  campaignId,
  checkpointId,
  points,
}: {
  campaignId: string;
  checkpointId: string;
  points: number;
}) {
  const campaign = useFestCampaign(campaignId);
  const cp = campaign.data?.checkpoints.find((c) => c.id === checkpointId);
  const visits = campaign.data?.me?.visits ?? [];
  const total = campaign.data?.checkpoints.length ?? 0;
  return (
    <FestShell title={campaign.data?.name ?? "Festival passport"}>
      <div className="flex flex-col items-center pt-8 text-center">
        <Stamp
          name={cp?.business.name ?? "Stamp"}
          stamped
          fresh
          size={168}
          date={stampFmt.format(new Date()).toUpperCase()}
        />
        <h1 className="mt-6 font-display text-[1.75rem] leading-tight font-extrabold text-forest">
          {cp ? `Stamped at ${cp.business.name}` : "Stamped"}
        </h1>
        <p className="mt-2 text-forest-ink/70">
          +{points} points
          {total > 0 ? ` · ${visits.length} of ${total} stalls` : ""}
        </p>
        <FestLinkButton href={`/c/${campaignId}`} className="mt-8 w-full">
          Back to my passport
        </FestLinkButton>
      </div>
    </FestShell>
  );
}
