import type { Metric, MetricKey } from "./contracts";

const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });
const full = new Intl.NumberFormat("en-IN");

export function formatNumber(n: number, opts: { compact?: boolean } = {}) {
  return opts.compact && Math.abs(n) >= 100_000 ? compact.format(n) : full.format(n);
}

export function formatMetric(m: Pick<Metric, "value" | "unit">) {
  if (m.value === null) return "—";
  return m.unit === "percent" ? `${m.value.toFixed(1)}%` : formatNumber(m.value, { compact: true });
}

/**
 * Period-over-period change, computed only from values the API returned.
 * Returns null when there's nothing honest to show (no previous value or a zero base).
 */
export function periodChange(
  m: Pick<Metric, "value" | "previousValue" | "unit">,
): { text: string; direction: "up" | "down" | "flat" } | null {
  if (m.value === null || m.previousValue === null) return null;
  if (m.unit === "percent") {
    const diff = m.value - m.previousValue;
    return {
      text: `${diff >= 0 ? "+" : "−"}${Math.abs(diff).toFixed(1)} pts`,
      direction: diff > 0 ? "up" : diff < 0 ? "down" : "flat",
    };
  }
  if (m.previousValue === 0) return null;
  const pct = ((m.value - m.previousValue) / m.previousValue) * 100;
  return {
    text: `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`,
    direction: pct > 0.05 ? "up" : pct < -0.05 ? "down" : "flat",
  };
}

export const METRIC_INFO: Record<MetricKey, { label: string; help: string }> = {
  customers: {
    label: "Total customers",
    help: "Unique customers who joined at least one campaign in the period.",
  },
  engagements: {
    label: "Total engagements",
    help: "All recorded customer actions: joins, scans, check-ins, quiz answers and claims.",
  },
  qr_scans: {
    label: "QR scans",
    help: "Every scan of an Engage OS QR code. A scan alone is not a visit.",
  },
  verified_visits: {
    label: "Verified store visits",
    help: "Visits confirmed by the merchant or a rotating checkpoint code. Counted separately from scans.",
  },
  active_campaigns: {
    label: "Active campaigns",
    help: "Campaigns live at the end of the period.",
  },
  conversion_rate: {
    label: "Conversion rate",
    help: "Share of campaign participants who completed a verified conversion (visit, purchase or redemption).",
  },
  returning_customers: {
    label: "Returning customers",
    help: "Share of customers in the period with a verified visit in an earlier period.",
  },
  reward_redemptions: {
    label: "Reward redemptions",
    help: "Rewards redeemed at the counter with a single-use redemption token.",
  },
};

export function relativeTime(iso: string, now = Date.now()) {
  const s = Math.round((now - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export function formatDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatDateTime(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function toCsv(rows: (string | number | null)[][]) {
  return rows
    .map((r) =>
      r
        .map((c) => {
          const v = c === null ? "" : String(c);
          return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
        })
        .join(","),
    )
    .join("\n");
}

export function downloadFile(name: string, content: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
