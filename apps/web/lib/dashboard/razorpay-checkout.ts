"use client";

/*
 * Razorpay Checkout runs in the browser: it collects the card, UPI mandate or bank details
 * itself, so they never reach Engage OS. The API creates the subscription (through InsForge)
 * and returns these options; Checkout hands back a signed result that the API verifies.
 */
import type { RazorpayCheckoutOptions } from "./contracts";

const SRC = "https://checkout.razorpay.com/v1/checkout.js";

interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_subscription_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open(): void;
  on(event: "payment.failed", cb: (e: { error?: { description?: string } }) => void): void;
}

type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

let loading: Promise<RazorpayConstructor> | null = null;

function loadCheckout(): Promise<RazorpayConstructor> {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  loading ??= new Promise<RazorpayConstructor>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SRC;
    script.async = true;
    script.onload = () =>
      window.Razorpay
        ? resolve(window.Razorpay)
        : reject(new Error("Razorpay Checkout didn’t load."));
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("Couldn’t load Razorpay Checkout. Check your connection and try again."));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export interface CheckoutResult {
  subscriptionId: string;
  paymentId: string;
  signature: string;
}

/** Opens Checkout. Resolves with Razorpay's signed result, or null if the customer closed it. */
export async function openRazorpayCheckout(
  options: RazorpayCheckoutOptions,
): Promise<CheckoutResult | null> {
  const Razorpay = await loadCheckout();
  return new Promise((resolve, reject) => {
    let settled = false;
    const rzp = new Razorpay({
      ...options,
      handler: (r: RazorpayResponse) => {
        settled = true;
        resolve({
          subscriptionId: r.razorpay_subscription_id,
          paymentId: r.razorpay_payment_id,
          signature: r.razorpay_signature,
        });
      },
      modal: {
        ondismiss: () => {
          if (!settled) resolve(null);
        },
      },
    });
    rzp.on("payment.failed", (e) => {
      settled = true;
      reject(new Error(e.error?.description ?? "The payment didn’t go through."));
    });
    rzp.open();
  });
}
