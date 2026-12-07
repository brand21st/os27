"use client";

import { useEffect, useRef } from "react";
import { useParams, usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth/auth-context";
import { useCreateVisitClaim, useVisitClaim } from "@/lib/fest/queries";
import { festError } from "./errors";
import { FestLinkButton, FestLoading, FestNotice, FestShell } from "./shell";
import { Stamp } from "./stamp";

/**
 * `/c/:campaignId/checkpoint/:code`: a printed stall sign in a staff-confirmation campaign.
 * Scanning alone never counts as a visit: the visitor shows a 4-digit code and staff confirm it.
 */
export function CheckpointClaim() {
  const { id, code } = useParams<{ id: string; code: string }>();
  const pathname = usePathname();
  const { status } = useAuth();
  const create = useCreateVisitClaim();
  const started = useRef(false);
  const claim = useVisitClaim(create.data?.id);

  useEffect(() => {
    if (status === "signed-in" && !started.current) {
      started.current = true;
      create.mutate(decodeURIComponent(code));
    }
  }, [status, code, create]);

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
        />
      </FestShell>
    );
  }
  if (create.isError) {
    return (
      <FestShell>
        <FestNotice
          title="Can't start a stamp here"
          action={<FestLinkButton href={`/c/${id}`}>Open the passport</FestLinkButton>}
        >
          {festError(create.error)}
        </FestNotice>
      </FestShell>
    );
  }
  const current = claim.data ?? create.data;
  if (!current) {
    return (
      <FestShell>
        <FestLoading />
      </FestShell>
    );
  }

  if (current.status === "confirmed") {
    return (
      <FestShell>
        <div className="flex flex-col items-center pt-8 text-center">
          <Stamp name="OK" stamped fresh size={168} />
          <h1 className="mt-6 font-display text-[1.75rem] font-extrabold text-forest">Stamped</h1>
          <FestLinkButton href={`/c/${id}`} className="mt-8 w-full">
            Back to my passport
          </FestLinkButton>
        </div>
      </FestShell>
    );
  }
  if (current.status !== "pending") {
    return (
      <FestShell>
        <FestNotice
          title={
            current.status === "rejected" ? "Staff didn't confirm this one" : "This request expired"
          }
          action={<FestLinkButton href={`/c/${id}`}>Back to my passport</FestLinkButton>}
        >
          Scan the stall sign again to start a new request.
        </FestNotice>
      </FestShell>
    );
  }
  return (
    <FestShell>
      <div className="pt-6 text-center">
        <p className="text-sm text-forest-ink/70">Show this code to the stall staff</p>
        <p
          aria-live="polite"
          className="mt-4 font-display text-[5.5rem] leading-none font-extrabold tracking-[0.12em] text-forest tabular-nums"
        >
          {current.shortCode}
        </p>
        <p className="mt-6 text-sm text-forest-ink/60">
          Waiting for staff to confirm. This page updates by itself.
        </p>
      </div>
    </FestShell>
  );
}
