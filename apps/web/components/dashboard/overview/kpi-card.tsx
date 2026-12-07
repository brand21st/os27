"use client";

import { useId } from "react";
import { Area, AreaChart, ResponsiveContainer } from "recharts";
import { ArrowDownRight, ArrowUpRight, Info, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Metric } from "@/lib/dashboard/contracts";
import { formatMetric, METRIC_INFO, periodChange } from "@/lib/dashboard/format";

export function KpiCard({ metric }: { metric: Metric }) {
  const info = METRIC_INFO[metric.key];
  const change = periodChange(metric);
  const gradientId = `spark${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const unavailable = metric.availability === "unavailable";
  const data = metric.trend.map((v, i) => ({ i, v }));

  return (
    <div className="group flex flex-col gap-2 rounded-lg border bg-card p-4 transition-colors hover:border-foreground/15">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className="truncate">{info.label}</span>
        <Tooltip>
          <TooltipTrigger
            className="rounded text-muted-foreground/70 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
            aria-label={`About ${info.label}`}
          >
            <Info className="size-3" />
          </TooltipTrigger>
          <TooltipContent className="max-w-64">{info.help}</TooltipContent>
        </Tooltip>
        {metric.availability === "estimated" && (
          <span
            className="ml-auto rounded border border-dashed px-1 text-[10px]"
            title="Modelled, not directly counted"
          >
            Estimated
          </span>
        )}
      </div>

      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-2xl font-semibold tracking-tight tabular">
            {unavailable ? <span className="text-muted-foreground">—</span> : formatMetric(metric)}
          </p>
          <p className="mt-0.5 flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground">
            {unavailable ? (
              "Not tracked yet"
            ) : change ? (
              <>
                <span
                  className={cn(
                    "inline-flex items-center font-medium tabular",
                    change.direction === "up" && "text-emerald-600 dark:text-emerald-400",
                    change.direction === "down" && "text-red-600 dark:text-red-400",
                  )}
                >
                  {change.direction === "up" ? (
                    <ArrowUpRight className="size-3" />
                  ) : change.direction === "down" ? (
                    <ArrowDownRight className="size-3" />
                  ) : (
                    <Minus className="size-3" />
                  )}
                  {change.text}
                </span>
                <span className="whitespace-nowrap">vs prev.</span>
                <span className="sr-only">period</span>
              </>
            ) : (
              "No previous period to compare"
            )}
          </p>
        </div>
        {!unavailable && data.length > 1 && (
          <div className="h-9 w-20 shrink-0" aria-hidden>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.25} />
                    <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <Area
                  type="monotone"
                  dataKey="v"
                  stroke="var(--chart-1)"
                  strokeWidth={1.5}
                  fill={`url(#${gradientId})`}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
