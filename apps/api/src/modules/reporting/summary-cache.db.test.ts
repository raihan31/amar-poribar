import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";

async function setup(t: TestApp) {
  const owner = await t.login("01711111111");
  const member = await t.login("01722222222");
  const fam = await t.app.inject({ method: "POST", url: "/v1/families", headers: t.as(owner), payload: { name: "ক" } });
  const familyId = fam.json<{ id: string }>().id;
  const invite = await t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/invites`,
    headers: t.as(owner),
    payload: { role: "member" },
  });
  await t.app.inject({
    method: "POST",
    url: `/v1/invites/${invite.json<{ token: string }>().token}/accept`,
    headers: t.as(member),
  });
  return { owner, member, familyId };
}

async function summary(t: TestApp, who: Tokens, familyId: string, month: string) {
  const res = await t.app.inject({
    method: "GET",
    url: `/v1/families/${familyId}/reports/summary?month=${month}`,
    headers: t.as(who),
  });
  expect(res.statusCode).toBe(200);
  return { cache: res.headers["x-cache"], body: res.json<{ expensePaisa: number }>() };
}

async function post(t: TestApp, who: Tokens, familyId: string, occurredAt: string, amountPaisa = 10_000) {
  const res = await t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/transactions`,
    headers: t.as(who),
    payload: { type: "expense", amountPaisa, occurredAt },
  });
  expect(res.statusCode).toBe(201);
  await t.drain();
  return res.json<{ id: string }>().id;
}

describe("summary-cache (db)", () => {
  it("second request in 60 seconds is a hit", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      expect((await summary(t, owner, familyId, "2026-01")).cache).toBe("miss");
      expect((await summary(t, owner, familyId, "2026-01")).cache).toBe("hit");
    });
  });

  it("transaction created busts that month for every viewer", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, member, familyId } = await setup(t);
      await summary(t, owner, familyId, "2026-01");
      await summary(t, member, familyId, "2026-01");
      await post(t, owner, familyId, "2026-01-10T06:00:00.000Z");
      const a = await summary(t, owner, familyId, "2026-01");
      const b = await summary(t, member, familyId, "2026-01");
      expect([a.cache, b.cache]).toEqual(["miss", "miss"]);
      expect(a.body.expensePaisa).toBe(10_000);
      expect(b.body.expensePaisa).toBe(10_000);
    });
  });

  it("update with a month change busts both months", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      const id = await post(t, owner, familyId, "2026-01-10T06:00:00.000Z");
      await summary(t, owner, familyId, "2026-01");
      await summary(t, owner, familyId, "2026-02");
      const res = await t.app.inject({
        method: "PATCH",
        url: `/v1/families/${familyId}/transactions/${id}`,
        headers: t.as(owner),
        payload: { occurredAt: "2026-02-10T06:00:00.000Z" },
      });
      expect(res.statusCode).toBe(200);
      await t.drain();
      const jan = await summary(t, owner, familyId, "2026-01");
      const feb = await summary(t, owner, familyId, "2026-02");
      expect([jan.cache, feb.cache]).toEqual(["miss", "miss"]);
      expect(jan.body.expensePaisa).toBe(0);
      expect(feb.body.expensePaisa).toBe(10_000);
    });
  });
});
