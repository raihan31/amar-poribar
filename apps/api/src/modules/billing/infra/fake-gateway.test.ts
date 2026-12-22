import { describe, expect, it } from "vitest";
import { FakeGateway, signFakeBody } from "./fake-gateway.js";
import { gatewayDriver, selectGateway } from "./gateway-factory.js";

const input = {
  paymentId: "p1",
  amountPaisa: 49900,
  currency: "BDT" as const,
  description: "Plus",
  returnUrl: "https://x/return",
  cancelUrl: "https://x/cancel",
};

describe("fake gateway", () => {
  it("signature verifies", async () => {
    const g = new FakeGateway({ secret: "s" });
    const c = await g.createCheckout(input);
    expect(c.checkoutUrl).toContain(c.providerRef);
    expect(await g.queryPayment(c.providerRef)).toEqual({ status: "pending" });
    const w = g.simulate(c.providerRef, "paid");
    const r = g.verifyWebhook(w.headers, w.rawBody);
    expect(r.ok && r.event).toMatchObject({ providerRef: c.providerRef, status: "paid", amountPaisa: 49900 });
    expect(await g.queryPayment(c.providerRef)).toEqual({ status: "paid", paidAmountPaisa: 49900 });
  });

  it("tampered body fails", async () => {
    const g = new FakeGateway({ secret: "s" });
    const c = await g.createCheckout(input);
    const w = g.simulate(c.providerRef, "failed");
    const tampered = Buffer.from(w.rawBody.toString().replace("failed", "paid"));
    expect(g.verifyWebhook(w.headers, tampered)).toEqual({ ok: false, reason: "bad_signature" });
    expect(g.verifyWebhook({}, w.rawBody)).toEqual({ ok: false, reason: "missing_signature" });
    const other = new FakeGateway({ secret: "other" });
    expect(other.verifyWebhook(w.headers, w.rawBody).ok).toBe(false);
    const junk = Buffer.from("nope");
    expect(g.verifyWebhook({ "X-Fake-Signature": signFakeBody("s", junk) }, junk)).toEqual({
      ok: false,
      reason: "bad_body",
    });
  });

  it("replay produces identical eventId", async () => {
    const g = new FakeGateway({ secret: "s" });
    const c = await g.createCheckout(input);
    const a = g.simulate(c.providerRef, "paid");
    const b = g.simulate(c.providerRef, "paid");
    const ea = g.verifyWebhook(a.headers, a.rawBody);
    const eb = g.verifyWebhook(b.headers, b.rawBody);
    expect(ea.ok && eb.ok && ea.event.eventId === eb.event.eventId).toBe(true);
  });
});

describe("driver selection", () => {
  it("defaults to fake outside production and live in production", () => {
    expect(gatewayDriver("nagad", {})).toBe("fake");
    expect(gatewayDriver("nagad", { NODE_ENV: "production" })).toBe("live");
    expect(gatewayDriver("nagad", { NODE_ENV: "production", BILLING_NAGAD_DRIVER: "fake" })).toBe("fake");
    expect(() => gatewayDriver("bkash", { BILLING_BKASH_DRIVER: "x" })).toThrow();
    expect(selectGateway("sslcommerz", {}).provider).toBe("sslcommerz");
    expect(() => selectGateway("bkash", { BILLING_BKASH_DRIVER: "live" })).toThrow(/no live bkash/);
  });
});
