import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";

type Row = Record<string, unknown>;
interface SyncBody {
  cursor: string;
  more: boolean;
  applied: number;
  rejected: { id: string | null; reason: string }[];
  changes: { transactions: Row[] };
}

const fixtures = JSON.parse(
  readFileSync(new URL("../../../../../packages/shared/test-vectors/api/sync.json", import.meta.url), "utf8"),
) as { cases: { name: string; request: { changes: unknown }; status: number; response: unknown }[] };

const permutations = <T>(xs: T[]): T[][] =>
  xs.length <= 1
    ? [xs]
    : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));

const hex = (n: number) => n.toString(16).toUpperCase().padStart(4, "0");
/** Fixed base a minute in the past, so no row is ahead of the server clock. */
const BASE = Date.now() - 60_000;
const hlc = (offsetMs: number, counter: number, node: string) =>
  `${new Date(BASE + offsetMs).toISOString()}-${hex(counter)}-${node}`;

const row = (id: string, over: Row): Row => ({
  id,
  type: "expense",
  amountPaisa: 1000,
  occurredAt: "2026-01-10T06:00:00.000Z",
  ...over,
});

async function setup(t: TestApp) {
  const owner = await t.login("01711111111");
  const created = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(owner),
    payload: { name: "রহিম পরিবার" },
  });
  expect(created.statusCode).toBe(201);
  return { owner, familyId: created.json<{ id: string }>().id };
}

async function sync(
  t: TestApp,
  who: Tokens,
  familyId: string,
  nodeId: string,
  transactions: Row[],
  expectStatus = 200,
) {
  const res = await t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/sync`,
    headers: t.as(who),
    payload: { nodeId, cursor: null, changes: { transactions } },
  });
  expect(res.statusCode, res.body).toBe(expectStatus);
  return res;
}

const DEVICES = ["dev-a", "dev-b", "dev-c"];

describe("sync convergence (db)", () => {
  it("three devices converge in every push order", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      // Conflicting edits to one record; dev-b's is the greatest HLC, dev-c's is in the middle.
      const edit = (node: string) => {
        const i = DEVICES.indexOf(node);
        const [offset, counter] = [
          [0, 5],
          [1000, 0],
          [500, 9],
        ][i]!;
        return { node, amountPaisa: 100 * (i + 1), hlc: hlc(offset!, counter!, node) };
      };
      const edits = DEVICES.map(edit);
      const winner = edits.reduce((a, b) => (b.hlc > a.hlc ? b : a));
      expect(winner.node).toBe("dev-b");

      for (const order of permutations(edits)) {
        const id = randomUUID();
        for (const e of order) {
          await sync(t, owner, familyId, e.node, [row(id, { amountPaisa: e.amountPaisa, hlc: e.hlc })]);
        }
        const views = [];
        for (const d of DEVICES) {
          const body = (await sync(t, owner, familyId, d, [])).json<SyncBody>();
          views.push(body.changes.transactions.find((r) => r.id === id));
        }
        expect(views[0]).toMatchObject({ id, amountPaisa: winner.amountPaisa, hlc: winner.hlc });
        expect(views[1]).toEqual(views[0]);
        expect(views[2]).toEqual(views[0]);
      }
      // Every device pulls the same full data set.
      const [a, b, c] = await Promise.all(
        DEVICES.map(async (d) => (await sync(t, owner, familyId, d, [])).json<SyncBody>().changes.transactions),
      );
      expect(a).toHaveLength(6);
      expect(b).toEqual(a);
      expect(c).toEqual(a);
    });
  });

  it("equal hlc ties break by node id", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      for (const order of permutations(DEVICES)) {
        const id = randomUUID();
        // Same time and counter on every device; only the node id differs.
        for (const d of order) {
          await sync(t, owner, familyId, d, [row(id, { amountPaisa: DEVICES.indexOf(d) + 1, hlc: hlc(0, 7, d) })]);
        }
        const rows = (await sync(t, owner, familyId, "dev-a", [])).json<SyncBody>().changes.transactions;
        expect(rows.find((r) => r.id === id)).toMatchObject({ amountPaisa: 3, hlc: hlc(0, 7, "dev-c") });
      }
    });
  });

  it("replays the clock_drift fixture", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t);
      const c = fixtures.cases.find((x) => x.name.startsWith("clock_drift"))!;
      const res = await t.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/sync`,
        headers: t.as(owner),
        payload: c.request,
      });
      expect(res.statusCode).toBe(c.status);
      expect(res.json<{ error: { code: string } }>().error.code).toBe(
        (c.response as { error: { code: string } }).error.code,
      );
    });
  });
});
