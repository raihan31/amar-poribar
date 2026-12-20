import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb } from "../../../../tests/support/db-test.js";
import { FakeGateway } from "../infra/fake-gateway.js";
import type { GatewayProvider } from "../infra/payment-gateway.js";
import { invoices, payments, subscriptions, webhookEvents } from "../schema.js";

function setup() {
  const gws = new Map<GatewayProvider, FakeGateway>();
  const gatewayFor = (p: GatewayProvider) => {
    let g = gws.get(p);
    if (!g) gws.set(p, (g = new FakeGateway({ provider: p })));
    return g;
  };
  return { gatewayFor, gw: (p: GatewayProvider = "bkash") => gatewayFor(p) };
}

async function checkout(t: TestApp, owner: Tokens, provider: GatewayProvider = "bkash") {
  const fam = (
    await t.app.inject({ method: "POST", url: "/v1/families", headers: t.as(owner), payload: { name: "ফ" } })
  ).json<{ id: string }>().id;
  const res = await t.app.inject({
    method: "POST",
    url: `/v1/families/${fam}/subscription/checkout`,
    headers: t.as(owner),
    payload: { planId: "plus", interval: "month", provider },
  });
  expect(res.statusCode).toBe(200);
  const paymentId = res.json<{ paymentId: string }>().paymentId;
  return { fam, paymentId };
}

const providerRefOf = async (t: TestApp, id: string) =>
  (await t.db.select().from(payments).where(eq(payments.id, id)))[0]!.providerRef!;

const post = (t: TestApp, provider: GatewayProvider, w: { headers: Record<string, string>; rawBody: Buffer }) =>
  t.app.inject({
    method: "POST",
    url: `/v1/webhooks/${provider}`,
    headers: { ...w.headers, "content-type": "application/json" },
    payload: w.rawBody,
  });

describe("webhooks (db)", () => {
  it("paid webhook activates plus", async () => {
    await withTestDb(async ({ db, sql }) => {
      const s = setup();
      const t = await buildTestApp({ db, sql, gatewayFor: s.gatewayFor });
      const owner = await t.login("01711111111");
      const { fam, paymentId } = await checkout(t, owner);
      const w = s.gw().simulate(await providerRefOf(t, paymentId), "paid");
      const res = await post(t, "bkash", w);
      expect(res.statusCode).toBe(200);
      const sub = (await db.select().from(subscriptions).where(eq(subscriptions.familyId, fam)))[0]!;
      expect(sub).toMatchObject({ planId: "plus", state: "active", interval: "month" });
      expect(sub.currentPeriodEnd!.getTime()).toBeGreaterThan(sub.currentPeriodStart!.getTime());
      expect((await db.select().from(invoices)).length).toBe(1);
      expect((await db.select().from(payments).where(eq(payments.id, paymentId)))[0]!.status).toBe("paid");
      const view = await t.app.inject({
        method: "GET",
        url: `/v1/families/${fam}/subscription`,
        headers: t.as(owner),
      });
      expect(view.json<{ planId: string }>().planId).toBe("plus");
      await t.close();
    });
  });

  it("replayed webhook changes nothing (same subscription row, one invoice)", async () => {
    await withTestDb(async ({ db, sql }) => {
      const s = setup();
      const t = await buildTestApp({ db, sql, gatewayFor: s.gatewayFor });
      const owner = await t.login("01711111111");
      const { fam, paymentId } = await checkout(t, owner);
      const w = s.gw().simulate(await providerRefOf(t, paymentId), "paid");
      await post(t, "bkash", w);
      const before = (await db.select().from(subscriptions).where(eq(subscriptions.familyId, fam)))[0]!;
      const again = await post(t, "bkash", w);
      expect(again.statusCode).toBe(200);
      expect(again.json()).toEqual({ duplicate: true });
      const after = (await db.select().from(subscriptions).where(eq(subscriptions.familyId, fam)))[0]!;
      expect(after).toEqual(before);
      expect((await db.select().from(invoices)).length).toBe(1);
      expect((await db.select().from(webhookEvents)).length).toBe(1);
      await t.close();
    });
  });

  it("bad signature 401 and no state change", async () => {
    await withTestDb(async ({ db, sql }) => {
      const s = setup();
      const t = await buildTestApp({ db, sql, gatewayFor: s.gatewayFor });
      const owner = await t.login("01711111111");
      const { fam, paymentId } = await checkout(t, owner);
      const w = s.gw().simulate(await providerRefOf(t, paymentId), "paid");
      const res = await post(t, "bkash", { ...w, headers: { "x-fake-signature": "00".repeat(32) } });
      expect(res.statusCode).toBe(401);
      expect(res.json<{ error: { code: string } }>().error.code).toBe("invalid_signature");
      expect(await db.select().from(subscriptions).where(eq(subscriptions.familyId, fam))).toHaveLength(0);
      expect(await db.select().from(webhookEvents)).toHaveLength(0);
      const bad = await post(t, "bkash", { headers: w.headers, rawBody: Buffer.from("{}") });
      expect(bad.statusCode).toBe(401);
      await t.close();
    });
  });

  it("amount mismatch fails payment", async () => {
    await withTestDb(async ({ db, sql }) => {
      const s = setup();
      const t = await buildTestApp({ db, sql, gatewayFor: s.gatewayFor });
      const owner = await t.login("01711111111");
      const { fam, paymentId } = await checkout(t, owner);
      const ref = await providerRefOf(t, paymentId);
      const rawBody = Buffer.from(
        JSON.stringify({
          eventId: "e1",
          providerRef: ref,
          status: "paid",
          amountPaisa: 100,
          occurredAt: new Date().toISOString(),
        }),
      );
      const { signFakeBody, FAKE_SIGNATURE_HEADER } = await import("../infra/fake-gateway.js");
      const res = await post(t, "bkash", {
        rawBody,
        headers: { [FAKE_SIGNATURE_HEADER]: signFakeBody("fake-gateway-secret", rawBody) },
      });
      expect(res.statusCode).toBe(200);
      expect((await db.select().from(payments).where(eq(payments.id, paymentId)))[0]!.status).toBe("failed");
      expect(await db.select().from(subscriptions).where(eq(subscriptions.familyId, fam))).toHaveLength(0);
      await t.close();
    });
  });

  it("unknown providerRef ignored 200", async () => {
    await withTestDb(async ({ db, sql }) => {
      const s = setup();
      const t = await buildTestApp({ db, sql, gatewayFor: s.gatewayFor });
      const gw = s.gw();
      const { providerRef } = await gw.createCheckout({
        paymentId: "x",
        amountPaisa: 5000,
        currency: "BDT",
        description: "d",
        returnUrl: "http://x",
        cancelUrl: "http://x",
      });
      const res = await post(t, "bkash", gw.simulate(providerRef, "paid"));
      expect(res.statusCode).toBe(200);
      expect(await db.select().from(subscriptions)).toHaveLength(0);
      await t.close();
    });
  });

  it("reconcile job finds paid payment", async () => {
    await withTestDb(async ({ db, sql }) => {
      const s = setup();
      let now = new Date("2026-03-01T06:00:00Z");
      const t = await buildTestApp({ db, sql, gatewayFor: s.gatewayFor, clock: () => now });
      const owner = await t.login("01711111111");
      const { fam, paymentId } = await checkout(t, owner);
      s.gw().simulate(await providerRefOf(t, paymentId), "paid"); // webhook is "lost": never posted
      await t.jobs.send("billing.reconcile-payments", {});
      expect(await db.select().from(subscriptions)).toHaveLength(0); // 0 minutes old: not checked yet
      now = new Date(now.getTime() + 6 * 60_000);
      await t.jobs.send("billing.reconcile-payments", {});
      await t.jobs.send("billing.reconcile-payments", {}); // running twice is harmless
      const sub = (await db.select().from(subscriptions).where(eq(subscriptions.familyId, fam)))[0]!;
      expect(sub.state).toBe("active");
      expect(await db.select().from(invoices)).toHaveLength(1);
      await t.close();
    });
  });

  it("out-of-order failed after paid ignored", async () => {
    await withTestDb(async ({ db, sql }) => {
      const s = setup();
      const t = await buildTestApp({ db, sql, gatewayFor: s.gatewayFor });
      const owner = await t.login("01711111111");
      const { fam, paymentId } = await checkout(t, owner);
      const ref = await providerRefOf(t, paymentId);
      await post(t, "bkash", s.gw().simulate(ref, "paid"));
      const res = await post(t, "bkash", s.gw().simulate(ref, "failed"));
      expect(res.statusCode).toBe(200);
      expect((await db.select().from(payments).where(eq(payments.id, paymentId)))[0]!.status).toBe("paid");
      expect((await db.select().from(subscriptions).where(eq(subscriptions.familyId, fam)))[0]!.state).toBe("active");
      await t.close();
    });
  });
});
