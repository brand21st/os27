import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  billingDetails,
  billingInvoices,
  billingSubscriptions,
  type DatabaseHandle,
  type Transaction,
  withTenant,
} from "@engage/database";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { recordChange } from "../common/changes.js";
import { ENV, type Env } from "../config/env.js";
import { DATABASE } from "../database/database.tokens.js";
import type {
  BillingDetailsBody,
  BillingInterval,
  ChangePlanBody,
  PlanId,
  VerifyCheckoutBody,
} from "./billing.schemas.js";
import {
  type CheckoutOptions,
  type GatewaySubscription,
  PaymentsGateway,
  PaymentsGatewayError,
  type PaymentsEnvironment,
} from "./payments.gateway.js";

type UsageMetric = "locations" | "team" | "campaigns" | "qrCodes" | "customers";
const METRICS: UsageMetric[] = ["locations", "team", "campaigns", "qrCodes", "customers"];

/** `Plan` in apps/web/lib/dashboard/contracts.ts. */
export interface PlanView {
  id: PlanId;
  name: string;
  summary: string;
  /** Per interval in whole currency units, exactly as Razorpay charges it; null = not on sale. */
  price: Record<BillingInterval, number | null>;
  currency: string;
  limits: Record<UsageMetric, number | null>;
  features: string[];
}

export type SubscriptionStatus =
  | "none"
  | "activating"
  | "active"
  | "past_due"
  | "paused"
  | "cancelled";

/** `BillingOverview` in apps/web/lib/dashboard/contracts.ts. */
export interface BillingOverviewView {
  ready: boolean;
  setupNote: string | null;
  environment: PaymentsEnvironment | null;
  plan: PlanId | null;
  interval: BillingInterval | null;
  status: SubscriptionStatus;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  scheduledChange: { plan: PlanId; interval: BillingInterval; at: string } | null;
  paymentMethod: { label: string } | null;
  details: {
    legalName: string;
    email: string;
    taxId: string | null;
    address: string;
  } | null;
  usage: Record<UsageMetric, number>;
  invoices: {
    id: string;
    number: string;
    issuedAt: string;
    periodStart: string | null;
    periodEnd: string | null;
    description: string;
    subtotal: number;
    tax: number;
    total: number;
    currency: string;
    status: "paid" | "open" | "void";
    url: string | null;
  }[];
}

export interface BillingChangeResult {
  billing: BillingOverviewView;
  /** Open Razorpay Checkout with these, then send what it returns to /verify. */
  checkout: CheckoutOptions | null;
}

type SubRow = typeof billingSubscriptions.$inferSelect;

const LIVE = ["active", "pending", "halted", "paused"] as const;
const ENDED = ["cancelled", "completed", "expired"] as const;
const isLive = (s: SubRow) => (LIVE as readonly string[]).includes(s.status);
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
const minor = (n: number | string | null) => (n === null ? null : Number(n) / 100);
const intervalWord = (i: BillingInterval) => (i === "month" ? "monthly" : "yearly");
/** Ten years of renewals; Razorpay needs a number of billing cycles. */
const CYCLES: Record<BillingInterval, number> = { month: 120, year: 10 };

/** What a list of an organisation's subscriptions means right now. */
export function readState(subs: SubRow[]) {
  const sorted = [...subs].sort((a, b) => +b.createdAt - +a.createdAt);
  const current = sorted.find(isLive) ?? null;
  const scheduled = current
    ? (sorted.find(
        (s) => s.status === "authenticated" && s.replacesSubscriptionId === current.subscriptionId,
      ) ?? null)
    : null;
  const activating = current ? null : (sorted.find((s) => s.status === "authenticated") ?? null);
  const ended =
    current || activating
      ? null
      : (sorted.find((s) => (ENDED as readonly string[]).includes(s.status)) ?? null);
  const pendingCheckouts = sorted.filter((s) => s.status === "created");
  return { current, scheduled, activating, ended, pendingCheckouts };
}

@Injectable()
export class BillingService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(ENV) private readonly env: Env,
    private readonly gateway: PaymentsGateway,
  ) {}

  private get environment(): PaymentsEnvironment | null {
    return this.env.RAZORPAY_ENVIRONMENT ?? null;
  }

  /* ---------- Reads ---------- */

  async plans(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, async (tx) => ({ items: await this.catalog(tx) }));
  }

  async overview(user: AuthUser, tenant: TenantAccess) {
    return this.tx(user, tenant, (tx) => this.view(tx, tenant));
  }

  /* ---------- Changes ---------- */

  /**
   * Starts a subscription, schedules a plan change for the end of the paid period, or (with
   * the current plan) keeps a cancelled subscription going or drops a scheduled change.
   * Anything that needs a payment authorisation returns Razorpay Checkout options; nothing is
   * charged until the customer completes Checkout.
   */
  async changePlan(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    token: string,
    body: ChangePlanBody,
  ): Promise<BillingChangeResult> {
    const environment = this.requireEnvironment();
    return this.tx(user, tenant, async (tx) => {
      await this.lockOrg(tx, tenant);
      const plans = await this.catalog(tx);
      const plan = plans.find((p) => p.id === body.plan);
      const prices = await this.planIds(tx, environment);
      const razorpayPlanId = prices.get(`${body.plan}:${body.interval}`);
      if (!plan || plan.price[body.interval] === null || !razorpayPlanId) {
        throw new UnprocessableEntityException(
          `${plan?.name ?? "That plan"} isn’t available ${intervalWord(body.interval)} yet.`,
          { errorCode: "PLAN_UNAVAILABLE" },
        );
      }
      const state = readState(await this.subscriptions(tx, tenant, environment));
      const { current, scheduled, activating } = state;
      if (activating) {
        throw new ConflictException(
          "Your new subscription is starting. Try again once the first payment has gone through.",
          { errorCode: "SUBSCRIPTION_STARTING" },
        );
      }
      if (current && (current.status === "pending" || current.status === "halted")) {
        throw new ConflictException(
          "The last payment didn’t go through. Razorpay retries it; plan changes wait until it’s paid.",
          { errorCode: "PAYMENT_OVERDUE" },
        );
      }
      const samePlan =
        !!current && current.planCode === body.plan && current.interval === body.interval;
      const scheduledIsTarget =
        !!scheduled && scheduled.planCode === body.plan && scheduled.interval === body.interval;

      let dropped = false;
      if (samePlan && scheduled && !scheduledIsTarget) {
        // "Keep current plan": drop the scheduled switch. Razorpay can't undo the current
        // subscription's cancellation, so carrying on needs a new one from the period end.
        await this.cancelNow(tx, token, environment, scheduled);
        dropped = true;
        await this.audit(tx, user, meta, tenant, "billing.change_cancelled", {
          plan: scheduled.planCode,
          interval: scheduled.interval,
        });
        if (!current.cancelAtPeriodEnd) {
          return { billing: await this.view(tx, tenant), checkout: null };
        }
      }
      if (scheduledIsTarget) {
        throw new ConflictException("That change is already scheduled.", {
          errorCode: "CHANGE_ALREADY_SCHEDULED",
        });
      }
      if (samePlan && !current.cancelAtPeriodEnd) {
        throw new ConflictException(`You’re already on ${plan.name}, ${intervalWord(body.interval)}.`, {
          errorCode: "ALREADY_ON_PLAN",
        });
      }
      if (current && !current.currentEnd) {
        throw new ConflictException(
          "The current billing period hasn’t started yet. Try again once the first payment has gone through.",
          { errorCode: "SUBSCRIPTION_STARTING" },
        );
      }
      if (scheduled && !dropped) await this.cancelNow(tx, token, environment, scheduled);
      for (const stale of state.pendingCheckouts) {
        await this.cancelNow(tx, token, environment, stale).catch(() => undefined);
      }

      const details = await this.details(tx, tenant);
      const startAt = current?.currentEnd ?? null;
      const created = await this.call(() =>
        this.gateway.createSubscription(token, environment, {
          planId: razorpayPlanId,
          totalCount: CYCLES[body.interval],
          ...(startAt ? { startAt: Math.floor(startAt.getTime() / 1000) } : {}),
          subject: { type: "organization", id: tenant.organizationId },
          customerName: details?.legalName ?? null,
          customerEmail: details?.email ?? user.email,
          description: `${plan.name}, ${intervalWord(body.interval)}`,
          notes: { engage_plan: body.plan, engage_interval: body.interval },
        }),
      );
      await tx.insert(billingSubscriptions).values({
        organizationId: tenant.organizationId,
        environment,
        subscriptionId: created.subscription.subscriptionId,
        razorpayPlanId,
        planCode: body.plan,
        interval: body.interval,
        status: this.knownStatus(created.subscription.status, "created"),
        startAt: created.subscription.startAt
          ? new Date(created.subscription.startAt)
          : startAt,
        replacesSubscriptionId: current?.subscriptionId ?? null,
        createdBy: user.id,
      });
      await this.audit(tx, user, meta, tenant, "billing.checkout_started", {
        plan: body.plan,
        interval: body.interval,
        startsAt: iso(startAt),
      });
      return { billing: await this.view(tx, tenant), checkout: created.checkoutOptions };
    });
  }

  /** After Razorpay Checkout: InsForge checks the signature, then the old plan is wound down. */
  async verify(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    token: string,
    body: VerifyCheckoutBody,
  ) {
    const environment = this.requireEnvironment();
    return this.tx(user, tenant, async (tx) => {
      await this.lockOrg(tx, tenant);
      const subs = await this.subscriptions(tx, tenant, environment);
      const row = subs.find((s) => s.subscriptionId === body.subscriptionId);
      if (!row) throw new NotFoundException("Subscription not found.");
      const result = await this.call(() =>
        this.gateway.verifySubscription(token, environment, body),
      );
      if (!result.verified) {
        throw new UnprocessableEntityException(
          "Razorpay couldn’t confirm that payment. Nothing was changed.",
          { errorCode: "CHECKOUT_NOT_VERIFIED" },
        );
      }
      await this.applyGateway(tx, row, result.subscription);

      const replaced = row.replacesSubscriptionId
        ? subs.find((s) => s.subscriptionId === row.replacesSubscriptionId)
        : undefined;
      if (replaced && isLive(replaced) && !replaced.cancelAtPeriodEnd) {
        const r = await this.call(() =>
          this.gateway.cancelSubscription(token, environment, replaced.subscriptionId, true),
        );
        await this.applyGateway(tx, replaced, r.subscription, { cancelAtPeriodEnd: true });
      }
      const continuing =
        !!replaced && replaced.planCode === row.planCode && replaced.interval === row.interval;
      await this.audit(
        tx,
        user,
        meta,
        tenant,
        replaced ? (continuing ? "billing.renewed" : "billing.change_scheduled") : "billing.subscribed",
        { plan: row.planCode, interval: row.interval, startsAt: iso(row.startAt) },
      );
      return this.view(tx, tenant);
    });
  }

  /** Stops renewing at the end of the paid period, and drops any scheduled switch. */
  async cancel(user: AuthUser, tenant: TenantAccess, meta: RequestMeta, token: string) {
    const environment = this.requireEnvironment();
    return this.tx(user, tenant, async (tx) => {
      await this.lockOrg(tx, tenant);
      const { current, scheduled } = readState(await this.subscriptions(tx, tenant, environment));
      if (!current || (current.cancelAtPeriodEnd && !scheduled)) {
        throw new ConflictException("There’s no subscription to cancel.", {
          errorCode: "NOTHING_TO_CANCEL",
        });
      }
      if (!current.cancelAtPeriodEnd) {
        const r = await this.call(() =>
          this.gateway.cancelSubscription(token, environment, current.subscriptionId, true),
        );
        await this.applyGateway(tx, current, r.subscription, { cancelAtPeriodEnd: true });
      }
      if (scheduled) await this.cancelNow(tx, token, environment, scheduled);
      await this.audit(tx, user, meta, tenant, "billing.cancel_scheduled", {
        endsAt: iso(current.currentEnd),
      });
      return this.view(tx, tenant);
    });
  }

  async saveDetails(
    user: AuthUser,
    tenant: TenantAccess,
    meta: RequestMeta,
    body: BillingDetailsBody,
  ) {
    return this.tx(user, tenant, async (tx) => {
      const before = await this.details(tx, tenant);
      const same =
        before &&
        before.legalName === body.legalName &&
        before.email === body.email &&
        before.taxId === body.taxId &&
        before.address === body.address;
      if (!same) {
        await tx
          .insert(billingDetails)
          .values({ organizationId: tenant.organizationId, ...body, updatedBy: user.id })
          .onConflictDoUpdate({
            target: billingDetails.organizationId,
            set: { ...body, updatedBy: user.id },
          });
        await this.audit(tx, user, meta, tenant, "billing.details_updated", {
          taxIdChanged: (before?.taxId ?? null) !== body.taxId,
        });
      }
      return this.view(tx, tenant);
    });
  }

  /* ---------- Helpers ---------- */

  private requireEnvironment(): PaymentsEnvironment {
    const environment = this.environment;
    if (!environment) {
      throw new ServiceUnavailableException(
        "Billing isn’t switched on for Engage OS yet, so nothing can be bought.",
        { errorCode: "BILLING_NOT_SET_UP" },
      );
    }
    return environment;
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (!(error instanceof PaymentsGatewayError)) throw error;
      if (error.kind === "unavailable") {
        throw new ServiceUnavailableException(error.message, { errorCode: "PAYMENTS_UNAVAILABLE" });
      }
      throw new UnprocessableEntityException(`Razorpay refused: ${error.message}`, {
        errorCode: "PAYMENT_REJECTED",
      });
    }
  }

  private async cancelNow(
    tx: Transaction,
    token: string,
    environment: PaymentsEnvironment,
    row: SubRow,
  ) {
    const r = await this.call(() =>
      this.gateway.cancelSubscription(token, environment, row.subscriptionId, false),
    );
    await this.applyGateway(tx, row, r.subscription);
  }

  private knownStatus(status: string, fallback: SubRow["status"]): SubRow["status"] {
    const all: string[] = ["created", "authenticated", ...LIVE, ...ENDED];
    return (all.includes(status) ? status : fallback) as SubRow["status"];
  }

  /** Copies what InsForge just reported. Webhooks may update the row again later. */
  private async applyGateway(
    tx: Transaction,
    row: SubRow,
    s: GatewaySubscription,
    extra: { cancelAtPeriodEnd?: boolean } = {},
  ) {
    const date = (v: string | null, keep: Date | null) => (v ? new Date(v) : keep);
    await tx
      .update(billingSubscriptions)
      .set({
        status: this.knownStatus(s.status, row.status),
        startAt: date(s.startAt, row.startAt),
        currentStart: date(s.currentStart, row.currentStart),
        currentEnd: date(s.currentEnd, row.currentEnd),
        endedAt: date(s.endedAt, row.endedAt),
        ...(extra.cancelAtPeriodEnd !== undefined && {
          cancelAtPeriodEnd: extra.cancelAtPeriodEnd,
        }),
      })
      .where(eq(billingSubscriptions.id, row.id));
  }

  private lockOrg(tx: Transaction, tenant: TenantAccess) {
    return tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`billing:${tenant.organizationId}`}, 0))`,
    );
  }

  private async subscriptions(tx: Transaction, tenant: TenantAccess, environment: string) {
    return tx
      .select()
      .from(billingSubscriptions)
      .where(
        and(
          eq(billingSubscriptions.organizationId, tenant.organizationId),
          eq(billingSubscriptions.environment, environment as PaymentsEnvironment),
        ),
      )
      .orderBy(desc(billingSubscriptions.createdAt))
      .limit(50);
  }

  private async details(tx: Transaction, tenant: TenantAccess) {
    const [row] = await tx
      .select()
      .from(billingDetails)
      .where(eq(billingDetails.organizationId, tenant.organizationId));
    return row
      ? { legalName: row.legalName, email: row.email, taxId: row.taxId, address: row.address }
      : null;
  }

  private async planIds(tx: Transaction, environment: PaymentsEnvironment) {
    const rows = await tx.execute<{ plan_code: string; interval: string; razorpay_plan_id: string }>(
      sql`select plan_code, interval, razorpay_plan_id from public.billing_plan_prices
          where environment = ${environment}`,
    );
    return new Map(rows.rows.map((r) => [`${r.plan_code}:${r.interval}`, r.razorpay_plan_id]));
  }

  private async catalog(tx: Transaction): Promise<PlanView[]> {
    const environment = this.environment;
    const rows = await tx.execute<{
      code: PlanId;
      name: string;
      summary: string;
      features: string[];
      limits: Record<string, number | null>;
      month_amount: string | null;
      month_currency: string | null;
      year_amount: string | null;
      year_currency: string | null;
    }>(sql`select * from public.engage_billing_catalog(${environment ?? "none"})`);
    return rows.rows.map((r) => ({
      id: r.code,
      name: r.name,
      summary: r.summary,
      price: {
        month: environment ? minor(r.month_amount) : null,
        year: environment ? minor(r.year_amount) : null,
      },
      currency: r.month_currency ?? r.year_currency ?? "INR",
      limits: Object.fromEntries(
        METRICS.map((m) => {
          const v = r.limits[m];
          return [m, typeof v === "number" ? v : null];
        }),
      ) as Record<UsageMetric, number | null>,
      features: r.features,
    }));
  }

  private async view(tx: Transaction, tenant: TenantAccess): Promise<BillingOverviewView> {
    const environment = this.environment;
    const plans = await this.catalog(tx);
    const onSale = plans.some((p) => p.price.month !== null || p.price.year !== null);
    const ready = !!environment && onSale;
    const usage = await tx.execute<{ u: Record<UsageMetric, number> }>(
      sql`select public.engage_billing_usage(${tenant.organizationId}::uuid) as u`,
    );
    const details = await this.details(tx, tenant);
    const subs = environment ? await this.subscriptions(tx, tenant, environment) : [];
    const { current, scheduled, activating, ended } = readState(subs);
    const main = current ?? activating ?? ended;
    const invoices = environment
      ? await tx
          .select()
          .from(billingInvoices)
          .where(
            and(
              eq(billingInvoices.organizationId, tenant.organizationId),
              eq(billingInvoices.environment, environment),
              inArray(billingInvoices.status, ["paid", "open", "void"]),
            ),
          )
          .orderBy(desc(billingInvoices.issuedAt))
          .limit(36)
      : [];

    const status: SubscriptionStatus = current
      ? current.status === "paused"
        ? "paused"
        : current.status === "active"
          ? "active"
          : "past_due"
      : activating
        ? "activating"
        : ended
          ? "cancelled"
          : "none";
    const continues =
      !!current &&
      !!scheduled &&
      scheduled.planCode === current.planCode &&
      scheduled.interval === current.interval;

    return {
      ready,
      setupNote: !environment
        ? "Billing isn’t switched on for Engage OS yet. Nothing can be bought and nothing is charged."
        : !onSale
          ? "No plans are on sale yet: none is linked to an active Razorpay plan."
          : null,
      environment,
      plan: main?.planCode ?? null,
      interval: main?.interval ?? null,
      status,
      currentPeriodStart: iso(main?.currentStart ?? main?.startAt ?? null),
      currentPeriodEnd: iso(main?.currentEnd ?? main?.endedAt ?? null),
      cancelAtPeriodEnd: !!current?.cancelAtPeriodEnd && !scheduled,
      scheduledChange:
        scheduled && !continues && scheduled.planCode && scheduled.interval
          ? {
              plan: scheduled.planCode,
              interval: scheduled.interval,
              at: iso(scheduled.startAt ?? current?.currentEnd ?? null)!,
            }
          : null,
      paymentMethod: main?.paymentMethod ? { label: main.paymentMethod } : null,
      details,
      usage: Object.fromEntries(
        METRICS.map((m) => [m, Number(usage.rows[0]?.u?.[m] ?? 0)]),
      ) as Record<UsageMetric, number>,
      invoices: invoices.map((i) => ({
        id: i.id,
        number: i.number,
        issuedAt: iso(i.issuedAt)!,
        periodStart: iso(i.periodStart),
        periodEnd: iso(i.periodEnd),
        description: i.description,
        subtotal: minor(i.subtotal)!,
        tax: minor(i.tax)!,
        total: minor(i.total)!,
        currency: i.currency,
        status: i.status,
        url: i.url,
      })),
    };
  }

  private audit(
    tx: Transaction,
    user: AuthUser,
    meta: RequestMeta,
    tenant: TenantAccess,
    type: string,
    eventMetadata: Record<string, unknown>,
  ) {
    return recordChange(tx, user, meta, {
      organizationId: tenant.organizationId,
      type,
      targetType: "billing",
      targetId: tenant.organizationId,
      eventMetadata,
    });
  }

  private tx<T>(user: AuthUser, tenant: TenantAccess, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(
      this.database.db,
      { userId: user.id, organizationId: tenant.organizationId },
      fn,
    );
  }
}
