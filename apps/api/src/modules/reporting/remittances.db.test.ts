import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";
import type { RemittanceReport } from "@amar-poribar/shared";

interface Cat {
  id: string;
  key: string;
  kind: string;
}

async function setup(t: TestApp) {
  const owner = await t.login("01711111111");
  const familyId = (
    await t.app.inject({ method: "POST", url: "/v1/families", headers: t.as(owner), payload: { name: "রহিম পরিবার" } })
  ).json<{ id: string }>().id;
  const cats = (
    await t.app.inject({ method: "GET", url: `/v1/families/${familyId}/categories`, headers: t.as(owner) })
  ).json<Cat[]>();
  return {
    owner,
    familyId,
    expense: cats.filter((c) => c.kind === "expense"),
    remittance: cats.find((c) => c.key === "remittance")!,
  };
}

async function join(t: TestApp, owner: Tokens, familyId: string, who: Tokens, role: string) {
  const inv = await t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/invites`,
    headers: t.as(owner),
    payload: { role },
  });
  await t.app.inject({
    method: "POST",
    url: `/v1/invites/${inv.json<{ token: string }>().token}/accept`,
    headers: t.as(who),
  });
}

async function post(t: TestApp, tokens: Tokens, familyId: string, payload: Record<string, unknown>) {
  const res = await t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/transactions`,
    headers: t.as(tokens),
    payload,
  });
  expect(res.statusCode).toBe(201);
}

const get = (t: TestApp, tokens: Tokens, familyId: string, qs = "") =>
  t.app.inject({ method: "GET", url: `/v1/families/${familyId}/reports/remittances${qs}`, headers: t.as(tokens) });

describe("remittance report (db)", () => {
  it("viewer receives the report", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, remittance } = await setup(t);
      const viewer = await t.login("01733333333");
      await join(t, owner, familyId, viewer, "viewer");
      await post(t, owner, familyId, {
        type: "income",
        amountPaisa: 50_000,
        categoryId: remittance.id,
        occurredAt: "2026-06-05T06:00:00.000Z",
      });
      const res = await get(t, viewer, familyId, "?to=2026-06");
      expect(res.statusCode).toBe(200);
      const b = res.json<RemittanceReport>();
      expect(b.months).toHaveLength(6);
      expect(b.months[5]!.remittancePaisa).toBe(50_000);
      await t.close();
    });
  });

  it("running balance accumulates across months", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, remittance, expense } = await setup(t);
      const inc = (m: string, a: number) =>
        post(t, owner, familyId, {
          type: "income",
          amountPaisa: a,
          categoryId: remittance.id,
          occurredAt: `${m}-05T06:00:00.000Z`,
        });
      const exp = (m: string, a: number) =>
        post(t, owner, familyId, {
          type: "expense",
          amountPaisa: a,
          categoryId: expense[0]!.id,
          occurredAt: `${m}-06T06:00:00.000Z`,
        });
      await inc("2026-04", 100_000);
      await exp("2026-04", 30_000);
      await exp("2026-05", 50_000);
      await inc("2026-06", 20_000);
      const b = (await get(t, owner, familyId, "?to=2026-06")).json<RemittanceReport>();
      expect(b.months.map((m) => m.netPaisa)).toEqual([0, 0, 0, 70_000, -50_000, 20_000]);
      expect(b.months.map((m) => m.runningBalancePaisa)).toEqual([0, 0, 0, 70_000, 20_000, 40_000]);
      await t.close();
    });
  });

  it("latest month categories sum to that month's expense", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, expense } = await setup(t);
      for (const [i, a] of [3_000, 5_000, 1_000].entries())
        await post(t, owner, familyId, {
          type: "expense",
          amountPaisa: a,
          categoryId: expense[i]!.id,
          occurredAt: "2026-06-10T06:00:00.000Z",
        });
      await post(t, owner, familyId, {
        type: "expense",
        amountPaisa: 7_000,
        categoryId: expense[0]!.id,
        occurredAt: "2026-05-10T06:00:00.000Z",
      });
      const b = (await get(t, owner, familyId, "?to=2026-06")).json<RemittanceReport>();
      expect(b.latestMonthByCategory.reduce((a, c) => a + c.totalPaisa, 0)).toBe(b.months[5]!.expensePaisa);
      expect(b.months[5]!.expensePaisa).toBe(9_000);
      expect(b.latestMonthByCategory[0]!.totalPaisa).toBe(5_000);
      await t.close();
    });
  });

  it("private entries of others excluded", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, remittance } = await setup(t);
      const viewer = await t.login("01733333333");
      await join(t, owner, familyId, viewer, "viewer");
      await post(t, owner, familyId, {
        type: "expense",
        amountPaisa: 9_000,
        occurredAt: "2026-06-10T06:00:00.000Z",
        isPrivate: true,
      });
      await post(t, owner, familyId, {
        type: "income",
        amountPaisa: 8_000,
        categoryId: remittance.id,
        occurredAt: "2026-06-10T06:00:00.000Z",
        isPrivate: true,
      });
      await post(t, owner, familyId, { type: "expense", amountPaisa: 1_000, occurredAt: "2026-06-10T06:00:00.000Z" });
      const theirs = (await get(t, viewer, familyId, "?to=2026-06")).json<RemittanceReport>();
      expect(theirs.months[5]).toMatchObject({ expensePaisa: 1_000, remittancePaisa: 0, runningBalancePaisa: -1_000 });
      const mine = (await get(t, owner, familyId, "?to=2026-06")).json<RemittanceReport>();
      expect(mine.months[5]).toMatchObject({ expensePaisa: 10_000, remittancePaisa: 8_000 });
      await t.close();
    });
  });

  it("response keys contain no entry-level fields", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, expense } = await setup(t);
      await post(t, owner, familyId, {
        type: "expense",
        amountPaisa: 1_000,
        categoryId: expense[0]!.id,
        occurredAt: "2026-06-10T06:00:00.000Z",
        note: "secret",
        counterparty: "Shwapno",
        trxId: "TX9",
      });
      const body = (await get(t, owner, familyId, "?to=2026-06")).body;
      for (const k of ["note", "counterparty", "trxId", "transactions", "secret", "Shwapno", "TX9"])
        expect(body).not.toContain(k);
      // compile-time guard: the DTO type has none of these keys
      type Forbidden = "note" | "counterparty" | "trxId" | "transactions";
      const none: Extract<keyof RemittanceReport | keyof RemittanceReport["months"][number], Forbidden> extends never
        ? true
        : false = true;
      expect(none).toBe(true);
      await t.close();
    });
  });

  it("range over 24 months returns 400", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      expect((await get(t, owner, familyId, "?from=2024-01&to=2026-06")).statusCode).toBe(400);
      await t.close();
    });
  });
});
