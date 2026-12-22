import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb } from "../../../../tests/support/db-test.js";
import { invoices, payments } from "../schema.js";

async function createFamily(t: TestApp, tokens: Tokens, name = "রহমান পরিবার"): Promise<string> {
  const res = await t.app.inject({ method: "POST", url: "/v1/families", headers: t.as(tokens), payload: { name } });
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

async function seedInvoice(t: TestApp, familyId: string): Promise<string> {
  const [p] = await t.db
    .insert(payments)
    .values({
      familyId,
      planId: "plus",
      interval: "month",
      provider: "bkash",
      providerRef: "TXN1234567890",
      amountPaisa: 29900,
      currency: "BDT",
      status: "paid",
      createdBy: randomUUID(),
    })
    .returning();
  const [inv] = await t.db
    .insert(invoices)
    .values({
      number: `APB-2026-${String(Math.floor(Math.random() * 900000) + 100000)}`,
      familyId,
      paymentId: p!.id,
      planId: "plus",
      periodStart: new Date("2026-12-01T00:00:00Z"),
      periodEnd: new Date("2027-01-01T00:00:00Z"),
      amountPaisa: 29900,
    })
    .returning();
  return inv!.id;
}

const url = (fam: string, inv: string) => `/v1/families/${fam}/invoices/${inv}.pdf`;

describe("invoice routes (db)", () => {
  it("owner can download", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const fam = await createFamily(t, owner);
      const inv = await seedInvoice(t, fam);
      const res = await t.app.inject({ method: "GET", url: url(fam, inv), headers: t.as(owner) });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain("application/pdf");
      expect(String(res.headers["content-disposition"])).toMatch(/filename="APB-2026-\d{6}\.pdf"/);
      expect(res.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
      await t.close();
    });
  });

  it("member cannot", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const member = await t.login("01722222222");
      const fam = await createFamily(t, owner);
      await join(t, owner, fam, member, "member");
      const inv = await seedInvoice(t, fam);
      const res = await t.app.inject({ method: "GET", url: url(fam, inv), headers: t.as(member) });
      expect(res.statusCode).toBe(403);
      await t.close();
    });
  });

  it("other family 404", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const other = await t.login("01733333333");
      const fam = await createFamily(t, owner);
      const otherFam = await createFamily(t, other, "অন্য");
      const inv = await seedInvoice(t, fam);
      const outsider = await t.app.inject({ method: "GET", url: url(fam, inv), headers: t.as(other) });
      expect(outsider.statusCode).toBe(404);
      const crossed = await t.app.inject({ method: "GET", url: url(otherFam, inv), headers: t.as(other) });
      expect(crossed.statusCode).toBe(404);
      await t.close();
    });
  });
});
