"use client";

import { useEffect, useRef } from "react";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/auth-context";
import { useOpenTrackedLink } from "@/lib/fest/queries";
import { festError } from "./errors";
import { FestLinkButton, FestLoading, FestNotice, FestShell } from "./shell";

/**
 * `/c/:campaignId/go`: the campaign's tracked link (phase 11). For a signed-in visitor who
 * joined, opening it starts a "Link click" journey (once), then sends them on to the
 * organiser's page or the campaign page. Everyone else goes to the campaign page.
 */
export function TrackedLink() {
  const { id } = useParams<{ id: string }>();
  const pathname = usePathname();
  const router = useRouter();
  const { status } = useAuth();
  const open = useOpenTrackedLink(id);
  const started = useRef(false);

  useEffect(() => {
    if (status !== "signed-in" || started.current) return;
    started.current = true;
    open.mutate(undefined, {
      onSuccess: (r) => {
        // Only https addresses come back from the server (checked when the flow is saved).
        if ((r.status === "started" || r.status === "already_started") && r.url) {
          window.location.replace(r.url);
        } else {
          router.replace(`/c/${id}`);
        }
      },
    });
  }, [status, id, open, router]);

  if (status === "signed-out") {
    return (
      <FestShell>
        <FestNotice
          title="Sign in to continue"
          action={
            <div className="flex flex-col items-center gap-2">
              <FestLinkButton href={`/sign-in?next=${encodeURIComponent(pathname)}`}>
                Sign in
              </FestLinkButton>
              <a href={`/c/${id}`} className="text-sm font-medium text-moss hover:underline">
                See the campaign first
              </a>
            </div>
          }
        >
          Your progress in this campaign is saved to your account.
        </FestNotice>
      </FestShell>
    );
  }
  if (open.isError) {
    return (
      <FestShell>
        <FestNotice
          title="This link didn't work"
          action={<FestLinkButton href={`/c/${id}`}>Open the campaign</FestLinkButton>}
        >
          {festError(open.error)}
        </FestNotice>
      </FestShell>
    );
  }
  return (
    <FestShell>
      <FestLoading label="Opening" />
    </FestShell>
  );
}
