import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";

interface Cat {
  id: string;
  key: string;
  kind: string;
}
interface Trend {
  from: string;
  to: string;
  months: { month: string; incomePaisa: number; expensePaisa: number }[];
  categories: { categoryId: string; series: { month: string; expensePaisa: number }[] }[];
}

async function setup(t: TestApp) {
  const owner = await t.login("01711111111");
  const fam = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(owner),
    payload: { name: "রহিম পরিবার" },
  });
  const familyId = fam.json<{ id: string }>().id;
  const cats = (
    await t.app.inject({ method: "GET", url: `/v1/families/${familyId}/categories`, headers: t.as(owner) })
  ).json<Cat[]>();
  return { owner, familyId, expense: cats.filter((c) => c.kind === "expense") };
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

async function get(t: TestApp, tokens: Tokens, familyId: string, qs: string) {
  return t.app.inject({ method: "GET", url: `/v1/families/${familyId}/reports/trend${qs}`, headers: t.as(tokens) });
}

describe("trend endpoint (db)", () => {
  it("six month default returns six entries oldest first", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      const res = await get(t, owner, familyId, "?to=2026-06");
      expect(res.statusCode).toBe(200);
      const b = res.json<Trend>();
      expect(b.months.map((m) => m.month)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"]);
      expect(b.from).toBe("2026-01");
      const dflt = await get(t, owner, familyId, "");
      expect(dflt.json<Trend>().months).toHaveLength(6);
      await t.close();
    });
  });

  it("twelve month returns twelve", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      const b = (await get(t, owner, familyId, "?months=12&to=2026-03")).json<Trend>();
      expect(b.months).toHaveLength(12);
      expect(b.from).toBe("2025-04");
      await t.close();
    });
  });

  it("empty months are zero", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, expense } = await setup(t);
      await post(t, owner, familyId, {
        type: "expense",
        amountPaisa: 1_000,
        categoryId: expense[0]!.id,
        occurredAt: "2026-03-10T06:00:00.000Z",
      });
      const b = (await get(t, owner, familyId, "?to=2026-06")).json<Trend>();
      expect(b.months.map((m) => m.expensePaisa)).toEqual([0, 0, 1_000, 0, 0, 0]);
      expect(b.categories[0]!.series.map((s) => s.expensePaisa)).toEqual([0, 0, 1_000, 0, 0, 0]);
      await t.close();
    });
  });

  it("top five categories sorted by total", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, expense } = await setup(t);
      for (let i = 0; i < 6; i++)
        await post(t, owner, familyId, {
          type: "expense",
          amountPaisa: (i + 1) * 1_000,
          categoryId: expense[i]!.id,
          occurredAt: "2026-06-10T06:00:00.000Z",
        });
      const b = (await get(t, owner, familyId, "?to=2026-06")).json<Trend>();
      expect(b.categories.map((c) => c.categoryId)).toEqual([5, 4, 3, 2, 1].map((i) => expense[i]!.id));
      await t.close();
    });
  });

  it("categoryId limits the response", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, expense } = await setup(t);
      await post(t, owner, familyId, {
        type: "expense",
        amountPaisa: 1_000,
        categoryId: expense[0]!.id,
        occurredAt: "2026-06-10T06:00:00.000Z",
      });
      const b = (await get(t, owner, familyId, `?to=2026-06&categoryId=${expense[1]!.id}`)).json<Trend>();
      expect(b.categories).toHaveLength(1);
      expect(b.categories[0]!.categoryId).toBe(expense[1]!.id);
      const bad = await get(t, owner, familyId, "?categoryId=00000000-0000-4000-8000-000000000000");
      expect(bad.statusCode).toBe(400);
      expect(bad.json<{ error: { code: string } }>().error.code).toBe("invalid_category");
      await t.close();
    });
  });

  it("private entries of others excluded", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      const member = await t.login("01722222222");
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
      await post(t, owner, familyId, {
        type: "expense",
        amountPaisa: 9_000,
        occurredAt: "2026-06-10T06:00:00.000Z",
        isPrivate: true,
      });
      await post(t, owner, familyId, { type: "expense", amountPaisa: 1_000, occurredAt: "2026-06-10T06:00:00.000Z" });
      const theirs = (await get(t, member, familyId, "?to=2026-06")).json<Trend>();
      expect(theirs.months[5]!.expensePaisa).toBe(1_000);
      const mine = (await get(t, owner, familyId, "?to=2026-06")).json<Trend>();
      expect(mine.months[5]!.expensePaisa).toBe(10_000);
      await t.close();
    });
  });

  it("months=7 returns 400", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      expect((await get(t, owner, familyId, "?months=7")).statusCode).toBe(400);
      await t.close();
    });
  });

  it("to beyond the current month is allowed but returns zeros", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      const res = await get(t, owner, familyId, "?to=2099-12");
      expect(res.statusCode).toBe(200);
      expect(res.json<Trend>().months.every((m) => m.expensePaisa === 0 && m.incomePaisa === 0)).toBe(true);
      await t.close();
    });
  });
});
