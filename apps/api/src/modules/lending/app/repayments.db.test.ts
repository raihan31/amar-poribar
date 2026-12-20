import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Dhar, DharRepaymentResult } from "@amar-poribar/shared";
import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb, type TestDb } from "../../../../tests/support/db-test.js";

type Fixture = TestDb & { app: TestApp; owner: Tokens; member: Tokens; member2: Tokens; familyId: string; url: string };

async function join_(app: TestApp, owner: Tokens, familyId: string, who: Tokens) {
  const invite = await app.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/invites`,
    headers: app.as(owner),
    payload: { role: "member" },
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
      const member2 = await app.login("01722222223");
      const created = await app.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: app.as(owner),
        payload: { name: "রহিম পরিবার" },
      });
      const familyId = created.json<{ id: string }>().id;
      await fixture.sql`update families.families set member_limit = 10 where id = ${familyId}`;
      await join_(app, owner, familyId, member);
      await join_(app, owner, familyId, member2);
      await test({ ...fixture, app, owner, member, member2, familyId, url: `/v1/families/${familyId}/dhar` });
    } finally {
      await app.close();
    }
  });
}

const call = (f: Fixture, actor: Tokens, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
  f.app.app.inject({ method, url, headers: f.app.as(actor), ...(payload ? { payload } : {}) });

async function create(f: Fixture, actor: Tokens, over: object = {}) {
  const res = await call(f, actor, "POST", f.url, {
    direction: "to_receive",
    personName: "করিম",
    amountPaisa: 100000,
    date: "2026-12-01",
    ...over,
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<Dhar>();
}

const repay = (f: Fixture, actor: Tokens, id: string, amountPaisa: number, over: object = {}) =>
  call(f, actor, "POST", `${f.url}/${id}/repayments`, { amountPaisa, paidOn: "2026-12-10", ...over });

describe("dhar repayments (db)", () => {
  it("partial then settle", async () => {
    await withFamily(async (f) => {
      const d = await create(f, f.member);
      const a = await repay(f, f.member, d.id, 30000);
      expect(a.statusCode, a.body).toBe(201);
      expect(a.json<DharRepaymentResult>().dhar).toMatchObject({
        paidPaisa: 30000,
        remainingPaisa: 70000,
        status: "partly_paid",
        settledAt: null,
      });
      const b = await repay(f, f.member, d.id, 70000);
      expect(b.statusCode, b.body).toBe(201);
      expect(b.json<DharRepaymentResult>().dhar).toMatchObject({
        paidPaisa: 100000,
        remainingPaisa: 0,
        status: "settled",
      });
      expect(b.json<DharRepaymentResult>().dhar.settledAt).not.toBeNull();
      const got = await call(f, f.owner, "GET", `${f.url}/${d.id}`);
      expect(got.json<Dhar>().status).toBe("settled");
      const settled = await call(f, f.owner, "GET", `${f.url}?status=settled`);
      expect(settled.json<{ items: Dhar[] }>().items.map((x) => x.id)).toEqual([d.id]);
    });
  });

  it("over repayment 409", async () => {
    await withFamily(async (f) => {
      const d = await create(f, f.member);
      await repay(f, f.member, d.id, 90000);
      const over = await repay(f, f.member, d.id, 10001);
      expect(over.statusCode).toBe(409);
      expect(over.body).toContain("over_repayment");
      const got = await call(f, f.member, "GET", `${f.url}/${d.id}`);
      expect(got.json<Dhar>()).toMatchObject({ paidPaisa: 90000, status: "partly_paid" });
      // A settled entry accepts nothing more.
      await call(f, f.member, "POST", `${f.url}/${d.id}/settle`);
      expect((await repay(f, f.member, d.id, 1)).statusCode).toBe(409);
    });
  });

  it("settle closes with remainder", async () => {
    await withFamily(async (f) => {
      const d = await create(f, f.member, { dueDate: "2026-12-05" });
      await repay(f, f.member, d.id, 25000);
      const res = await call(f, f.member, "POST", `${f.url}/${d.id}/settle`);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json<Dhar>()).toMatchObject({ paidPaisa: 100000, remainingPaisa: 0, status: "settled" });
      const rows = await f.sql<{ amount_paisa: string }[]>`
        select amount_paisa from lending.dhar_repayments where dhar_id = ${d.id} order by created_at, amount_paisa`;
      expect(rows.map((r) => Number(r.amount_paisa)).sort((x, y) => x - y)).toEqual([25000, 75000]);
      // Settling again changes nothing.
      const again = await call(f, f.member, "POST", `${f.url}/${d.id}/settle`);
      expect(again.statusCode).toBe(200);
      const [row] = await f.sql<
        { n: string }[]
      >`select count(*) n from lending.dhar_repayments where dhar_id = ${d.id}`;
      expect(Number(row?.n)).toBe(2);
    });
  });

  it("settle with no repayments records the full amount", async () => {
    await withFamily(async (f) => {
      const d = await create(f, f.member);
      const res = await call(f, f.member, "POST", `${f.url}/${d.id}/settle`);
      expect(res.json<Dhar>()).toMatchObject({ paidPaisa: 100000, status: "settled" });
    });
  });

  it("deleted entry hides repayments", async () => {
    await withFamily(async (f) => {
      const d = await create(f, f.member);
      await repay(f, f.member, d.id, 1000);
      expect((await call(f, f.member, "DELETE", `${f.url}/${d.id}`)).statusCode).toBe(204);
      expect((await repay(f, f.member, d.id, 1000)).statusCode).toBe(404);
      expect((await call(f, f.member, "POST", `${f.url}/${d.id}/settle`)).statusCode).toBe(404);
      expect((await call(f, f.member, "GET", `${f.url}/${d.id}`)).statusCode).toBe(404);
      const list = await call(f, f.member, "GET", f.url);
      expect(list.json<{ items: Dhar[] }>().items).toEqual([]);
    });
  });

  it("overdue wins until settled, and a private entry takes repayments only from its creator", async () => {
    await withFamily(async (f) => {
      const late = await create(f, f.member, { dueDate: "2020-01-01" });
      const part = await repay(f, f.member, late.id, 1000);
      expect(part.json<DharRepaymentResult>().dhar.status).toBe("overdue");
      const secret = await create(f, f.member, { isPrivate: true });
      expect((await repay(f, f.member2, secret.id, 1000)).statusCode).toBe(404);
      expect((await repay(f, f.owner, secret.id, 1000)).statusCode).toBe(404);
      expect((await repay(f, f.member, secret.id, 1000)).statusCode).toBe(201);
    });
  });

  it("retry with the same id is idempotent; validation", async () => {
    await withFamily(async (f) => {
      const d = await create(f, f.member);
      const id = randomUUID();
      const first = await repay(f, f.member, d.id, 5000, { id });
      const retry = await repay(f, f.member, d.id, 5000, { id });
      expect([first.statusCode, retry.statusCode]).toEqual([201, 200]);
      expect(retry.json<DharRepaymentResult>().dhar.paidPaisa).toBe(5000);
      expect((await repay(f, f.member, d.id, 0)).statusCode).toBe(400);
      expect((await repay(f, f.member, d.id, 10, { paidOn: "bad" })).statusCode).toBe(400);
      // Cannot cut the amount below what is repaid.
      const cut = await call(f, f.member, "PATCH", `${f.url}/${d.id}`, { amountPaisa: 4000 });
      expect(cut.statusCode).toBe(409);
    });
  });

  it("linked transaction must exist in the family", async () => {
    await withFamily(async (f) => {
      const d = await create(f, f.member);
      const bad = await repay(f, f.member, d.id, 1000, { linkedTransactionId: randomUUID() });
      expect(bad.statusCode).toBe(400);
      const txn = await call(f, f.member, "POST", `/v1/families/${f.familyId}/transactions`, {
        type: "income",
        amountPaisa: 1000,
        occurredAt: "2026-12-10T10:00:00+06:00",
      });
      expect(txn.statusCode, txn.body).toBe(201);
      const linked = await repay(f, f.member, d.id, 1000, { linkedTransactionId: txn.json<{ id: string }>().id });
      expect(linked.statusCode, linked.body).toBe(201);
      expect(linked.json<DharRepaymentResult>().repayment.linkedTransactionId).toBe(txn.json<{ id: string }>().id);
    });
  });

  it("no reporting import (arch test)", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? walk(p) : [p];
      });
    const root = join(import.meta.dirname, "..");
    const offenders = walk(root).filter(
      (f) =>
        f.endsWith(".ts") &&
        !f.endsWith(".test.ts") &&
        /modules\/reporting|\.\.\/reporting\//.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
    const reporting = walk(join(root, "..", "reporting")).filter((f) => f.endsWith(".ts"));
    expect(reporting.filter((f) => /lending/.test(readFileSync(f, "utf8").replace(/\/\/.*$/gm, "")))).toEqual([]);
  });
});
