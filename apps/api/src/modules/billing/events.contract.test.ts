import { describe, expect, it } from "vitest";
import { SubscriptionChangedSchema, type SubscriptionChangedPayload } from "./events.js";

describe("billing.SubscriptionChanged.v1 contract", () => {
  it("parses the full payload", () => {
    const payload: SubscriptionChangedPayload = {
      familyId: "5b0e8c9e-2a39-4d6e-9d5b-0f0a8f0c1111",
      planKey: "plus",
      memberLimit: 8,
      aiQuotaMonth: 300,
      historyMonths: 24,
      planId: "plus",
      state: "active",
      periodEnd: "2027-01-01T00:00:00.000Z",
      reason: "payment",
    };
    expect(SubscriptionChangedSchema.parse(payload)).toEqual(payload);
  });

  it("parses the staff-change shape without optional fields", () => {
    const p = {
      familyId: "5b0e8c9e-2a39-4d6e-9d5b-0f0a8f0c1111",
      planKey: "free",
      memberLimit: 3,
      aiQuotaMonth: 30,
      historyMonths: 6,
    };
    expect(SubscriptionChangedSchema.parse(p)).toEqual(p);
  });

  it("rejects a payload missing limits or with an unknown reason", () => {
    expect(SubscriptionChangedSchema.safeParse({ familyId: "x", planKey: "plus" }).success).toBe(false);
    expect(
      SubscriptionChangedSchema.safeParse({
        familyId: "5b0e8c9e-2a39-4d6e-9d5b-0f0a8f0c1111",
        planKey: "plus",
        memberLimit: 1,
        aiQuotaMonth: 1,
        historyMonths: 1,
        reason: "bogus",
      }).success,
    ).toBe(false);
  });
});
