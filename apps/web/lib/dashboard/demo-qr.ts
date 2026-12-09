/**
 * DEMO MODE FIXTURES — Smart QR codes. Illustrative only; never sent to the API.
 * Demo short links use the reserved `.invalid` domain, so a printed demo code can never
 * open a real page.
 */
import type { DateRange, QrAnalytics, QrCodeSummary, QrType } from "./contracts";

export const DEMO_SHORT_BASE = "https://go.demo.invalid/q/";
const DEMO_APP_BASE = "https://app.demo.invalid";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I

export function demoCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

/** Where a code lands when its destination is "default". Mirrors the proposed API behaviour. */
export function demoDefaultDestination(
  type: QrType,
  ids: { campaignId?: string; businessId?: string; locationId?: string; code: string },
) {
  switch (type) {
    case "campaign":
      return `${DEMO_APP_BASE}/c/${ids.campaignId}`;
    case "business":
      return `${DEMO_APP_BASE}/b/${ids.businessId}`;
    case "location":
      return `${DEMO_APP_BASE}/l/${ids.locationId}/check-in`;
    case "checkpoint":
      return `${DEMO_APP_BASE}/c/${ids.campaignId}/checkpoint/${ids.code}`;
    case "coupon":
      return `${DEMO_APP_BASE}/c/${ids.campaignId}/coupon/${ids.code}`;
  }
}

type Seed = {
  id: string;
  code: string;
  type: QrType;
  label: string;
  campaign?: [string, string];
  business: [string, string] | null;
  location?: [string, string];
  checkpointName?: string;
  couponCode?: string;
  custom?: string;
  status?: "active" | "disabled";
  createdAt: string;
  stats: [number, number, number | null];
};

function build(s: Seed): QrCodeSummary {
  const [scans, unique, verified] = s.stats;
  return {
    id: s.id,
    code: s.code,
    shortUrl: DEMO_SHORT_BASE + s.code,
    type: s.type,
    label: s.label,
    status: s.status ?? "active",
    createdAt: s.createdAt,
    campaign: s.campaign ? { id: s.campaign[0], name: s.campaign[1] } : null,
    business: s.business ? { id: s.business[0], name: s.business[1] } : null,
    location: s.location ? { id: s.location[0], name: s.location[1] } : null,
    checkpointName: s.checkpointName ?? null,
    couponCode: s.couponCode ?? null,
    destination: s.custom
      ? { kind: "custom", url: s.custom }
      : {
          kind: "default",
          url: demoDefaultDestination(s.type, {
            campaignId: s.campaign?.[0],
            businessId: s.business?.[0],
            locationId: s.location?.[0],
            code: s.code,
          }),
        },
    style: { color: "#000000", ecc: s.type === "checkpoint" ? "Q" : "M" },
    design: null,
    hasDesignImage: false,
    stats: { scans30d: scans, uniqueVisitors30d: unique, verifiedVisits30d: verified },
  };
}

const HUNT: [string, string] = ["c1", "Town Treasure Hunt"];
const SCAN_WIN: [string, string] = ["c2", "Scan & Win Weekend"];
const DIWALI: [string, string] = ["c5", "Diwali Coupon Drop"];

export const DEMO_QR_CODES: Record<string, QrCodeSummary[]> = {
  "demo-retail": [
    build({
      id: "qr-r1",
      code: "K7P2QX",
      type: "location",
      label: "Main Street — till counter",
      business: ["b-main", "Main Street Store"],
      location: ["loc-main", "Main Street Store"],
      createdAt: "2026-09-04",
      stats: [6120, 3980, 2870],
    }),
    build({
      id: "qr-r2",
      code: "SW8NMA",
      type: "campaign",
      label: "Scan & Win — window poster",
      campaign: SCAN_WIN,
      business: ["b-main", "Main Street Store"],
      location: ["loc-main", "Main Street Store"],
      createdAt: "2026-11-20",
      stats: [3000, 2210, null],
    }),
    build({
      id: "qr-r3",
      code: "MK4LYT",
      type: "location",
      label: "City Mall kiosk",
      business: ["b-mall", "City Mall Kiosk"],
      location: ["loc-mall", "City Mall Kiosk"],
      createdAt: "2026-10-15",
      stats: [4410, 2650, 1890],
    }),
    build({
      id: "qr-r4",
      code: "DW5CPN",
      type: "coupon",
      label: "Diwali 20% off flyer",
      campaign: DIWALI,
      business: ["b-main", "Main Street Store"],
      couponCode: "DIWALI20",
      createdAt: "2026-10-28",
      status: "disabled",
      stats: [1980, 1640, null],
    }),
    build({
      id: "qr-r5",
      code: "BZ3HRE",
      type: "business",
      label: "Receipt footer",
      business: ["b-main", "Main Street Store"],
      custom: "https://example.com/reviews",
      createdAt: "2026-09-12",
      stats: [840, 790, null],
    }),
    build({
      id: "qr-r6",
      code: "WM9GTF",
      type: "location",
      label: "Weekend market stall",
      business: ["b-main", "Main Street Store"],
      location: ["loc-market", "Weekend Market Stall"],
      createdAt: "2026-10-02",
      stats: [1340, 910, 580],
    }),
  ],
  "demo-festival": [
    build({
      id: "qr-f1",
      code: "TH6CAF",
      type: "checkpoint",
      label: "Hunt checkpoint — Corner Café",
      campaign: HUNT,
      business: ["b-cafe", "Corner Café"],
      location: ["loc-cafe", "Corner Café"],
      checkpointName: "Checkpoint 1 · Café counter",
      createdAt: "2026-11-02",
      stats: [2210, 1320, 980],
    }),
    build({
      id: "qr-f2",
      code: "TH7BKS",
      type: "checkpoint",
      label: "Hunt checkpoint — Hilltop Books",
      campaign: HUNT,
      business: ["b-books", "Hilltop Books"],
      location: ["loc-books", "Hilltop Books"],
      checkpointName: "Checkpoint 2 · Reading room",
      createdAt: "2026-11-03",
      stats: [1500, 940, 640],
    }),
    build({
      id: "qr-f3",
      code: "TH8SPM",
      type: "checkpoint",
      label: "Hunt checkpoint — Spice Market",
      campaign: HUNT,
      business: ["b-spice", "Spice Market"],
      location: ["loc-spice-1", "Spice Market — Main"],
      checkpointName: "Checkpoint 3 · Tea stall",
      createdAt: "2026-11-05",
      stats: [1730, 1100, 820],
    }),
    build({
      id: "qr-f4",
      code: "HUNT26",
      type: "campaign",
      label: "Treasure Hunt — entrance banner",
      campaign: HUNT,
      business: null,
      createdAt: "2026-11-01",
      stats: [5400, 4120, null],
    }),
    build({
      id: "qr-f5",
      code: "SPC2LO",
      type: "location",
      label: "Spice Market — festival stall",
      business: ["b-spice", "Spice Market"],
      location: ["loc-spice-2", "Spice Market — Festival stall"],
      createdAt: "2026-11-06",
      stats: [510, 380, 300],
    }),
    build({
      id: "qr-f6",
      code: "CAFE10",
      type: "coupon",
      label: "Café 10% festival coupon",
      campaign: HUNT,
      business: ["b-cafe", "Corner Café"],
      couponCode: "FEST10",
      createdAt: "2026-11-08",
      stats: [760, 690, null],
    }),
  ],
};

/**
 * Deterministic 90-day daily series. The last 30 days add up exactly to the code's 30-day
 * stats, so the list and the detail page agree; 7d and 90d are slices of the same series.
 */
export function demoQrAnalytics(qr: QrCodeSummary, range: DateRange): QrAnalytics {
  const TOTAL_DAYS = 90;
  let seed = [...qr.id].reduce((a, c) => a + c.charCodeAt(0), 0);
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const today = new Date("2026-12-07T00:00:00Z");
  const days = Array.from({ length: TOTAL_DAYS }, (_, i) => {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() - (TOTAL_DAYS - 1 - i));
    const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6 ? 1.5 : 1;
    const off = qr.status === "disabled" && i >= TOTAL_DAYS - 7;
    return { date: d.toISOString().slice(0, 10), weight: off ? 0 : weekend * (0.6 + rand() * 0.8) };
  });
  const recent = days.slice(-30).reduce((a, d) => a + d.weight, 0) || 1;

  /** Spreads `total30d` over the days by weight; cumulative rounding keeps the 30-day sum exact. */
  const spread = (total30d: number) => {
    const out: number[] = [];
    let cum = 0;
    let prev = 0;
    days.forEach((d, i) => {
      if (i === TOTAL_DAYS - 30) prev = cum = 0; // restart so the last 30 days are exact
      cum += (d.weight / recent) * total30d;
      const r = Math.round(cum);
      out.push(r - prev);
      prev = r;
    });
    return out;
  };
  const scans = spread(qr.stats.scans30d ?? 0);
  const unique = spread(qr.stats.uniqueVisitors30d ?? 0);
  const verified = qr.stats.verifiedVisits30d === null ? null : spread(qr.stats.verifiedVisits30d);

  const n = range === "7d" ? 7 : range === "30d" ? 30 : 90;
  const series = days.slice(-n).map((d, j) => {
    const i = TOTAL_DAYS - n + j;
    return {
      date: d.date,
      scans: scans[i],
      uniqueVisitors: unique[i],
      verifiedVisits: verified ? verified[i] : null,
    };
  });
  const sum = (k: "scans" | "uniqueVisitors") => series.reduce((a, p) => a + p[k], 0);
  return {
    range,
    totals: {
      scans: sum("scans"),
      // Distinct people over the whole range; demo approximates with the daily sum.
      uniqueVisitors: sum("uniqueVisitors"),
      verifiedVisits: verified ? series.reduce((a, p) => a + (p.verifiedVisits ?? 0), 0) : null,
    },
    series,
  };
}
