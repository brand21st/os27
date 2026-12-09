/**
 * Bathery Fest sample data, created through the public Engage OS API so it goes through the
 * same validation, permissions and audit trail as a real organizer. Safe to run again: each
 * step looks for what it would create first.
 *
 * The caller supplies `call`, which sends one request as the signed-in organizer and throws on
 * a non-2xx response. The web dashboard uses `apiFetch`; tests use Nest's `inject`.
 */

export type ApiCall = <T = unknown>(
  method: "GET" | "POST",
  path: string,
  options?: { body?: unknown; org?: string | null; query?: Record<string, string> },
) => Promise<T>;

export interface SeedOptions {
  /** First festival day, `YYYY-MM-DD` (default: today). */
  startsOn?: string;
  /** Festival length in days (default 10). */
  days?: number;
  /** Publish the passport campaign (default true). */
  publish?: boolean;
  slug?: string;
  name?: string;
  onProgress?: (step: string) => void;
}

export interface SeedResult {
  organizationId: string;
  campaignId: string;
  businessIds: string[];
  locationIds: string[];
  rewardIds: string[];
  created: boolean;
}

/**
 * What the sample is, for apps that offer it. The festival is sample data only: the product
 * itself never names it, so it reads the name and summary from here.
 */
export const SAMPLE_FESTIVAL = {
  name: "Bathery Fest 2027",
  slug: "bathery-fest-2027",
  summary: "six stalls, a digital passport campaign and three rewards",
} as const;

const TIMEZONE = "Asia/Kolkata";
const ADDRESS = "Fest grounds, Sultan Bathery, Wayanad, Kerala";

/** Fictional stalls around the fest grounds (coordinates near Sultan Bathery). */
export const BATHERY_STALLS = [
  {
    slug: "bf-info-desk",
    name: "Fest Info Desk",
    category: "Information",
    description: "Start here: maps, lost and found, and reward pickup.",
    lat: 11.6656,
    lng: 76.2627,
  },
  {
    slug: "bf-kaapi-kutti",
    name: "Kaapi Kutti Coffee",
    category: "Food and drink",
    description: "Wayanad filter coffee and cardamom tea.",
    lat: 11.6659,
    lng: 76.2631,
  },
  {
    slug: "bf-mula-bamboo",
    name: "Mula Bamboo Crafts",
    category: "Crafts",
    description: "Bamboo baskets, lamps and flutes made on the spot.",
    lat: 11.6652,
    lng: 76.2634,
  },
  {
    slug: "bf-kurumulaku-spice",
    name: "Kurumulaku Spice Stall",
    category: "Spices",
    description: "Pepper, cardamom and cinnamon from hill farms.",
    lat: 11.6649,
    lng: 76.2622,
  },
  {
    slug: "bf-then-honey",
    name: "Then Honey Collective",
    category: "Local produce",
    description: "Wild forest honey and beeswax candles.",
    lat: 11.6661,
    lng: 76.2619,
  },
  {
    slug: "bf-pazham-pori",
    name: "Pazham Pori Corner",
    category: "Food and drink",
    description: "Banana fritters, fresh off the pan.",
    lat: 11.6664,
    lng: 76.2629,
  },
] as const;

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Today in India, `YYYY-MM-DD`. */
function todayInIndia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date());
}

export async function seedBatheryFest(
  call: ApiCall,
  options: SeedOptions = {},
): Promise<SeedResult> {
  const slug = options.slug ?? SAMPLE_FESTIVAL.slug;
  const name = options.name ?? SAMPLE_FESTIVAL.name;
  const startsOn = options.startsOn ?? todayInIndia();
  const endsOn = addDays(startsOn, (options.days ?? 10) - 1);
  const log = options.onProgress ?? (() => {});
  let created = false;

  log("Organization");
  const orgs = await call<{ items: { id: string; slug: string }[] }>("GET", "/organizations", {
    org: null,
  });
  let org = orgs.items.find((o) => o.slug === slug)?.id;
  if (!org) {
    org = (
      await call<{ id: string }>("POST", "/organizations", { body: { name, slug }, org: null })
    ).id;
    created = true;
  }
  const inOrg = <T>(
    method: "GET" | "POST",
    path: string,
    o: { body?: unknown; query?: Record<string, string> } = {},
  ) => call<T>(method, path, { ...o, org });

  log("Stalls and locations");
  const businessIds: string[] = [];
  const locationIds: string[] = [];
  for (const stall of BATHERY_STALLS) {
    const found = await inOrg<{ items: { id: string; slug: string }[] }>("GET", "/businesses", {
      query: { q: stall.slug, pageSize: "100" },
    });
    let businessId = found.items.find((b) => b.slug === stall.slug)?.id;
    if (!businessId) {
      businessId = (
        await inOrg<{ id: string }>("POST", "/businesses", {
          body: {
            name: stall.name,
            slug: stall.slug,
            category: stall.category,
            description: stall.description,
          },
        })
      ).id;
      created = true;
    }
    businessIds.push(businessId);

    const locations = await inOrg<{ items: { id: string; name: string }[] }>("GET", "/locations", {
      query: { businessId },
    });
    let locationId = locations.items.find((l) => l.name === stall.name)?.id;
    if (!locationId) {
      locationId = (
        await inOrg<{ id: string }>("POST", "/locations", {
          body: {
            businessId,
            name: stall.name,
            address: ADDRESS,
            latitude: stall.lat,
            longitude: stall.lng,
            timezone: TIMEZONE,
          },
        })
      ).id;
      created = true;
    }
    locationIds.push(locationId);
  }
  const [infoDesk, coffee, , spice] = locationIds as [string, string, string, string];

  log("Rewards");
  const rewards = [
    {
      name: "Bathery Fest tote bag",
      description: "Handwoven jute tote. Collect at the Fest Info Desk.",
      type: "physical_gift",
      pointsCost: 40,
      discount: null,
      fulfilment: "pickup",
      redeemAt: [infoDesk],
      total: 300,
      perCustomerLimit: 1,
      claimValidDays: 3,
      eligibility: { match: "all", rules: [{ type: "verified_visits", min: 4 }] },
    },
    {
      name: "Free filter coffee",
      description: "One small filter coffee at Kaapi Kutti.",
      type: "physical_gift",
      pointsCost: 20,
      discount: null,
      fulfilment: "pickup",
      redeemAt: [coffee],
      total: 500,
      perCustomerLimit: 1,
      claimValidDays: 2,
      eligibility: { match: "all", rules: [] },
    },
    {
      name: "10% off at the spice stall",
      description: "Show the code at Kurumulaku Spice Stall.",
      type: "discount_coupon",
      pointsCost: 10,
      discount: { kind: "percent", value: 10, minSpend: null },
      fulfilment: "pickup",
      redeemAt: [spice],
      total: null,
      perCustomerLimit: 1,
      claimValidDays: 5,
      eligibility: { match: "all", rules: [] },
    },
  ];
  const rewardIds: string[] = [];
  for (const reward of rewards) {
    const found = await inOrg<{ items: { id: string; name: string; status: string }[] }>(
      "GET",
      "/rewards",
      { query: { q: reward.name } },
    );
    let existing = found.items.find((r) => r.name === reward.name);
    if (!existing) {
      existing = await inOrg<{ id: string; name: string; status: string }>("POST", "/rewards", {
        body: {
          ...reward,
          pointsAmount: null,
          sponsor: null,
          validFrom: null,
          validUntil: null,
        },
      });
      created = true;
    }
    if (existing.status === "draft") {
      await inOrg("POST", `/rewards/${existing.id}/status`, { body: { status: "active" } });
    }
    rewardIds.push(existing.id);
  }

  log("Passport campaign");
  const campaignName = "Bathery Fest Passport";
  const campaigns = await inOrg<{ items: { id: string; name: string; status: string }[] }>(
    "GET",
    "/campaigns",
    { query: { q: campaignName } },
  );
  let campaign = campaigns.items.find((c) => c.name === campaignName);
  if (!campaign) {
    campaign = await inOrg<{ id: string; name: string; status: string }>("POST", "/campaigns", {
      body: {
        publish: options.publish ?? true,
        config: {
          schemaVersion: 1,
          objective: "footfall",
          type: "digital_passport",
          name: campaignName,
          audience: { scope: "everyone", requireMarketingConsent: false },
          rules: {
            startsAt: startsOn,
            endsAt: endsOn,
            maxParticipationsPerCustomer: 1,
            verification: "rotating_qr",
          },
          locationIds,
          rewards: { pointsPerAction: 10, rewardIds },
          branding: { headline: "Collect a stamp at every stall", accentColor: "#1f5c3a" },
        },
      },
    });
    created = true;
  }

  return {
    organizationId: org,
    campaignId: campaign.id,
    businessIds,
    locationIds,
    rewardIds,
    created,
  };
}
