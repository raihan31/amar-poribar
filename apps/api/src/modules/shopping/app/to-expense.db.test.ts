import { pruneArchives } from "./archive.js";
import type { ShoppingItem, ShoppingList, ShoppingToExpenseResponse } from "@amar-poribar/shared";
import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb, type TestDb } from "../../../../tests/support/db-test.js";

type Fixture = TestDb & {
  app: TestApp;
  owner: Tokens;
  member: Tokens;
  viewer: Tokens;
  ownerId: string;
  memberId: string;
  familyId: string;
  url: string;
};

async function userId(app: TestApp, t: Tokens) {
  const res = await app.app.inject({ method: "GET", url: "/v1/me", headers: app.as(t) });
  return res.json<{ user: { id: string } }>().user.id;
}

async function join(app: TestApp, owner: Tokens, familyId: string, who: Tokens, role: "member" | "viewer") {
  const invite = await app.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/invites`,
    headers: app.as(owner),
    payload: { role },
  });
  const token = invite.json<{ token: string }>().token;
  const res = await app.app.inject({ method: "POST", url: `/v1/invites/${token}/accept`, headers: app.as(who) });
  expect(res.statusCode, res.body).toBe(200);
}

async function withFamily(test: (f: Fixture) => Promise<void>) {
  await withTestDb(async (fixture) => {
    const app = await buildTestApp(fixture);
    try {
      const owner = await app.login("01711111111");
      const member = await app.login("01722222222");
      const viewer = await app.login("01733333333");
      const created = await app.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: app.as(owner),
        payload: { name: "রহিম পরিবার" },
      });
      const familyId = created.json<{ id: string }>().id;
      await join(app, owner, familyId, member, "member");
      await join(app, owner, familyId, viewer, "viewer");
      await test({
        ...fixture,
        app,
        owner,
        member,
        viewer,
        ownerId: await userId(app, owner),
        memberId: await userId(app, member),
        familyId,
        url: `/v1/families/${familyId}/shopping-lists`,
      });
    } finally {
      await app.close();
    }
  });
}

const call = (f: Fixture, actor: Tokens, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
  f.app.app.inject({ method, url, headers: f.app.as(actor), ...(payload ? { payload } : {}) });

async function defaultList(f: Fixture, actor = f.owner) {
  const res = await call(f, actor, "GET", f.url);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<{ items: ShoppingList[] }>().items;
}

async function addItem(f: Fixture, listId: string, name: string, estPricePaisa?: number, checked = false) {
  const res = await call(f, f.owner, "POST", `${f.url}/${listId}/items`, {
    name,
    ...(estPricePaisa === undefined ? {} : { estPricePaisa }),
  });
  const item = res.json<ShoppingItem>();
  if (checked) await call(f, f.owner, "PATCH", `${f.url}/${listId}/items/${item.id}`, { checked: true });
  return item;
}

const toExpense = (f: Fixture, listId: string, actor = f.owner) =>
  call(f, actor, "POST", `${f.url}/${listId}/to-expense`);

describe("shopping to-expense and archive (db)", () => {
  it("sums checked prices only", async () => {
    await withFamily(async (f) => {
      const [list] = await defaultList(f);
      const a = await addItem(f, list!.id, "চাল", 24000, true);
      await addItem(f, list!.id, "ডাল", 9000, false);
      const c = await addItem(f, list!.id, "ইলিশ", 60000, true);
      const res = await toExpense(f, list!.id, f.member);
      expect(res.statusCode, res.body).toBe(200);
      const body = res.json<ShoppingToExpenseResponse>();
      expect(body.draft.amountPaisa).toBe(84000);
      expect(body.draft).toMatchObject({ type: "expense", source: "manual", categoryKey: "bazaar" });
      expect(body.draft.categoryId).toEqual(expect.any(String));
      expect(new Set(body.itemIds)).toEqual(new Set([a.id, c.id]));
      expect((await toExpense(f, list!.id, f.viewer)).statusCode).toBe(403);
    });
  });

  it("note lists first five", async () => {
    await withFamily(async (f) => {
      const [list] = await defaultList(f);
      for (const n of ["চাল", "ডাল", "ইলিশ", "তেল", "নুন", "চিনি", "আলু"]) await addItem(f, list!.id, n, 100, true);
      const { draft } = (await toExpense(f, list!.id)).json<ShoppingToExpenseResponse>();
      expect(draft.note).toBe("বাজার: চাল, ডাল, ইলিশ, তেল, নুন");
    });
  });

  it("note capped at 120 characters", async () => {
    await withFamily(async (f) => {
      const [list] = await defaultList(f);
      for (let i = 0; i < 5; i++) await addItem(f, list!.id, "ক".repeat(80), 100, true);
      const { draft } = (await toExpense(f, list!.id)).json<ShoppingToExpenseResponse>();
      expect(Array.from(draft.note).length).toBeLessThanOrEqual(120);
    });
  });

  it("no ledger write (ledger table count unchanged)", async () => {
    await withFamily(async (f) => {
      const [list] = await defaultList(f);
      await addItem(f, list!.id, "চাল", 24000, true);
      const count = async () => (await f.sql`select count(*)::int as n from ledger.transactions`)[0]!.n as number;
      const before = await count();
      expect((await toExpense(f, list!.id)).statusCode).toBe(200);
      expect(await count()).toBe(before);
    });
  });

  it("zero when no prices", async () => {
    await withFamily(async (f) => {
      const [list] = await defaultList(f);
      await addItem(f, list!.id, "চাল", undefined, true);
      const { draft, itemIds } = (await toExpense(f, list!.id)).json<ShoppingToExpenseResponse>();
      expect(draft.amountPaisa).toBe(0);
      expect(itemIds).toHaveLength(1);
    });
  });

  it("archive creates new default", async () => {
    await withFamily(async (f) => {
      const [list] = await defaultList(f);
      const none = await call(f, f.owner, "POST", `${f.url}/${list!.id}/archive`);
      expect(none.statusCode).toBe(409);
      await addItem(f, list!.id, "চাল", 100, true);
      const res = await call(f, f.member, "POST", `${f.url}/${list!.id}/archive`);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json<ShoppingList>().archivedAt).not.toBeNull();
      const active = await defaultList(f);
      expect(active).toHaveLength(1);
      expect(active[0]!.id).not.toBe(list!.id);
      expect(active[0]!.name).toBe("বাজার");
      const archived = await call(f, f.viewer, "GET", `${f.url}?archived=true`);
      expect(archived.json<{ items: ShoppingList[] }>().items.map((l) => l.id)).toEqual([list!.id]);
      expect((await call(f, f.owner, "POST", `${f.url}/${list!.id}/archive`)).statusCode).toBe(409);
    });
  });

  it("prune keeps 10", async () => {
    await withFamily(async (f) => {
      const [list] = await defaultList(f);
      await addItem(f, list!.id, "চাল", 100, true);
      for (let i = 0; i < 12; i++) {
        const [row] = await f.sql`
          insert into shopping.lists (family_id, name, archived_at, created_by)
          values (${f.familyId}, ${`old ${i}`}, now() - make_interval(days => ${12 - i}), ${f.ownerId}) returning id`;
        await f.sql`insert into shopping.items (list_id, name, added_by, position) values (${row!.id}, 'x', ${f.ownerId}, 0)`;
      }
      const deps = { db: f.db };
      expect(await pruneArchives(deps)).toBe(2);
      const rows = await f.sql`select name from shopping.lists where archived_at is not null order by archived_at`;
      expect(rows).toHaveLength(10);
      expect(rows.map((r) => r.name as string)).not.toContain("old 0");
      const [orphans] =
        await f.sql`select count(*)::int as n from shopping.items where list_id not in (select id from shopping.lists)`;
      expect(orphans!.n).toBe(0);
      expect(await pruneArchives(deps)).toBe(0);
      expect((await defaultList(f)).map((l) => l.id)).toContain(list!.id);
    });
  });
});
