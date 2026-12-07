import { randomBytes } from "node:crypto";
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  businesses,
  businessMembers,
  campaignLocations,
  campaigns,
  campaignVersions,
  checkpoints,
  createDatabase,
  type DatabaseHandle,
  locations,
  orgMembers,
  participations,
  qrCodes,
  type Transaction,
  visits,
  withTenant,
} from "../src/index.js";

// M4: joining campaigns, verified visits (rotating QR and merchant confirm), replay and
// concurrency guarantees, QR scan logging and tenant isolation.

let admin: pg.Pool;
let api: DatabaseHandle;

async function createUser(email: string, name: string): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    `insert into auth.users (email, email_verified, profile)
     values ($1, true, jsonb_build_object('name', $2::text)) returning id`,
    [email, name],
  );
  return rows[0]!.id;
}

async function pgError(promise: Promise<unknown>): Promise<{ code?: string; message?: string }> {
  try {
    await promise;
  } catch (error) {
    const e = error as { code?: string; message?: string; cause?: { code?: string } };
    return e.cause?.code ? (e.cause as { code?: string; message?: string }) : e;
  }
  return {};
}

const newToken = () => randomBytes(32).toString("base64url");
const sha = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");

let owner: string;
let staff: string; // business_owner of the shop
let sponsor: string;
let otherOwner: string;
let alice: string;
let bob: string;
let carol: string;
let org: string;
let otherOrg: string;
let biz: string;
let loc: string;

function inOrg<T>(userId: string, fn: (tx: Transaction) => Promise<T>, organizationId = org) {
  return withTenant(api.db, { userId, organizationId }, fn);
}
function asUser<T>(userId: string, fn: (tx: Transaction) => Promise<T>) {
  return withTenant(api.db, { userId }, fn);
}

interface CampaignSetup {
  verification: "rotating_qr" | "merchant_confirm";
  max?: number;
  requireMarketingConsent?: boolean;
  published?: boolean;
  points?: number;
}

async function setupCampaign(name: string, opts: CampaignSetup) {
  return inOrg(owner, async (tx) => {
    const published = opts.published ?? true;
    const [c] = await tx
      .insert(campaigns)
      .values({
        organizationId: org,
        name,
        type: "treasure_hunt",
        lifecycle: published ? "published" : "draft",
        publishedVersion: published ? 1 : null,
        startsAt: sql`now() - interval '1 hour'`,
        endsAt: sql`now() + interval '1 day'`,
        createdBy: owner,
        publishedAt: published ? sql`now()` : null,
      })
      .returning({ id: campaigns.id });
    await tx.insert(campaignVersions).values({
      organizationId: org,
      campaignId: c!.id,
      version: 1,
      createdBy: owner,
      config: {
        schemaVersion: 1,
        objective: "footfall",
        type: "treasure_hunt",
        name,
        audience: {
          scope: "all",
          requireMarketingConsent: opts.requireMarketingConsent ?? false,
        },
        rules: {
          startsAt: "2026-12-01",
          endsAt: "2026-12-31",
          maxParticipationsPerCustomer: opts.max ?? 1,
          verification: opts.verification,
        },
        locationIds: [loc],
        rewards: { pointsPerAction: 10, rewardIds: [] },
        branding: { headline: name, accentColor: "#4c1d95" },
      },
    });
    await tx
      .insert(campaignLocations)
      .values({ organizationId: org, campaignId: c!.id, locationId: loc });
    const [cp] = await tx
      .insert(checkpoints)
      .values({
        organizationId: org,
        campaignId: c!.id,
        locationId: loc,
        name: "Front desk",
        points: opts.points ?? 10,
      })
      .returning({ id: checkpoints.id });
    return { campaignId: c!.id, checkpointId: cp!.id };
  });
}

async function join(userId: string, campaignId: string, consents: string[] = []) {
  return asUser(userId, async (tx) => {
    const r = await tx.execute<{ participation_id: string; joined: boolean; customer_id: string }>(
      sql`select * from public.engage_join_campaign(${campaignId}::uuid, ${`{${consents.join(",")}}`}::text[])`,
    );
    return r.rows[0]!;
  });
}

async function issue(userId: string, checkpointId: string, ttl = 60, organizationId = org) {
  const t = newToken();
  await inOrg(
    userId,
    (tx) =>
      tx.execute(
        sql`select public.engage_issue_visit_token(${checkpointId}::uuid, ${sha(t)}, ${ttl})`,
      ),
    organizationId,
  );
  return t;
}

async function verify(userId: string, t: string) {
  return asUser(userId, async (tx) => {
    const r = await tx.execute<{ visit_id: string; points: number }>(
      sql`select * from public.engage_verify_visit_with_token(${t})`,
    );
    return r.rows[0]!;
  });
}

beforeAll(async () => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 2 });
  api = createDatabase({ url: inject("apiUrl"), max: 6 });
  owner = await createUser("owner@m4.test", "Olivia Owner");
  staff = await createUser("staff@m4.test", "Sam Staff");
  sponsor = await createUser("sponsor@m4.test", "Spencer Sponsor");
  otherOwner = await createUser("other@m4.test", "Oscar Other");
  alice = await createUser("alice@m4.test", "Alice Wonder");
  bob = await createUser("bob@m4.test", "Bob");
  carol = await createUser("carol@m4.test", "Carol Race");

  const createOrg = (userId: string, slug: string) =>
    asUser(userId, async (tx) => {
      const r = await tx.execute<{ id: string }>(
        sql`select public.engage_create_organization(${slug}, ${slug}) as id`,
      );
      return r.rows[0]!.id;
    });
  org = await createOrg(owner, "m4-fest");
  otherOrg = await createOrg(otherOwner, "m4-other");

  await inOrg(owner, async (tx) => {
    const [b] = await tx
      .insert(businesses)
      .values({ organizationId: org, slug: "m4-shop", name: "Shop", status: "active" })
      .returning({ id: businesses.id });
    biz = b!.id;
    const [l] = await tx
      .insert(locations)
      .values({ organizationId: org, businessId: biz, name: "Main street" })
      .returning({ id: locations.id });
    loc = l!.id;
    await tx
      .insert(businessMembers)
      .values({ organizationId: org, businessId: biz, userId: staff, role: "business_owner" });
    await tx.insert(orgMembers).values({ organizationId: org, userId: sponsor, role: "sponsor" });
  });
});

afterAll(async () => {
  await api?.close();
  await admin?.end();
});

describe("joining a campaign", () => {
  it("creates the customer, the participation and a terms consent once", async () => {
    const { campaignId } = await setupCampaign("Join test", { verification: "rotating_qr" });
    const first = await join(alice, campaignId, ["marketing_email"]);
    expect(first.joined).toBe(true);
    const again = await join(alice, campaignId, ["marketing_email"]);
    expect(again.joined).toBe(false);
    expect(again.participation_id).toBe(first.participation_id);

    const { rows } = await admin.query<{ purpose: string; n: number }>(
      `select purpose, count(*)::int as n from public.consents where customer_id = $1
       group by purpose order by purpose`,
      [first.customer_id],
    );
    expect(rows).toEqual([
      { purpose: "marketing_email", n: 1 },
      { purpose: "terms", n: 1 },
    ]);
  });

  it("refuses draft campaigns without revealing them", async () => {
    const { campaignId } = await setupCampaign("Draft", {
      verification: "rotating_qr",
      published: false,
    });
    const e = await pgError(join(alice, campaignId));
    expect(e.code).toBe("P0001");
    expect(e.message).toMatch(/^CAMPAIGN_NOT_FOUND/);
  });

  it("requires a marketing consent when the campaign asks for one", async () => {
    const { campaignId } = await setupCampaign("Consent", {
      verification: "rotating_qr",
      requireMarketingConsent: true,
    });
    const e = await pgError(join(bob, campaignId));
    expect(e.message).toMatch(/^CONSENT_REQUIRED/);
    expect((await join(bob, campaignId, ["marketing_sms"])).joined).toBe(true);
  });

  it("is concurrency-safe: two simultaneous joins create one participation", async () => {
    const { campaignId } = await setupCampaign("Join race", { verification: "rotating_qr" });
    const results = await Promise.all([join(bob, campaignId), join(bob, campaignId)]);
    expect(results.filter((r) => r.joined)).toHaveLength(1);
    const { rows } = await admin.query(
      "select 1 from public.participations where campaign_id = $1",
      [campaignId],
    );
    expect(rows).toHaveLength(1);
  });
});

describe("rotating QR verification", () => {
  let campaignId: string;
  let checkpointId: string;

  beforeAll(async () => {
    ({ campaignId, checkpointId } = await setupCampaign("Rotating", {
      verification: "rotating_qr",
      max: 3,
      points: 25,
    }));
    await join(alice, campaignId);
    await join(bob, campaignId);
    await join(carol, campaignId);
  });

  it("lets staff at the location issue a token, but not sponsors or other orgs", async () => {
    await issue(staff, checkpointId);
    await issue(owner, checkpointId);
    expect((await pgError(issue(sponsor, checkpointId))).message).toMatch(/^CHECKPOINT_NOT_FOUND/);
    expect((await pgError(issue(alice, checkpointId))).message).toMatch(/^CHECKPOINT_NOT_FOUND/);
    expect((await pgError(issue(otherOwner, checkpointId, 60, otherOrg))).message).toMatch(
      /^CHECKPOINT_NOT_FOUND/,
    );
  });

  it("verifies a visit once and rejects a replay of the same token", async () => {
    const t = await issue(staff, checkpointId);
    const visit = await verify(alice, t);
    expect(visit.points).toBe(25);
    expect((await pgError(verify(alice, t))).message).toMatch(/^TOKEN_INVALID/);
  });

  it("lets exactly one of two customers racing for the same token win", async () => {
    const t = await issue(staff, checkpointId);
    const results = await Promise.allSettled([verify(bob, t), verify(carol, t)]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    const reason = failed[0]!.reason as { cause?: { message?: string }; message?: string };
    expect(reason.cause?.message ?? reason.message).toMatch(/TOKEN_INVALID/);
    const { rows } = await admin.query(
      "select 1 from public.visits v join public.visit_tokens t on t.id = v.visit_token_id where t.token_hash = $1",
      [sha(t)],
    );
    expect(rows).toHaveLength(1);
  });

  it("allows one visit per checkpoint per local day, even with two tokens at once", async () => {
    await admin.query(
      "update public.visits set visit_date = visit_date - 1 where checkpoint_id = $1",
      [checkpointId],
    );
    const [t1, t2] = [await issue(staff, checkpointId), await issue(staff, checkpointId)];
    const results = await Promise.allSettled([verify(alice, t1), verify(alice, t2)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    const reason = failed.reason as { cause?: { message?: string } };
    expect(reason.cause?.message).toMatch(/^ALREADY_VERIFIED_TODAY/);
  });

  it("stops at maxParticipationsPerCustomer", async () => {
    const shiftDays = () =>
      admin.query("update public.visits set visit_date = visit_date - 1 where checkpoint_id = $1", [
        checkpointId,
      ]);
    const count = async () => {
      const { rows } = await admin.query<{ n: number }>(
        `select count(*)::int as n from public.visits v
         join public.customers c on c.id = v.customer_id
         where v.checkpoint_id = $1 and c.user_id = $2`,
        [checkpointId, alice],
      );
      return rows[0]!.n;
    };
    // Alice collects visits on separate days up to the limit (3).
    while ((await count()) < 3) {
      await shiftDays();
      await verify(alice, await issue(staff, checkpointId));
    }
    await shiftDays();
    const t = await issue(staff, checkpointId);
    expect((await pgError(verify(alice, t))).message).toMatch(/^VISIT_LIMIT/);
    // The token was not consumed: someone else can still use it.
    await shiftDays();
    await verify(bob, t);
  });

  it("rejects expired tokens and customers who haven't joined", async () => {
    const expired = await issue(staff, checkpointId, 30);
    await admin.query(
      `update public.visit_tokens set created_at = now() - interval '10 minutes',
         expires_at = now() - interval '9 minutes' where token_hash = $1`,
      [sha(expired)],
    );
    expect((await pgError(verify(bob, expired))).message).toMatch(/^TOKEN_INVALID/);

    const stranger = await createUser("stranger@m4.test", "Stranger");
    const t = await issue(staff, checkpointId);
    expect((await pgError(verify(stranger, t))).message).toMatch(/^NOT_JOINED/);
    expect((await pgError(verify(stranger, "not-a-real-token"))).message).toMatch(/^TOKEN_INVALID/);
  });

  it("refuses visits when the location's business is suspended", async () => {
    await inOrg(owner, (tx) =>
      tx.update(businesses).set({ status: "suspended" }).where(eq(businesses.id, biz)),
    );
    try {
      await admin.query(
        "update public.visits set visit_date = visit_date - 1 where checkpoint_id = $1",
        [checkpointId],
      );
      const t = await issue(staff, checkpointId);
      expect((await pgError(verify(bob, t))).message).toMatch(/^CHECKPOINT_INACTIVE/);
    } finally {
      await inOrg(owner, (tx) =>
        tx.update(businesses).set({ status: "active" }).where(eq(businesses.id, biz)),
      );
    }
  });
});

describe("merchant confirm verification", () => {
  let campaignId: string;
  let checkpointId: string;
  const code = "MCHK23";

  async function claim(userId: string, qr = code) {
    return asUser(userId, async (tx) => {
      const r = await tx.execute<{
        claim_id: string;
        short_code: string;
        created: boolean;
      }>(sql`select * from public.engage_create_visit_claim(${qr})`);
      return r.rows[0]!;
    });
  }
  async function decide(userId: string, claimId: string, confirm: boolean, organizationId = org) {
    return inOrg(
      userId,
      async (tx) => {
        const r = await tx.execute<{ status: string; visit_id: string | null }>(
          sql`select * from public.engage_decide_visit_claim(${claimId}::uuid, ${confirm})`,
        );
        return r.rows[0]!;
      },
      organizationId,
    );
  }

  beforeAll(async () => {
    ({ campaignId, checkpointId } = await setupCampaign("Merchant", {
      verification: "merchant_confirm",
    }));
    await inOrg(owner, (tx) =>
      tx.insert(qrCodes).values({
        organizationId: org,
        code,
        type: "checkpoint",
        label: "Front desk",
        campaignId,
        locationId: loc,
        checkpointId,
        createdBy: owner,
      }),
    );
    await join(alice, campaignId);
  });

  it("opens one pending claim and shows staff a masked name", async () => {
    const first = await claim(alice);
    expect(first.created).toBe(true);
    expect(first.short_code).toMatch(/^\d{4}$/);
    const second = await claim(alice);
    expect(second).toMatchObject({ claim_id: first.claim_id, created: false });

    const pending = await inOrg(staff, async (tx) => {
      const r = await tx.execute<{ claim_id: string; customer_label: string }>(
        sql`select * from public.engage_pending_visit_claims(${checkpointId}::uuid)`,
      );
      return r.rows;
    });
    expect(pending).toEqual([
      expect.objectContaining({ claim_id: first.claim_id, customer_label: "Alice W." }),
    ]);
    const sponsorView = await inOrg(sponsor, async (tx) => {
      const r = await tx.execute(
        sql`select * from public.engage_pending_visit_claims(${checkpointId}::uuid)`,
      );
      return r.rows;
    });
    expect(sponsorView).toEqual([]);
  });

  it("records the visit when staff confirm, exactly once", async () => {
    const { claim_id } = await claim(alice);
    expect((await pgError(decide(otherOwner, claim_id, true, otherOrg))).message).toMatch(
      /^CLAIM_NOT_FOUND/,
    );
    expect((await pgError(decide(sponsor, claim_id, true))).message).toMatch(/^CLAIM_NOT_FOUND/);

    const results = await Promise.allSettled([
      decide(staff, claim_id, true),
      decide(owner, claim_id, true),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);

    const status = await asUser(alice, async (tx) => {
      const r = await tx.execute<{ status: string; visit_id: string | null }>(
        sql`select * from public.engage_get_visit_claim(${claim_id}::uuid)`,
      );
      return r.rows[0]!;
    });
    expect(status.status).toBe("confirmed");
    expect(status.visit_id).toBeTruthy();
    // Bob can't read Alice's claim.
    const bobView = await asUser(bob, async (tx) => {
      const r = await tx.execute(
        sql`select * from public.engage_get_visit_claim(${claim_id}::uuid)`,
      );
      return r.rows;
    });
    expect(bobView).toEqual([]);
  });

  it("rejects claims for the wrong method and staff tokens for merchant campaigns", async () => {
    expect((await pgError(issue(staff, checkpointId))).message).toMatch(
      /^WRONG_VERIFICATION_METHOD/,
    );
    expect((await pgError(claim(alice, "ZZZZZZ"))).message).toMatch(/^CHECKPOINT_NOT_FOUND/);
  });
});

describe("QR scans", () => {
  it("records scans for active codes only and never for unknown ones", async () => {
    const { campaignId } = await setupCampaign("Scan", { verification: "rotating_qr" });
    const [qr] = await inOrg(owner, (tx) =>
      tx
        .insert(qrCodes)
        .values({
          organizationId: org,
          code: "SCAN23",
          type: "campaign",
          label: "Poster",
          campaignId,
        })
        .returning({ id: qrCodes.id }),
    );
    const visitor = "a".repeat(64);
    const resolve = (c: string) =>
      api.pool.query("select * from public.engage_resolve_qr($1, $2)", [c, visitor]);

    expect((await resolve("SCAN23")).rows[0]).toMatchObject({ type: "campaign", status: "active" });
    expect((await resolve("NOPE99")).rows).toEqual([]);
    expect((await resolve("bad code'")).rows).toEqual([]);
    await inOrg(owner, (tx) =>
      tx.update(qrCodes).set({ status: "disabled" }).where(eq(qrCodes.id, qr!.id)),
    );
    expect((await resolve("SCAN23")).rows[0]).toMatchObject({ status: "disabled" });

    const { rows } = await admin.query("select 1 from public.qr_scans where qr_code_id = $1", [
      qr!.id,
    ]);
    expect(rows).toHaveLength(1);
  });

  it("enforces the code alphabet, https-only custom URLs and type references", async () => {
    for (const values of [
      { code: "BAD0O1", type: "campaign" as const }, // 0 and O are not in the alphabet
      { code: "GOOD23", type: "business" as const }, // business code without a business
      { code: "GOOD24", type: "location" as const, locationId: loc, customUrl: "http://x.test" },
    ]) {
      const e = await pgError(
        inOrg(owner, (tx) =>
          tx.insert(qrCodes).values({ organizationId: org, label: "x", ...values }),
        ),
      );
      expect(e.code).toBe("23514");
    }
  });
});

describe("isolation", () => {
  it("hides campaigns from other organizations and sponsors' writes", async () => {
    await setupCampaign("Isolation", { verification: "rotating_qr" });
    const theirs = await inOrg(otherOwner, (tx) => tx.select().from(campaigns), otherOrg);
    expect(theirs).toEqual([]);
    // Pointing the context at someone else's org doesn't help.
    const forged = await inOrg(otherOwner, (tx) => tx.select().from(campaigns));
    expect(forged).toEqual([]);

    const e = await pgError(
      inOrg(sponsor, (tx) =>
        tx.insert(campaigns).values({ organizationId: org, name: "Nope", type: "quiz" }),
      ),
    );
    expect(e.code).toBe("42501");
  });

  it("lets business staff read campaigns but not edit them", async () => {
    const rows = await inOrg(staff, (tx) => tx.select({ id: campaigns.id }).from(campaigns));
    expect(rows.length).toBeGreaterThan(0);
    const updated = await inOrg(staff, (tx) =>
      tx.update(campaigns).set({ name: "Hacked" }).returning({ id: campaigns.id }),
    );
    expect(updated).toEqual([]);
  });

  it("never lets the API role write visits, participations or tokens directly", async () => {
    const [cp] = await inOrg(owner, (tx) => tx.select().from(checkpoints).limit(1));
    for (const statement of [
      sql`insert into public.visit_tokens (organization_id, checkpoint_id, token_hash, issued_by, expires_at)
          values (${org}, ${cp!.id}, ${"b".repeat(64)}, ${owner}, now() + interval '1 minute')`,
      sql`select * from public.visit_claims`,
      sql`delete from public.visits`,
      sql`update public.participations set status = 'completed'`,
      sql`select public.engage_record_visit(gen_random_uuid(), gen_random_uuid(), 'rotating_qr', null, null, null)`,
    ]) {
      const e = await pgError(inOrg(owner, (tx) => tx.execute(statement)));
      expect(e.code).toBe("42501");
    }
  });

  it("shows customers only their own participations and visits", async () => {
    const own = await inOrg(alice, (tx) => tx.select().from(participations));
    expect(own.length).toBeGreaterThan(0);
    const { rows } = await admin.query<{ id: string }>(
      "select id from public.customers where user_id = $1 and organization_id = $2",
      [alice, org],
    );
    expect(own.every((p) => p.customerId === rows[0]!.id)).toBe(true);
    const ownVisits = await inOrg(alice, (tx) => tx.select().from(visits));
    expect(ownVisits.every((v) => v.customerId === rows[0]!.id)).toBe(true);
    expect(await inOrg(sponsor, (tx) => tx.select().from(visits))).toEqual([]);
  });
});

describe("events and read models", () => {
  it("emits participation.created and visit.verified events with outbox messages", async () => {
    const { rows } = await admin.query<{ type: string; n: number; outbox: number }>(
      `select e.type, count(*)::int as n, count(o.id)::int as outbox
         from public.domain_events e left join public.outbox o on o.event_id = e.id
        where e.organization_id = $1 and e.type in ('participation.created', 'visit.verified')
        group by e.type order by e.type`,
      [org],
    );
    const visitsCount = await admin.query<{ n: number }>(
      "select count(*)::int as n from public.visits where organization_id = $1",
      [org],
    );
    const partsCount = await admin.query<{ n: number }>(
      "select count(*)::int as n from public.participations where organization_id = $1",
      [org],
    );
    expect(rows).toEqual([
      { type: "participation.created", n: partsCount.rows[0]!.n, outbox: partsCount.rows[0]!.n },
      { type: "visit.verified", n: visitsCount.rows[0]!.n, outbox: visitsCount.rows[0]!.n },
    ]);
  });

  it("gives sponsors aggregate counts and customers the public campaign with progress", async () => {
    const { campaignId, checkpointId } = await setupCampaign("Read model", {
      verification: "rotating_qr",
    });
    await join(alice, campaignId);
    await verify(alice, await issue(staff, checkpointId));

    const counts = await inOrg(sponsor, async (tx) => {
      const r = await tx.execute<{ participants: number; verified_visits: number }>(
        sql`select * from public.engage_campaign_counts(${`{${campaignId}}`}::uuid[])`,
      );
      return r.rows[0]!;
    });
    expect(counts).toMatchObject({ participants: 1, verified_visits: 1 });
    const outsider = await inOrg(
      otherOwner,
      async (tx) =>
        (
          await tx.execute(
            sql`select * from public.engage_campaign_counts(${`{${campaignId}}`}::uuid[])`,
          )
        ).rows,
    );
    expect(outsider).toEqual([]);

    const view = await asUser(alice, async (tx) => {
      const r = await tx.execute<{ c: Record<string, unknown> }>(
        sql`select public.engage_public_campaign(${campaignId}::uuid) as c`,
      );
      return r.rows[0]!.c as {
        status: string;
        checkpoints: { id: string }[];
        me: { joined: boolean; visits: { checkpointId: string }[] };
      };
    });
    expect(view.status).toBe("active");
    expect(view.checkpoints.map((c) => c.id)).toEqual([checkpointId]);
    expect(view.me).toMatchObject({ joined: true, visits: [{ checkpointId }] });

    const anonymous = await api.pool.query<{ c: { me: unknown } }>(
      "select public.engage_public_campaign($1::uuid) as c",
      [campaignId],
    );
    expect(anonymous.rows[0]!.c.me).toBeNull();
    const { campaignId: draft } = await setupCampaign("Hidden", {
      verification: "rotating_qr",
      published: false,
    });
    const hidden = await api.pool.query("select public.engage_public_campaign($1::uuid) as c", [
      draft,
    ]);
    expect(hidden.rows[0]!.c).toBeNull();
  });
});
