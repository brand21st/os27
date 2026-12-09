import { Inject, Injectable, Logger } from "@nestjs/common";
import { ENV, type Env } from "../config/env.js";

export type PaymentsEnvironment = "test" | "live";

/** The fields Engage OS uses from InsForge's Razorpay subscription. */
export interface GatewaySubscription {
  subscriptionId: string;
  planId: string;
  status: string;
  startAt: string | null;
  currentStart: string | null;
  currentEnd: string | null;
  endedAt: string | null;
}

/** Passed straight to Razorpay Checkout.js in the browser. Holds only the public key id. */
export interface CheckoutOptions {
  key: string;
  subscription_id: string;
  name?: string | null;
  description?: string | null;
  prefill: { name?: string | null; email?: string | null; contact?: string | null };
  callback_url?: string | null;
}

export interface CreateSubscriptionInput {
  planId: string;
  totalCount: number;
  /** Unix seconds. Omitted = charge now. */
  startAt?: number;
  subject: { type: "organization"; id: string };
  customerName: string | null;
  customerEmail: string | null;
  description: string;
  notes: Record<string, string>;
}

export class PaymentsGatewayError extends Error {
  constructor(
    /** unavailable: InsForge or Razorpay can't be reached or isn't set up. rejected: they said no. */
    readonly kind: "unavailable" | "rejected",
    message: string,
  ) {
    super(message);
    this.name = "PaymentsGatewayError";
  }
}

/**
 * Razorpay subscriptions through InsForge's managed payments integration. Every call carries the
 * signed-in user's own InsForge token, so InsForge applies the database's billing permissions
 * as well; Engage OS never holds Razorpay's secret key.
 */
export abstract class PaymentsGateway {
  abstract createSubscription(
    token: string,
    environment: PaymentsEnvironment,
    input: CreateSubscriptionInput,
  ): Promise<{ subscription: GatewaySubscription; checkoutOptions: CheckoutOptions }>;

  abstract verifySubscription(
    token: string,
    environment: PaymentsEnvironment,
    input: { subscriptionId: string; paymentId: string; signature: string },
  ): Promise<{ verified: boolean; subscription: GatewaySubscription }>;

  abstract cancelSubscription(
    token: string,
    environment: PaymentsEnvironment,
    subscriptionId: string,
    atCycleEnd: boolean,
  ): Promise<{ subscription: GatewaySubscription }>;
}

const TIMEOUT_MS = 20_000;
type Fetch = typeof fetch;

@Injectable()
export class InsforgePaymentsGateway extends PaymentsGateway {
  private readonly logger = new Logger("Payments");
  private fetchImpl: Fetch = (...args) => fetch(...args);

  constructor(@Inject(ENV) private readonly env: Env) {
    super();
  }

  /** Test seam. */
  useFetch(fetchImpl: Fetch): this {
    this.fetchImpl = fetchImpl;
    return this;
  }

  createSubscription(token: string, environment: PaymentsEnvironment, input: CreateSubscriptionInput) {
    return this.post<{ subscription: GatewaySubscription; checkoutOptions: CheckoutOptions }>(
      token,
      `${environment}/subscriptions`,
      input,
    );
  }

  verifySubscription(
    token: string,
    environment: PaymentsEnvironment,
    input: { subscriptionId: string; paymentId: string; signature: string },
  ) {
    return this.post<{ verified: boolean; subscription: GatewaySubscription }>(
      token,
      `${environment}/subscriptions/verify`,
      input,
    );
  }

  cancelSubscription(
    token: string,
    environment: PaymentsEnvironment,
    subscriptionId: string,
    atCycleEnd: boolean,
  ) {
    return this.post<{ subscription: GatewaySubscription }>(
      token,
      `${environment}/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`,
      { cancelAtCycleEnd: atCycleEnd },
    );
  }

  private async post<T>(token: string, path: string, body: unknown): Promise<T> {
    const url = `${this.env.INSFORGE_URL}/api/payments/razorpay/${path}`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn(`Payments request failed: ${(error as Error).message}`);
      throw new PaymentsGatewayError(
        "unavailable",
        "Couldn’t reach the payment service. Try again in a minute.",
      );
    }
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      json = {};
    }
    if (res.ok) return json as T;
    const message =
      (typeof json.message === "string" && json.message) ||
      (typeof json.error === "string" && json.error) ||
      `Payment service answered ${res.status}.`;
    this.logger.warn(`Payments ${path} answered ${res.status}: ${message}`);
    if (res.status >= 500 || res.status === 404 || res.status === 401) {
      throw new PaymentsGatewayError(
        "unavailable",
        "The payment service isn’t available right now. Try again in a minute.",
      );
    }
    throw new PaymentsGatewayError("rejected", message);
  }
}
