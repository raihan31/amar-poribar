import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildTestApp, FIXED_NOW, type TestApp, type Tokens } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";
import { MemoryObjectStorage } from "../../platform/storage/memory.js";
import { purgeDeleted } from "../ledger/jobs.js";

type Row = Record<string, unknown>;
type SyncBody = {
  cursor: string;
  more: boolean;
  snapshot: boolean;
  applied: number;
  changes: { transactions: Row[] };
};

const hlc = (offsetMs: number, counter = 0) =>
  `${new Date(Date.now() + offsetMs).toISOString()}-${counter.toString(16).toUpperCase().padStart(4, "0")}-dev1`;

const row = (over: Row = {}): Row => ({
  id: randomUUID(),
  type: "expense",
  amountPaisa: 50_000,
  occurredAt: "2026-01-10T06:00:00.000Z",
  hlc: hlc(-60_000),
  ...over,
});

async function sync(t: TestApp, who: Tokens, familyId: string, transactions: Row[], cursor: string | null) {
  return t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/sync`,
    headers: t.as(who),
    payload: { nodeId: "dev1", cursor, changes: { transactions } },
  });
}

type Ctx = Parameters<Parameters<typeof withTestDb>[0]>[0];

/** One family; a row pushed, then deleted by device A and its tombstone back-dated past the purge window. */
async function scenario({ db, sql }: Ctx) {
  const t = await buildTestApp({ db, sql });
  const owner = await t.login("01711111111");
  const created = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(owner),
    payload: { name: "রহিম পরিবার" },
  });
  const familyId = created.json<{ id: string }>().id;
  const keep = row();
  const gone = row();
  const push = await sync(t, owner, familyId, [keep, gone], null);
  expect(push.statusCode, push.body).toBe(200);
  const deviceBCursor = push.json<SyncBody>().cursor;
  const del = await sync(
    t,
    owner,
    familyId,
    [{ ...gone, deletedAt: new Date().toISOString(), hlc: hlc(-30_000) }],
    null,
  );
  expect(del.statusCode, del.body).toBe(200);
  const old = new Date(FIXED_NOW.getTime() - 40 * 24 * 3600_000).toISOString();
  await sql`update ledger.transactions set deleted_at = ${old} where id = ${gone.id as string}`;
  const purge = () => purgeDeleted({ db, storage: new MemoryObjectStorage() }, FIXED_NOW);
  return { t, owner, familyId, keep, gone, deviceBCursor, purge, sql };
}

describe("cursor too old (db)", () => {
  it("purge records purged_through_seq", async () => {
    await withTestDb(async (ctx) => {
      const s = await scenario(ctx);
      const [before] = await s.sql<{ seq: string }[]>`
        select sync_seq::text as seq from ledger.transactions where id = ${s.gone.id as string}`;
      expect(await s.purge()).toBe(1);
      const marks = await s.sql<{ family_id: string; seq: string }[]>`
        select family_id, purged_through_seq::text as seq from ledger.purge_marks`;
      expect(marks).toEqual([{ family_id: s.familyId, seq: before!.seq }]);
      await s.t.close();
    });
  });

  it("old cursor after purge returns cursor_too_old", async () => {
    await withTestDb(async (ctx) => {
      const s = await scenario(ctx);
      await s.purge();
      const res = await sync(s.t, s.owner, s.familyId, [row()], s.deviceBCursor);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ error: { code: "cursor_too_old", details: { action: "full_resync" } } });
      // Nothing was applied from the rejected request.
      const [cnt] = await s.sql<{ n: string }[]>`
        select count(*)::text as n from ledger.transactions where family_id = ${s.familyId}`;
      expect(cnt?.n).toBe("1");
      await s.t.close();
    });
  });

  it("null cursor returns snapshot true and all live rows", async () => {
    await withTestDb(async (ctx) => {
      const s = await scenario(ctx);
      await s.purge();
      const res = await sync(s.t, s.owner, s.familyId, [], null);
      expect(res.statusCode).toBe(200);
      const body = res.json<SyncBody>();
      expect(body.snapshot).toBe(true);
      expect(body.more).toBe(false);
      expect(body.changes.transactions.map((r) => r.id)).toEqual([s.keep.id]);
      await s.t.close();
    });
  });

  it("fresh cursor is unaffected", async () => {
    await withTestDb(async (ctx) => {
      const s = await scenario(ctx);
      await s.purge();
      const snap = (await sync(s.t, s.owner, s.familyId, [], null)).json<SyncBody>();
      const next = await sync(s.t, s.owner, s.familyId, [], snap.cursor);
      expect(next.statusCode).toBe(200);
      expect(next.json<SyncBody>().changes.transactions).toEqual([]);
      await s.t.close();
    });
  });

  it("snapshot flag false for incremental sync", async () => {
    await withTestDb(async (ctx) => {
      const s = await scenario(ctx);
      const res = await sync(s.t, s.owner, s.familyId, [], s.deviceBCursor);
      expect(res.statusCode).toBe(200);
      expect(res.json<SyncBody>().snapshot).toBe(false);
      await s.t.close();
    });
  });
});
