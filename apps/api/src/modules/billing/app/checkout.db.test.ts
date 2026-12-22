import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb } from "../../../../tests/support/db-test.js";

async function createFamily(t: TestApp, tokens: Tokens): Promise<string> {
  const res = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(tokens),
    payload: { name: "ফ" },
  });
  return res.json<{ id: string }>().id;
}

async function join(t: TestApp, owner: Tokens, familyId: string, who: Tokens, role: string) {
  const invite = await t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/invites`,
    headers: t.as(owner),
    payload: { role },
  });
  const res = await t.app.inject({
    method: "POST",
    url: `/v1/invites/${invite.json<{ token: string }>().token}/accept`,
    headers: t.as(who),
  });
  expect(res.statusCode).toBe(200);
}

const body = { planId: "plus", interval: "month", provider: "bkash" };

describe("checkout (db)", () => {
  it("owner can start checkout", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const fam = await createFamily(t, owner);
      const res = await t.app.inject({
        method: "POST",
        url: `/v1/families/${fam}/subscription/checkout`,
        headers: t.as(owner),
        payload: body,
      });
      expect(res.statusCode).toBe(200);
      const j = res.json<{ paymentId: string; checkoutUrl: string; expiresAt: string }>();
      expect(j.checkoutUrl).toMatch(/^http/);
      expect(Date.parse(j.expiresAt)).not.toBeNaN();
      await t.close();
    });
  });

  it("admin cannot", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const admin = await t.login("01722222222");
      const fam = await createFamily(t, owner);
      await join(t, owner, fam, admin, "admin");
      const res = await t.app.inject({
        method: "POST",
        url: `/v1/families/${fam}/subscription/checkout`,
        headers: t.as(admin),
        payload: body,
      });
      expect(res.statusCode).toBe(403);
      expect(res.json<{ error: { code: string } }>().error.code).toBe("forbidden");
      await t.close();
    });
  });

  it("probashi yearly rejected", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const fam = await createFamily(t, owner);
      const res = await t.app.inject({
        method: "POST",
        url: `/v1/families/${fam}/subscription/checkout`,
        headers: t.as(owner),
        payload: { ...body, planId: "probashi", interval: "year" },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json<{ error: { code: string } }>().error.code).toBe("invalid_request");
      await t.close();
    });
  });

  it("payment row pending with providerRef", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const fam = await createFamily(t, owner);
      const res = await t.app.inject({
        method: "POST",
        url: `/v1/families/${fam}/subscription/checkout`,
        headers: t.as(owner),
        payload: { ...body, interval: "year" },
      });
      const { paymentId } = res.json<{ paymentId: string }>();
      const rows = await sql`select * from billing.payments where id = ${paymentId}`;
      expect(rows[0]).toMatchObject({ status: "pending", plan_id: "plus", interval: "year", provider: "bkash" });
      expect(rows[0]?.provider_ref).toMatch(/^fake-bkash-/);
      expect(Number(rows[0]?.amount_paisa)).toBe(99900);
      expect(rows[0]?.checkout_url).toContain(String(rows[0]?.provider_ref));
      await t.close();
    });
  });

  it("already subscribed 409", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const fam = await createFamily(t, owner);
      await sql`insert into billing.subscriptions (family_id, plan_id, interval, state, current_period_start, current_period_end)
        values (${fam}, 'plus', 'month', 'active', now(), now() + interval '30 days')`;
      const url = `/v1/families/${fam}/subscription/checkout`;
      const same = await t.app.inject({ method: "POST", url, headers: t.as(owner), payload: body });
      expect(same.statusCode).toBe(409);
      expect(same.json<{ error: { code: string } }>().error.code).toBe("already_subscribed");
      const other = await t.app.inject({
        method: "POST",
        url,
        headers: t.as(owner),
        payload: { ...body, interval: "year" },
      });
      expect(other.statusCode).toBe(200);
      await t.close();
    });
  });

  it("status endpoint only for owner", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const admin = await t.login("01722222222");
      const stranger = await t.login("01733333333");
      const fam = await createFamily(t, owner);
      await join(t, owner, fam, admin, "admin");
      const res = await t.app.inject({
        method: "POST",
        url: `/v1/families/${fam}/subscription/checkout`,
        headers: t.as(owner),
        payload: body,
      });
      const { paymentId } = res.json<{ paymentId: string }>();
      const url = `/v1/payments/${paymentId}`;
      const ok = await t.app.inject({ method: "GET", url, headers: t.as(owner) });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toMatchObject({ paymentId, status: "pending", planId: "plus" });
      expect((await t.app.inject({ method: "GET", url, headers: t.as(admin) })).statusCode).toBe(403);
      expect((await t.app.inject({ method: "GET", url, headers: t.as(stranger) })).statusCode).toBeGreaterThanOrEqual(
        403,
      );
      expect(
        (await t.app.inject({ method: "GET", url: `/v1/payments/${randomUUID()}`, headers: t.as(owner) })).statusCode,
      ).toBe(404);
      await t.close();
    });
  });

  it("subscription, cancel and invoices", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const member = await t.login("01722222222");
      const fam = await createFamily(t, owner);
      await join(t, owner, fam, member, "member");
      const get = () => t.app.inject({ method: "GET", url: `/v1/families/${fam}/subscription`, headers: t.as(owner) });
      const fam2 = await createFamily(t, owner);
      const free = await t.app.inject({
        method: "GET",
        url: `/v1/families/${fam2}/subscription`,
        headers: t.as(owner),
      });
      expect(free.json()).toMatchObject({ planId: "free", state: "none", interval: null });
      await sql`insert into billing.subscriptions (family_id, plan_id, interval, state, current_period_start, current_period_end)
        values (${fam}, 'plus', 'month', 'active', now(), now() + interval '30 days')`;
      expect((await get()).json()).toMatchObject({ planId: "plus", state: "active", interval: "month" });
      const cancel = (as: Tokens) =>
        t.app.inject({ method: "POST", url: `/v1/families/${fam}/subscription/cancel`, headers: t.as(as) });
      expect((await cancel(member)).statusCode).toBe(403);
      const c = await cancel(owner);
      expect(c.statusCode).toBe(200);
      expect(c.json()).toMatchObject({ planId: "plus", state: "canceled_at_period_end" });
      expect((await cancel(owner)).statusCode).toBe(200);
      const pay = randomUUID();
      await sql`insert into billing.invoices (number, family_id, payment_id, plan_id, period_start, period_end, amount_paisa)
        values ('APB-2026-000001', ${fam}, ${pay}, 'plus', now(), now() + interval '30 days', 9900)`;
      const inv = await t.app.inject({ method: "GET", url: `/v1/families/${fam}/invoices`, headers: t.as(owner) });
      expect(inv.json<{ number: string; amountPaisa: number }[]>()).toMatchObject([
        { number: "APB-2026-000001", amountPaisa: 9900 },
      ]);
      const denied = await t.app.inject({ method: "GET", url: `/v1/families/${fam}/invoices`, headers: t.as(member) });
      expect(denied.statusCode).toBe(403);
      await t.close();
    });
  });
});
