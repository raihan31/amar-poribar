import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";

async function setup(t: TestApp) {
  const owner = await t.login("01711111111");
  const fam = await t.app.inject({ method: "POST", url: "/v1/families", headers: t.as(owner), payload: { name: "F" } });
  const familyId = fam.json<{ id: string }>().id;
  const cats = (
    await t.app.inject({ method: "GET", url: `/v1/families/${familyId}/categories`, headers: t.as(owner) })
  ).json<{ id: string; kind: string }[]>();
  const accs = (
    await t.app.inject({ method: "GET", url: `/v1/families/${familyId}/accounts`, headers: t.as(owner) })
  ).json<{ id: string }[]>();
  const expense = cats.filter((c) => c.kind === "expense");
  return { owner, familyId, cat: expense.map((c) => c.id), accountId: accs[0]!.id };
}

const body = (s: { cat: string[]; accountId: string }, amounts: number[], over: Record<string, unknown> = {}) => ({
  occurredAt: "2026-01-10T06:00:00.000Z",
  accountId: s.accountId,
  source: "manual",
  lines: amounts.map((amountPaisa, i) => ({ categoryId: s.cat[i % s.cat.length], amountPaisa })),
  ...over,
});

const post = (t: TestApp, familyId: string, who: Tokens, payload: unknown) =>
  t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/transactions/split`,
    headers: t.as(who),
    payload: payload as object,
  });

describe("split groups (db)", () => {
  it("three lines create three children with one group id", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      const res = await post(t, s.familyId, s.owner, body(s, [10_000, 20_000, 30_000], { note: "bazaar" }));
      expect(res.statusCode).toBe(201);
      const g = res.json<{ groupId: string; children: { splitGroupId: string; type: string }[] }>();
      expect(g.children).toHaveLength(3);
      expect(new Set(g.children.map((c) => c.splitGroupId))).toEqual(new Set([g.groupId]));
      expect(g.children.every((c) => c.type === "expense")).toBe(true);
      const [n] = await sql`select count(*)::int as n from ledger.transactions where split_group_id = ${g.groupId}`;
      expect(n!.n).toBe(3);
      await t.close();
    });
  });

  it("children sum equals request total", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      const g = (await post(t, s.familyId, s.owner, body(s, [12_345, 6_789]))).json<{
        groupId: string;
        totalPaisa: number;
      }>();
      expect(g.totalPaisa).toBe(19_134);
      const got = await t.app.inject({
        method: "GET",
        url: `/v1/families/${s.familyId}/transactions/split/${g.groupId}`,
        headers: t.as(s.owner),
      });
      expect(got.statusCode).toBe(200);
      expect(got.json<{ totalPaisa: number; children: unknown[] }>()).toMatchObject({
        totalPaisa: 19_134,
        children: expect.any(Array),
      });
      await t.close();
    });
  });

  it("reports count each child once", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      await post(t, s.familyId, s.owner, body(s, [10_000, 20_000, 30_000]));
      const res = await t.app.inject({
        method: "GET",
        url: `/v1/families/${s.familyId}/reports/summary?month=2026-01`,
        headers: t.as(s.owner),
      });
      expect(res.json<{ expensePaisa: number }>().expensePaisa).toBe(60_000);
      await t.close();
    });
  });

  it("lines under two are rejected", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      expect((await post(t, s.familyId, s.owner, body(s, [10_000]))).statusCode).toBe(400);
      expect((await post(t, s.familyId, s.owner, body(s, []))).statusCode).toBe(400);
      expect((await post(t, s.familyId, s.owner, body(s, Array(11).fill(100)))).statusCode).toBe(400);
      expect((await post(t, s.familyId, s.owner, body(s, [100, 0]))).statusCode).toBe(400);
      // total over one crore
      expect((await post(t, s.familyId, s.owner, body(s, [600_000_000, 600_000_000]))).statusCode).toBe(400);
      await t.close();
    });
  });

  it("delete group soft-deletes all", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      const g = (await post(t, s.familyId, s.owner, body(s, [100, 200]))).json<{ groupId: string }>();
      const del = await t.app.inject({
        method: "DELETE",
        url: `/v1/families/${s.familyId}/transactions/split/${g.groupId}`,
        headers: t.as(s.owner),
      });
      expect(del.statusCode).toBe(204);
      const [n] = await sql`select count(*)::int as n from ledger.transactions
        where split_group_id = ${g.groupId} and deleted_at is not null`;
      expect(n!.n).toBe(2);
      const again = await t.app.inject({
        method: "GET",
        url: `/v1/families/${s.familyId}/transactions/split/${g.groupId}`,
        headers: t.as(s.owner),
      });
      expect(again.statusCode).toBe(404);
      await t.close();
    });
  });

  it("partial failure rolls back all children", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      await sql.unsafe("alter table ledger.transactions add constraint no_777 check (amount_paisa <> 777)");
      const res = await post(t, s.familyId, s.owner, body(s, [100, 777, 300]));
      expect(res.statusCode).toBeGreaterThanOrEqual(500);
      const [n] = await sql`select count(*)::int as n from ledger.transactions`;
      expect(n!.n).toBe(0);
      const [o] = await sql`select count(*)::int as n from platform.outbox where name = 'ledger.TransactionCreated.v1'`;
      expect(o!.n).toBe(0);
      await t.close();
    });
  });

  it("group id appears in list items and sync wire", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      const g = (await post(t, s.familyId, s.owner, body(s, [100, 200]))).json<{ groupId: string }>();
      const list = await t.app.inject({
        method: "GET",
        url: `/v1/families/${s.familyId}/transactions?month=2026-01`,
        headers: t.as(s.owner),
      });
      const items = list.json<{ items: { splitGroupId: string | null }[] }>().items;
      expect(items).toHaveLength(2);
      expect(items.every((i) => i.splitGroupId === g.groupId)).toBe(true);
      const sync = await t.app.inject({
        method: "POST",
        url: `/v1/families/${s.familyId}/sync`,
        headers: t.as(s.owner),
        payload: { nodeId: "dev1", cursor: null, changes: { transactions: [] } },
      });
      const rows = sync.json<{ changes: { transactions: { splitGroupId?: string | null }[] } }>().changes.transactions;
      expect(rows.filter((r) => r.splitGroupId === g.groupId)).toHaveLength(2);
      await t.close();
    });
  });

  it("first child carries the attachment", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      const key = `receipts/${s.familyId}/x/a.jpg`;
      const bad = await post(t, s.familyId, s.owner, body(s, [100, 200], { attachmentKey: "receipts/other/a.jpg" }));
      expect(bad.statusCode).toBe(422);
      const g = (await post(t, s.familyId, s.owner, body(s, [100, 200], { attachmentKey: key }))).json<{
        groupId: string;
      }>();
      const rows =
        await sql`select attachment_key from ledger.transactions where split_group_id = ${g.groupId} order by sync_seq`;
      expect(rows.map((r) => r.attachment_key as string | null)).toEqual([key, null]);
      await t.close();
    });
  });
});
