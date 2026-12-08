/*
 * DEMO MODE — sponsors. Sponsors, packages and contracts are fictional. Funded rewards and
 * their claims come from the demo rewards store (matched on the reward's sponsor name), and
 * campaign figures from the demo campaigns, so the report agrees with those pages.
 */
import type {
  PlacementKind,
  Sponsor,
  SponsorInputParsed,
  SponsorPackage,
  SponsorPackageInputParsed,
  SponsorPlacement,
  SponsorReport,
  SponsorReportMetric,
} from "./contracts";
import { demoCampaignList } from "./demo-campaigns";
import { DEMO_NOW } from "./demo-rewards";
import { recordDemoAudit } from "./demo-settings";
import { demoState } from "./reward-queries";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();
export const PRIVACY_THRESHOLD = 10;

/** Placements whose views the platform can count. Print and screens can't be. */
export const MEASURABLE: Record<PlacementKind, boolean> = {
  app_logo: true,
  reward_card: true,
  push_message: true,
  hunt_checkpoint: true,
  qr_poster: false,
  big_screen: false,
  venue_banner: false,
};
const DAILY: Record<PlacementKind, number> = {
  app_logo: 1400,
  reward_card: 320,
  push_message: 900,
  hunt_checkpoint: 260,
  qr_poster: 0,
  big_screen: 0,
  venue_banner: 0,
};

function hash(s: string, salt = 0) {
  let h = 2166136261 ^ salt;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}

interface Store {
  packages: SponsorPackage[];
  sponsors: Omit<Sponsor, "rewards">[];
}

function seed(orgId: string): Store {
  if (orgId !== "demo-festival") return { packages: [], sponsors: [] };
  const at = iso(DEMO_NOW - 15 * DAY);
  const pkg = (p: Omit<SponsorPackage, "sold" | "updatedAt">): SponsorPackage => ({
    ...p,
    sold: 0,
    updatedAt: at,
  });
  const camp = (id: string) => ({
    id,
    name: demoCampaignList().find((c) => c.id === id)?.name ?? id,
  });
  const pl = (id: string, kind: PlacementKind, label: string): SponsorPlacement => ({
    id,
    kind,
    label,
    impressions: null,
  });
  return {
    packages: [
      pkg({
        id: "pk-title",
        name: "Title partner",
        price: 500_000,
        slots: 1,
        benefits: [
          "Name in the festival title",
          "Logo on the player app home screen",
          "Big screen and main gate banners",
          "Footer on daily hunt reminders",
        ],
        placements: ["app_logo", "big_screen", "venue_banner", "push_message"],
      }),
      pkg({
        id: "pk-gold",
        name: "Gold",
        price: 150_000,
        slots: 4,
        benefits: [
          "Fund a reward with your brand on the card",
          "A hunt checkpoint or logo on the hunt map",
          "Posters at partner venues",
        ],
        placements: ["reward_card", "hunt_checkpoint", "app_logo", "qr_poster"],
      }),
      pkg({
        id: "pk-community",
        name: "Community",
        price: 25_000,
        slots: null,
        benefits: ["Posters and a banner at one venue", "Thank-you on the festival page"],
        placements: ["qr_poster", "venue_banner"],
      }),
    ],
    sponsors: [
      {
        id: "sp-bank",
        name: "Town Co-operative Bank",
        website: "https://bank.demo.invalid",
        contact: { name: "Anil Menon", email: "anil@bank.demo.invalid", phone: "+91 90000 00011" },
        status: "active",
        package: { id: "pk-title", name: "Title partner" },
        contractValue: 500_000,
        startsAt: "2026-11-20",
        endsAt: "2026-12-31",
        placements: [
          pl("pl-b1", "app_logo", "Logo on the player app home screen"),
          pl("pl-b2", "big_screen", "Bandstand big screen loop"),
          pl("pl-b3", "venue_banner", "Main gate banners"),
          pl("pl-b4", "push_message", "Footer on daily hunt reminders"),
        ],
        contributions: [
          {
            id: "co-b1",
            campaign: camp("c1"),
            kind: "cash",
            amount: 200_000,
            note: "Hunt prize fund",
          },
        ],
        notes: "Invoice raised 18 Nov. Wants a mid-festival update.",
        updatedAt: at,
      },
      {
        id: "sp-cabs",
        name: "City Cabs",
        website: "https://citycabs.demo.invalid",
        contact: { name: "Farah Ali", email: "farah@citycabs.demo.invalid", phone: "" },
        status: "active",
        package: { id: "pk-gold", name: "Gold" },
        contractValue: 150_000,
        startsAt: "2026-11-20",
        endsAt: "2026-12-31",
        placements: [
          pl("pl-c1", "reward_card", "Free ride home reward card"),
          pl("pl-c2", "qr_poster", "Posters at taxi stands"),
        ],
        contributions: [
          {
            id: "co-c1",
            campaign: camp("c1"),
            kind: "in_kind",
            amount: 60_000,
            note: "Up to 400 free rides for hunt finishers",
          },
        ],
        notes: "",
        updatedAt: at,
      },
      {
        id: "sp-tea",
        name: "Hilltop Tea Estates",
        website: "",
        contact: { name: "Joseph K.", email: "", phone: "+91 90000 00022" },
        status: "active",
        package: { id: "pk-gold", name: "Gold" },
        contractValue: 150_000,
        startsAt: "2026-11-25",
        endsAt: "2026-12-31",
        placements: [
          pl("pl-t1", "hunt_checkpoint", "Tea stall checkpoint screen"),
          pl("pl-t2", "app_logo", "Logo on the hunt map"),
        ],
        contributions: [
          {
            id: "co-t1",
            campaign: camp("c2"),
            kind: "cash",
            amount: 40_000,
            note: "Weekend prize draw",
          },
        ],
        notes: "",
        updatedAt: at,
      },
      {
        id: "sp-radio",
        name: "Hill Radio 91.2",
        website: "https://radio.demo.invalid",
        contact: { name: "Meera P.", email: "meera@radio.demo.invalid", phone: "" },
        status: "prospect",
        package: { id: "pk-community", name: "Community" },
        contractValue: null,
        startsAt: null,
        endsAt: null,
        placements: [],
        contributions: [],
        notes: "Media partnership proposal sent 2 Dec. Follow up next week.",
        updatedAt: iso(DEMO_NOW - 5 * DAY),
      },
      {
        id: "sp-mart",
        name: "Monsoon Mart",
        website: "",
        contact: { name: "Ravi S.", email: "ravi@mart.demo.invalid", phone: "" },
        status: "ended",
        package: { id: "pk-community", name: "Community" },
        contractValue: 25_000,
        startsAt: "2026-07-01",
        endsAt: "2026-08-31",
        placements: [pl("pl-m1", "venue_banner", "Banner at the market square")],
        contributions: [
          {
            id: "co-m1",
            campaign: camp("c6"),
            kind: "cash",
            amount: 25_000,
            note: "Referral rewards",
          },
        ],
        notes: "",
        updatedAt: "2026-09-01T06:00:00.000Z",
      },
    ],
  };
}

const store: Record<string, Store> = {};
const get = (orgId: string) => (store[orgId] ??= seed(orgId));

/* ---------- Derived ---------- */

const norm = (s: string | null) => (s ?? "").trim().toLowerCase();

function fundedRewards(orgId: string, name: string) {
  return demoState(orgId)
    .rewards.filter((r) => r.sponsor && norm(r.sponsor) === norm(name))
    .map((r) => ({ id: r.id, name: r.name }));
}

/** Days the sponsor's placements have been running, up to today. */
function runDays(s: Pick<Sponsor, "status" | "startsAt" | "endsAt">) {
  if (s.status === "prospect" || !s.startsAt) return 0;
  const from = Date.parse(s.startsAt);
  const to = Math.min(DEMO_NOW, s.endsAt ? Date.parse(s.endsAt) + DAY : DEMO_NOW);
  return Math.max(0, Math.floor((to - from) / DAY));
}

function withDerived(orgId: string, s: Omit<Sponsor, "rewards">): Sponsor {
  const days = runDays(s);
  return {
    ...structuredClone(s),
    placements: s.placements.map((p) => ({
      ...p,
      impressions:
        MEASURABLE[p.kind] && days > 0
          ? Math.round(days * DAILY[p.kind] * (0.7 + hash(p.id) * 0.6))
          : null,
    })),
    rewards: fundedRewards(orgId, s.name),
  };
}

function packagesWithSold(orgId: string): SponsorPackage[] {
  const st = get(orgId);
  return st.packages.map((p) => ({
    ...structuredClone(p),
    sold: st.sponsors.filter((s) => s.package?.id === p.id && s.status === "active").length,
  }));
}

/* ---------- Reads ---------- */

export function demoSponsors(orgId: string): Sponsor[] {
  return get(orgId).sponsors.map((s) => withDerived(orgId, s));
}

export function demoSponsor(orgId: string, id: string): Sponsor | null {
  const s = get(orgId).sponsors.find((x) => x.id === id);
  return s ? withDerived(orgId, s) : null;
}

export function demoSponsorPackages(orgId: string): SponsorPackage[] {
  return packagesWithSold(orgId);
}

export function demoSponsorReport(orgId: string, id: string): SponsorReport {
  const s = demoSponsor(orgId, id);
  if (!s) throw new Error("That sponsor no longer exists.");
  const claims = demoState(orgId).claims.filter(
    (c) => s.rewards.some((r) => r.id === c.reward.id) && c.status !== "cancelled",
  );
  const people = new Set(claims.map((c) => c.customer.id)).size;
  const suppress = (n: number) => n > 0 && n < PRIVACY_THRESHOLD;
  const measured = s.placements.filter((p) => MEASURABLE[p.kind]);
  const impressions = measured.reduce((a, p) => a + (p.impressions ?? 0), 0);
  const campaignIds = [...new Set(s.contributions.map((c) => c.campaign.id))];
  const campaigns = demoCampaignList().filter((c) => campaignIds.includes(c.id));
  const participants = campaigns.reduce((a, c) => a + c.participants, 0);
  const contributed = s.contributions.reduce((a, c) => a + c.amount, 0);
  const redeemed = claims.filter((c) => c.status === "redeemed").length;

  const metrics: SponsorReportMetric[] = [
    {
      key: "impressions",
      label: "Brand impressions",
      value: measured.length && runDays(s) ? impressions : null,
      kind: measured.length ? "measured" : "unavailable",
      note: measured.length
        ? "Views of in-app placements only. Posters, screens and banners can’t be counted."
        : "None of this sponsor’s placements can be counted.",
    },
    {
      key: "participants",
      label: "Participants in supported campaigns",
      value: campaigns.length ? participants : null,
      kind: campaigns.length ? "measured" : "unavailable",
      note: campaigns.length
        ? "Everyone who joined the campaigns this sponsor contributed to, not only those who saw the brand."
        : "No campaign contributions recorded.",
    },
    {
      key: "people",
      label: "People who claimed a funded reward",
      value: suppress(people) ? null : s.rewards.length ? people : null,
      kind: !s.rewards.length ? "unavailable" : suppress(people) ? "suppressed" : "measured",
      note: !s.rewards.length
        ? "This sponsor doesn’t fund a reward."
        : suppress(people)
          ? `Fewer than ${PRIVACY_THRESHOLD}, so it’s hidden to protect privacy.`
          : "Unique people. Counted once however many times they claimed.",
    },
    {
      key: "claims",
      label: "Funded reward claims",
      value: s.rewards.length && !suppress(claims.length) ? claims.length : null,
      kind: !s.rewards.length ? "unavailable" : suppress(claims.length) ? "suppressed" : "measured",
      note: "Cancelled claims aren’t counted.",
    },
    {
      key: "redeemed",
      label: "Funded rewards redeemed",
      value: s.rewards.length && !suppress(redeemed) ? redeemed : null,
      kind: !s.rewards.length ? "unavailable" : suppress(redeemed) ? "suppressed" : "measured",
      note: "Handed over and verified by staff.",
    },
    {
      key: "poster_scans",
      label: "Scans of sponsor posters",
      value: null,
      kind: "unavailable",
      note: "Needs a QR code made for each poster. Create one in Smart QR Codes to start counting.",
    },
    {
      key: "contributed",
      label: "Contributed (₹)",
      value: contributed,
      kind: "measured",
      note: "Cash plus the agreed value of in-kind support.",
    },
  ];
  return {
    sponsor: { id: s.id, name: s.name },
    period: { from: s.startsAt, to: iso(DEMO_NOW).slice(0, 10) },
    generatedAt: iso(DEMO_NOW),
    privacyThreshold: PRIVACY_THRESHOLD,
    metrics,
    placements: s.placements.map((p) => ({
      label: p.label,
      kind: p.kind,
      impressions: p.impressions,
      measurable: MEASURABLE[p.kind],
    })),
    rewards: s.rewards.map((r) => {
      const rc = claims.filter((c) => c.reward.id === r.id);
      const rr = rc.filter((c) => c.status === "redeemed").length;
      const hide = suppress(rc.length) || suppress(rr);
      return {
        id: r.id,
        name: r.name,
        claims: hide ? null : rc.length,
        redeemed: hide ? null : rr,
        suppressed: hide,
      };
    }),
    campaigns: campaignIds.map((cid) => ({
      id: cid,
      name: s.contributions.find((c) => c.campaign.id === cid)!.campaign.name,
      contributed: s.contributions
        .filter((c) => c.campaign.id === cid)
        .reduce((a, c) => a + c.amount, 0),
    })),
  };
}

/* ---------- Writes ---------- */

let last = DEMO_NOW;
const writeTime = () => iso((last = Math.max(last + 1000, DEMO_NOW)));

export function saveDemoSponsor(orgId: string, i: SponsorInputParsed, id?: string): Sponsor {
  const st = get(orgId);
  const prev = id ? st.sponsors.find((s) => s.id === id) : null;
  if (id && !prev) throw new Error("That sponsor no longer exists.");
  const clash = st.sponsors.find((s) => s.id !== id && norm(s.name) === norm(i.name));
  if (clash) throw new Error(`There is already a sponsor called ${clash.name}.`);
  const pkg = i.packageId ? st.packages.find((p) => p.id === i.packageId) : null;
  if (i.packageId && !pkg) throw new Error("That package no longer exists.");
  if (pkg && i.status === "active" && prev?.package?.id !== pkg.id) {
    const sold = packagesWithSold(orgId).find((p) => p.id === pkg.id)!.sold;
    if (pkg.slots !== null && sold >= pkg.slots)
      throw new Error(`All ${pkg.slots} ${pkg.name} slots are taken.`);
  }
  const campaigns = demoCampaignList();
  const s: Omit<Sponsor, "rewards"> = {
    id: prev?.id ?? `sp-${Date.now().toString(36)}`,
    name: i.name,
    website: i.website,
    contact: { name: i.contactName, email: i.contactEmail, phone: i.contactPhone },
    status: i.status,
    package: pkg ? { id: pkg.id, name: pkg.name } : null,
    contractValue: i.contractValue ? Number(i.contractValue) : null,
    startsAt: i.startsAt || null,
    endsAt: i.endsAt || null,
    placements: i.placements.map((p, n) => ({
      id: p.id ?? `pl-${Date.now().toString(36)}-${n}`,
      kind: p.kind,
      label: p.label,
      impressions: null,
    })),
    contributions: i.contributions.map((c, n) => {
      const camp = campaigns.find((x) => x.id === c.campaignId);
      if (!camp) throw new Error("One of the campaigns no longer exists.");
      return {
        id: c.id ?? `co-${Date.now().toString(36)}-${n}`,
        campaign: { id: camp.id, name: camp.name },
        kind: c.kind,
        amount: c.amount,
        note: c.note,
      };
    }),
    notes: i.notes,
    updatedAt: writeTime(),
  };
  if (prev) st.sponsors[st.sponsors.indexOf(prev)] = s;
  else st.sponsors.unshift(s);
  const statusChanged = prev && prev.status !== s.status;
  recordDemoAudit(orgId, {
    action: prev ? (statusChanged ? `sponsor.${s.status}` : "sponsor.updated") : "sponsor.created",
    category: "sponsors",
    summary: prev
      ? statusChanged
        ? `Marked ${s.name} as ${{ prospect: "a prospect", active: "active", ended: "ended" }[s.status]}`
        : `Updated the sponsor ${s.name}`
      : `Added the sponsor ${s.name}`,
    target: { type: "sponsor", id: s.id, name: s.name },
  });
  return withDerived(orgId, s);
}

export function deleteDemoSponsor(orgId: string, id: string) {
  const st = get(orgId);
  const s = st.sponsors.find((x) => x.id === id);
  if (!s) throw new Error("That sponsor no longer exists.");
  if (s.status !== "prospect")
    throw new Error("Only prospects can be deleted. Mark it as ended instead, to keep the record.");
  st.sponsors.splice(st.sponsors.indexOf(s), 1);
  recordDemoAudit(orgId, {
    action: "sponsor.deleted",
    category: "sponsors",
    summary: `Deleted the prospect ${s.name}`,
  });
  return { id, name: s.name };
}

export function saveDemoPackage(
  orgId: string,
  i: SponsorPackageInputParsed,
  id?: string,
): SponsorPackage {
  const st = get(orgId);
  const prev = id ? st.packages.find((p) => p.id === id) : null;
  if (id && !prev) throw new Error("That package no longer exists.");
  const clash = st.packages.find((p) => p.id !== id && norm(p.name) === norm(i.name));
  if (clash) throw new Error(`There is already a package called ${clash.name}.`);
  const slots = i.slots ? Number(i.slots) : null;
  const sold = prev ? packagesWithSold(orgId).find((p) => p.id === id)!.sold : 0;
  if (slots !== null && slots < sold)
    throw new Error(
      `${sold} active sponsors are on this package, so it needs at least ${sold} slots.`,
    );
  const p: SponsorPackage = {
    id: prev?.id ?? `pk-${Date.now().toString(36)}`,
    name: i.name,
    price: i.price,
    slots,
    benefits: i.benefits
      .split("\n")
      .map((b) => b.trim())
      .filter(Boolean),
    placements: i.placements,
    sold: 0,
    updatedAt: writeTime(),
  };
  if (prev) {
    st.packages[st.packages.indexOf(prev)] = p;
    // Keep sponsors' copy of the package name in step.
    for (const s of st.sponsors) if (s.package?.id === p.id) s.package = { id: p.id, name: p.name };
  } else st.packages.push(p);
  recordDemoAudit(orgId, {
    action: prev ? "sponsor_package.updated" : "sponsor_package.created",
    category: "sponsors",
    summary: `${prev ? "Updated" : "Created"} the sponsorship package ${p.name}`,
  });
  return packagesWithSold(orgId).find((x) => x.id === p.id)!;
}

export function deleteDemoPackage(orgId: string, id: string) {
  const st = get(orgId);
  const p = st.packages.find((x) => x.id === id);
  if (!p) throw new Error("That package no longer exists.");
  const used = st.sponsors.filter((s) => s.package?.id === id);
  if (used.length)
    throw new Error(
      `${used.map((s) => s.name).join(", ")} ${used.length === 1 ? "is" : "are"} on this package. Move them first.`,
    );
  st.packages.splice(st.packages.indexOf(p), 1);
  recordDemoAudit(orgId, {
    action: "sponsor_package.deleted",
    category: "sponsors",
    summary: `Deleted the sponsorship package ${p.name}`,
  });
  return { id, name: p.name };
}
