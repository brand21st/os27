import { describe, expect, it } from "vitest";
import {
  DEMO_PLANS,
  cancelDemoSubscription,
  changeDemoPlan,
  demoBilling,
  overLimits,
} from "./demo-billing";

// Demo billing follows the API's rules: switches wait for the paid period to end, choosing the
// current plan drops a switch or keeps a cancelled subscription going, and demo mode never
// opens Razorpay Checkout.

describe("demo billing", () => {
  it("schedules switches for the period end and never asks for Checkout", () => {
    const before = demoBilling("demo-festival");
    const r = changeDemoPlan("demo-festival", "scale", "month");
    expect(r.checkout).toBeNull();
    expect(r.billing).toMatchObject({
      plan: "growth",
      scheduledChange: { plan: "scale", interval: "month", at: before.currentPeriodEnd },
    });
    expect(() => changeDemoPlan("demo-festival", "scale", "month")).toThrow(/already scheduled/);
    expect(changeDemoPlan("demo-festival", "growth", "month").billing.scheduledChange).toBeNull();
    expect(() => changeDemoPlan("demo-festival", "growth", "month")).toThrow(/already on/);
  });

  it("cancels at period end and can be kept going with the current plan", () => {
    expect(cancelDemoSubscription("demo-festival")).toMatchObject({ cancelAtPeriodEnd: true });
    const kept = changeDemoPlan("demo-festival", "growth", "month").billing;
    expect(kept.cancelAtPeriodEnd).toBe(false);
  });

  it("holds plan changes while a payment is overdue", () => {
    expect(demoBilling("demo-retail").status).toBe("past_due");
    expect(() => changeDemoPlan("demo-retail", "growth", "month")).toThrow(/didn’t go through/);
  });

  it("lists the limits current usage would break", () => {
    const tiny = { ...DEMO_PLANS[0]!, limits: { ...DEMO_PLANS[0]!.limits, team: 0 } };
    const lines = overLimits({ locations: 0, team: 2, campaigns: 0, qrCodes: 0, customers: 0 }, tiny);
    expect(lines).toEqual(["Team members: 2 in use, Starter allows 0"]);
  });
});
