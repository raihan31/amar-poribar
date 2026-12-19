import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";
import { computeEtag, stableStringify } from "./app/reference-bundle.js";

interface Bundle {
  etag: string;
  serverTime: string;
  categories: { id: string; nameEn: string; isHidden: boolean }[];
  accounts: { id: string }[];
  budgets: { month: string; items: { categoryId: string | null; limitPaisa: number; inherited: boolean }[] };
  members: { userId: string; displayName: string; role: string }[];
  entitlements: { memberLimit: number; aiQuotaMonth: number; features: Record<string, boolean> };
  policy: { version: string };
}

async function createFamily(t: TestApp, tokens: Tokens): Promise<string> {
  const res = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(tokens),
    payload: { name: "রহিম পরিবার" },
  });
  expect(res.statusCode).toBe(201);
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

const get = (t: TestApp, who: Tokens, familyId: string, headers: Record<string, string> = {}) =>
  t.app.inject({
    method: "GET",
    url: `/v1/families/${familyId}/sync/reference`,
    headers: { ...t.as(who), ...headers },
  });

async function setup(t: TestApp) {
  const owner = await t.login("01711111111");
  return { owner, familyId: await createFamily(t, owner) };
}

describe("reference-bundle", () => {
  it("stable etag helpers ignore key order", () => {
    expect(stableStringify({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe('{"a":[2,{"c":2,"d":1}],"b":1}');
    expect(computeEtag({ a: 1, b: 2 })).toBe(computeEtag({ b: 2, a: 1 }));
    expect(computeEtag({ a: 1 })).toMatch(/^W\/"[0-9a-f]{32}"$/);
  });

  it("bundle contains all sections", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      const res = await get(t, owner, familyId);
      expect(res.statusCode, res.body).toBe(200);
      const b = res.json<Bundle>();
      expect(res.headers.etag).toBe(b.etag);
      expect(b.categories.length).toBeGreaterThan(0);
      expect(b.accounts.length).toBeGreaterThan(0);
      expect(b.budgets.month).toBe("2026-01");
      expect(Array.isArray(b.budgets.items)).toBe(true);
      expect(b.members).toHaveLength(1);
      expect(b.members[0]?.role).toBe("owner");
      expect(typeof b.entitlements.memberLimit).toBe("number");
      expect(typeof b.entitlements.aiQuotaMonth).toBe("number");
      expect(typeof b.entitlements.features).toBe("object");
      expect(b.policy.version).toBeTruthy();
      expect(Number.isNaN(Date.parse(b.serverTime))).toBe(false);
    });
  });

  it("second request with If-None-Match returns 304", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      const first = await get(t, owner, familyId);
      const second = await get(t, owner, familyId, { "if-none-match": first.json<Bundle>().etag });
      expect(second.statusCode).toBe(304);
      expect(second.body).toBe("");
    });
  });

  it("etag does not change between two requests", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      const a = (await get(t, owner, familyId)).json<Bundle>();
      const b = (await get(t, owner, familyId)).json<Bundle>();
      expect(b.etag).toBe(a.etag);
    });
  });

  it("etag changes when a category is renamed", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      const before = (await get(t, owner, familyId)).json<Bundle>();
      const cat = before.categories[0]!;
      const patch = await t.app.inject({
        method: "PATCH",
        url: `/v1/families/${familyId}/categories/${cat.id}`,
        headers: t.as(owner),
        payload: { nameEn: "Renamed" },
      });
      expect(patch.statusCode, patch.body).toBe(200);
      const res = await get(t, owner, familyId, { "if-none-match": before.etag });
      expect(res.statusCode).toBe(200);
      const after = res.json<Bundle>();
      expect(after.etag).not.toBe(before.etag);
      expect(after.categories.find((c) => c.id === cat.id)?.nameEn).toBe("Renamed");
    });
  });

  it("viewer is 403", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      const viewer = await t.login("01722222222");
      await join(t, owner, familyId, viewer, "viewer");
      expect((await get(t, viewer, familyId)).statusCode).toBe(403);
    });
  });

  it("non-member is 404 and anonymous is 401", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { familyId } = await setup(t);
      const stranger = await t.login("01733333333");
      expect((await get(t, stranger, familyId)).statusCode).toBe(404);
      const anon = await t.app.inject({ method: "GET", url: `/v1/families/${familyId}/sync/reference` });
      expect(anon.statusCode).toBe(401);
    });
  });

  it("payload under 20 KB for the demo family", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      await sql`update families.families set member_limit = 10 where id = ${familyId}`;
      for (let i = 0; i < 4; i++) await join(t, owner, familyId, await t.login(`0175555550${i}`), "member");
      const res = await get(t, owner, familyId);
      expect(res.json<Bundle>().members).toHaveLength(5);
      expect(Buffer.byteLength(res.body)).toBeLessThan(20 * 1024);
    });
  });

  it("budgets are the current month's effective budgets", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      const cat = (await get(t, owner, familyId)).json<Bundle>().categories[0]!;
      // Set for the previous month; the current month inherits it.
      const put = await t.app.inject({
        method: "PUT",
        url: `/v1/families/${familyId}/budgets?month=2025-12`,
        headers: t.as(owner),
        payload: { budgets: [{ categoryId: cat.id, limitPaisa: 500_000 }] },
      });
      expect(put.statusCode, put.body).toBe(200);
      const b = (await get(t, owner, familyId)).json<Bundle>();
      expect(b.budgets.month).toBe("2026-01");
      const item = b.budgets.items.find((i) => i.categoryId === cat.id);
      expect(item?.limitPaisa).toBe(500_000);
      expect(item?.inherited).toBe(true);
    });
  });
});
