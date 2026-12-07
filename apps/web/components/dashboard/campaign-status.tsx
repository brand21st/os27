import { cn } from "@/lib/utils";
import type { CampaignStatus } from "@/lib/dashboard/contracts";

const STYLE: Record<CampaignStatus, string> = {
  active: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 before:bg-emerald-500",
  scheduled: "bg-sky-500/10 text-sky-700 dark:text-sky-300 before:bg-sky-500",
  draft: "bg-muted text-muted-foreground before:bg-muted-foreground/60",
  paused: "bg-amber-500/10 text-amber-700 dark:text-amber-300 before:bg-amber-500",
  completed:
    "bg-violet-soft text-violet-deep dark:bg-accent dark:text-accent-foreground before:bg-primary",
  archived: "bg-muted text-muted-foreground before:bg-muted-foreground/40",
};

export function CampaignStatusBadge({
  status,
  className,
}: {
  status: CampaignStatus;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium capitalize before:size-1.5 before:rounded-full",
        STYLE[status],
        className,
      )}
    >
      {status}
    </span>
  );
}
