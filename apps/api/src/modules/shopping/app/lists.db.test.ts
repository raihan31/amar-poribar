import { randomUUID } from "node:crypto";
import type { ShoppingItem, ShoppingList, ShoppingListWithItems } from "@amar-poribar/shared";
import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { createPrivacyHooks } from "../../../platform/privacy-hooks.js";
import { registerShoppingPrivacyHooks } from "./privacy-hooks.js";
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

describe("shopping lists (db)", () => {
  it("default list created once", async () => {
    await withFamily(async (f) => {
      const [a, b, c] = await Promise.all([defaultList(f), defaultList(f, f.member), defaultList(f, f.viewer)]);
      for (const lists of [a, b, c]) {
        expect(lists).toHaveLength(1);
        expect(lists[0]!.name).toBe("বাজার");
      }
      expect(b[0]!.id).toBe(a[0]!.id);
      const [n] = await f.sql`select count(*)::int as n from shopping.lists where family_id = ${f.familyId}`;
      expect(n!.n).toBe(1);
    });
  });

  it("list limit 5", async () => {
    await withFamily(async (f) => {
      await defaultList(f);
      for (let i = 2; i <= 5; i++) {
        const ok = await call(f, f.member, "POST", f.url, { name: `তালিকা ${i}` });
        expect(ok.statusCode, ok.body).toBe(201);
      }
      const over = await call(f, f.owner, "POST", f.url, { name: "ষষ্ঠ" });
      expect(over.statusCode).toBe(409);
      expect(over.json().error?.code ?? over.json().code).toBe("list_limit");
      const long = await call(f, f.owner, "POST", f.url, { name: "x".repeat(41) });
      expect(long.statusCode).toBe(400);
    });
  });

  it("item create idempotent by id", async () => {
    await withFamily(async (f) => {
      const [list] = await defaultList(f);
      const url = `${f.url}/${list!.id}/items`;
      const id = randomUUID();
      const first = await call(f, f.owner, "POST", url, { id, name: "চাল", qtyText: "২ কেজি", estPricePaisa: 24000 });
      expect(first.statusCode, first.body).toBe(201);
      const again = await call(f, f.owner, "POST", url, { id, name: "চাল", qtyText: "২ কেজি", estPricePaisa: 24000 });
      expect(again.statusCode).toBe(200);
      expect(again.json()).toEqual(first.json());
      expect(first.json()).toMatchObject({ id, name: "চাল", qtyText: "২ কেজি", estPricePaisa: 24000, position: 0 });
      expect(first.json().addedBy).toBe(f.ownerId);
      const second = await call(f, f.owner, "POST", url, { name: "ডাল" });
      expect(second.json()).toMatchObject({ position: 1, qtyText: null, estPricePaisa: null });
      const full = (await call(f, f.owner, "GET", `${f.url}/${list!.id}`)).json<ShoppingListWithItems>();
      expect(full.items.map((i) => i.name)).toEqual(["চাল", "ডাল"]);
      const bad = await call(f, f.owner, "POST", url, { name: "" });
      expect(bad.statusCode).toBe(400);
    });
  });

  it("check sets checker", async () => {
    await withFamily(async (f) => {
      const [list] = await defaultList(f);
      const base = `${f.url}/${list!.id}`;
      const mk = async (name: string) =>
        (await call(f, f.owner, "POST", `${base}/items`, { name })).json<ShoppingItem>();
      const rice = await mk("চাল");
      const dal = await mk("ডাল");
      const oil = await mk("তেল");
      const checked = await call(f, f.member, "PATCH", `${base}/items/${rice.id}`, { checked: true });
      expect(checked.statusCode, checked.body).toBe(200);
      expect(checked.json()).toMatchObject({ checkedBy: f.memberId });
      expect(checked.json().checkedAt).not.toBeNull();
      // Unchecked items first, checked ones last.
      const full = (await call(f, f.owner, "GET", base)).json<ShoppingListWithItems>();
      expect(full.items.map((i) => i.name)).toEqual(["ডাল", "তেল", "চাল"]);
      const cleared = await call(f, f.owner, "PATCH", `${base}/items/${rice.id}`, { checked: false, name: "মোটা চাল" });
      expect(cleared.json()).toMatchObject({ checkedBy: null, checkedAt: null, name: "মোটা চাল" });
      const moved = await call(f, f.owner, "PATCH", `${base}/items/${oil.id}`, { position: 0, estPricePaisa: 500 });
      expect(moved.json()).toMatchObject({ position: 0, estPricePaisa: 500 });
      const empty = await call(f, f.owner, "PATCH", `${base}/items/${dal.id}`, {});
      expect(empty.statusCode).toBe(400);
      const del = await call(f, f.owner, "DELETE", `${base}/items/${dal.id}`);
      expect(del.statusCode).toBe(204);
      expect((await call(f, f.owner, "DELETE", `${base}/items/${dal.id}`)).statusCode).toBe(204);
      const after = (await call(f, f.owner, "GET", base)).json<ShoppingListWithItems>();
      expect(after.items.map((i) => i.name)).not.toContain("ডাল");
      const [row] = await f.sql`select deleted_at from shopping.items where id = ${dal.id}`;
      expect(row!.deleted_at).not.toBeNull();
      expect((await call(f, f.owner, "PATCH", `${base}/items/${dal.id}`, { name: "x" })).statusCode).toBe(404);
    });
  });

  it("viewer cannot write", async () => {
    await withFamily(async (f) => {
      const [list] = await defaultList(f, f.viewer);
      const base = `${f.url}/${list!.id}`;
      const item = (await call(f, f.owner, "POST", `${base}/items`, { name: "চাল" })).json<ShoppingItem>();
      expect((await call(f, f.viewer, "GET", base)).statusCode).toBe(200);
      for (const res of [
        await call(f, f.viewer, "POST", f.url, { name: "নতুন" }),
        await call(f, f.viewer, "POST", `${base}/items`, { name: "ডাল" }),
        await call(f, f.viewer, "PATCH", `${base}/items/${item.id}`, { checked: true }),
        await call(f, f.viewer, "DELETE", `${base}/items/${item.id}`),
      ]) {
        expect(res.statusCode).toBe(403);
        expect(res.json().error?.code ?? res.json().code).toBe("forbidden");
      }
    });
  });

  it("suspended 423", async () => {
    await withFamily(async (f) => {
      const [list] = await defaultList(f);
      const base = `${f.url}/${list!.id}`;
      const item = (await call(f, f.owner, "POST", `${base}/items`, { name: "চাল" })).json<ShoppingItem>();
      await f.sql`update families.families set status = 'suspended' where id = ${f.familyId}`;
      expect((await call(f, f.owner, "GET", base)).statusCode).toBe(200);
      for (const res of [
        await call(f, f.owner, "POST", f.url, { name: "নতুন" }),
        await call(f, f.owner, "POST", `${base}/items`, { name: "ডাল" }),
        await call(f, f.owner, "PATCH", `${base}/items/${item.id}`, { checked: true }),
        await call(f, f.owner, "DELETE", `${base}/items/${item.id}`),
      ]) {
        expect(res.statusCode).toBe(423);
      }
    });
  });

  it("cross family 404", async () => {
    await withFamily(async (f) => {
      const [list] = await defaultList(f);
      const item = (await call(f, f.owner, "POST", `${f.url}/${list!.id}/items`, { name: "চাল" })).json<ShoppingItem>();
      const outsider = await f.app.login("01744444444");
      const other = await f.app.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: f.app.as(outsider),
        payload: { name: "অন্য পরিবার" },
      });
      const otherId = other.json<{ id: string }>().id;
      const theirs = `/v1/families/${otherId}/shopping-lists`;
      // Outsider on family A: not found, never forbidden.
      for (const res of [
        await call(f, outsider, "GET", f.url),
        await call(f, outsider, "POST", f.url, { name: "x" }),
        await call(f, outsider, "GET", `${f.url}/${list!.id}`),
        await call(f, outsider, "POST", `${f.url}/${list!.id}/items`, { name: "x" }),
        await call(f, outsider, "PATCH", `${f.url}/${list!.id}/items/${item.id}`, { checked: true }),
        await call(f, outsider, "DELETE", `${f.url}/${list!.id}/items/${item.id}`),
        // Own family but a foreign list id.
        await call(f, outsider, "GET", `${theirs}/${list!.id}`),
        await call(f, outsider, "POST", `${theirs}/${list!.id}/items`, { name: "x" }),
        await call(f, outsider, "PATCH", `${theirs}/${list!.id}/items/${item.id}`, { checked: true }),
        await call(f, outsider, "DELETE", `${theirs}/${list!.id}/items/${item.id}`),
      ]) {
        expect(res.statusCode, res.body).toBe(404);
      }
      // A retry that reuses another list's item id must not reveal or move it.
      const theirList = (await call(f, outsider, "GET", theirs)).json<{ items: ShoppingList[] }>().items[0]!;
      const reuse = await call(f, outsider, "POST", `${theirs}/${theirList.id}/items`, { id: item.id, name: "x" });
      expect(reuse.statusCode).toBe(409);
      const [row] = await f.sql`select list_id from shopping.items where id = ${item.id}`;
      expect(row!.list_id).toBe(list!.id);
    });
  });

  it("privacy hooks export and anonymise a user's rows", async () => {
    await withFamily(async (f) => {
      const [list] = await defaultList(f);
      const item = (
        await call(f, f.member, "POST", `${f.url}/${list!.id}/items`, { name: "চাল" })
      ).json<ShoppingItem>();
      const hooks = createPrivacyHooks();
      registerShoppingPrivacyHooks({ db: f.db }, hooks);
      const exp = await hooks.exportHooks()[0]!.fn(f.memberId);
      expect(JSON.parse(String(exp.files[0]!.body)).items).toHaveLength(1);
      const report = await hooks.eraseHooks()[0]!.fn(f.memberId, { requestId: randomUUID(), now: new Date() });
      expect(report.anonymised).toEqual({ lists: 0, items: 1 });
      const [row] = await f.sql`select added_by from shopping.items where id = ${item.id}`;
      expect(row!.added_by).toBe("00000000-0000-0000-0000-000000000000");
    });
  });
});
