"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Megaphone } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/dashboard/api";
import { useCampaign } from "@/lib/dashboard/campaign-queries";
import { QueryErrorState, StatePanel } from "../states";
import { CampaignWizard } from "./campaign-wizard";

/** Loads the campaign, then opens the wizard in edit mode. */
export function CampaignEdit() {
  const { id } = useParams<{ id: string }>();
  const { data: c, error, isPending, refetch } = useCampaign(id);
  const back = (
    <Link
      href={`/dashboard/campaigns/${id}`}
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" /> Back to campaign
    </Link>
  );

  if (isPending)
    return (
      <div className="space-y-5">
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-96" />
      </div>
    );
  if (error || !c) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <div className="space-y-5">
        {back}
        {notFound ? (
          <StatePanel icon={<Megaphone />} title="Campaign not found" className="py-16">
            It may have been removed, or belong to another organisation.
          </StatePanel>
        ) : (
          <QueryErrorState
            error={error}
            endpoint="GET /api/v1/campaigns/:id"
            onRetry={() => refetch()}
            className="py-16"
          />
        )}
      </div>
    );
  }
  if (c.status === "completed" || c.status === "archived")
    return (
      <div className="space-y-5">
        {back}
        <StatePanel
          icon={<Megaphone />}
          title={`A ${c.status} campaign can’t be changed`}
          className="py-16"
        >
          Duplicate it to run it again with new settings.
        </StatePanel>
      </div>
    );
  // Keyed by version so a newer save resets the form instead of mixing values.
  return <CampaignWizard key={`${c.id}-${c.configVersion}`} campaign={c} />;
}
