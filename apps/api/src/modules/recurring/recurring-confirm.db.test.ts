import { afterEach, describe, expect, it, vi } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";
import { templatesRepo } from "./infra/templates.repo.js";
import { confirmTransactionId } from "./domain/confirm-id.js";

const MONTH = "2026-03";

async function createFamily(t: TestApp, tokens: Tokens): Promise<string> {
  const res = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(tokens),
    payload: { name: "F" },
  });
  return res.json<{ id: string }>().id;
}

async function join(t: TestApp, owner: Tokens, familyId: string, who: Tokens, role: string) {
  const invite = await t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/invites`,
    headers: t.as(owner),
    payload: { role },
  });
  await t.app.inject({
    method: "POST",
    url: `/v1/invites/${invite.json<{ token: string }>().token}/accept`,
    headers: t.as(who),
  });
}

async function setup(t: TestApp) {
  const owner = await t.login("01711111111");
  const familyId = await createFamily(t, owner);
  const created = await t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/recurring`,
    headers: t.as(owner),
    payload: { name: "House rent", amountPaisa: 1_200_000, dayOfMonth: 5, startsOn: "2026-01-01" },
  });
  const id = created.json<{ id: string }>().id;
  const url = `/v1/families/${familyId}/recurring/${id}/confirm?month=${MONTH}`;
  return { owner, familyId, id, url };
}

describe("recurring confirm through the ledger facade (db)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("confirm creates one transaction through the ledger", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, url } = await setup(t);
      const res = await t.app.inject({ method: "POST", url, headers: t.as(owner), payload: {} });
      expect(res.statusCode).toBe(201);
      const rows = await sql<
        { source: string }[]
      >`select source from ledger.transactions where family_id = ${familyId}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.source).toBe("manual");
      await t.close();
    });
  });

  it("confirm twice returns not_due and creates one row", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, url } = await setup(t);
      await t.app.inject({ method: "POST", url, headers: t.as(owner), payload: {} });
      const second = await t.app.inject({ method: "POST", url, headers: t.as(owner), payload: {} });
      expect(second.statusCode).toBe(409);
      expect(second.json<{ error: { code: string } }>().error.code).toBe("not_due");
      const [n] = await sql<
        { n: number }[]
      >`select count(*)::int n from ledger.transactions where family_id = ${familyId}`;
      expect(n!.n).toBe(1);
      await t.close();
    });
  });

  it("crash between ledger and template update is repaired by retry", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, id, url } = await setup(t);
      vi.spyOn(templatesRepo, "markConfirmed").mockRejectedValueOnce(new Error("boom"));
      const first = await t.app.inject({ method: "POST", url, headers: t.as(owner), payload: {} });
      expect(first.statusCode).toBe(500);
      const retry = await t.app.inject({ method: "POST", url, headers: t.as(owner), payload: {} });
      expect(retry.statusCode).toBe(201);
      const [n] = await sql<
        { n: number }[]
      >`select count(*)::int n from ledger.transactions where family_id = ${familyId}`;
      expect(n!.n).toBe(1);
      const [tpl] = await sql<
        { m: string }[]
      >`select last_confirmed_month m from recurring.recurring_templates where id = ${id}`;
      expect(tpl!.m).toBe(MONTH);
      await t.close();
    });
  });

  it("override amount is used", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, url } = await setup(t);
      const res = await t.app.inject({
        method: "POST",
        url,
        headers: t.as(owner),
        payload: { amountPaisa: 1_350_000 },
      });
      expect(res.statusCode).toBe(201);
      const [r] = await sql<
        { a: string }[]
      >`select amount_paisa a from ledger.transactions where family_id = ${familyId}`;
      expect(Number(r!.a)).toBe(1_350_000);
      await t.close();
    });
  });

  it("deterministic id equals uuidv5 of template and month", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, id, url } = await setup(t);
      const res = await t.app.inject({ method: "POST", url, headers: t.as(owner), payload: {} });
      expect(res.json<{ id: string }>().id).toBe(confirmTransactionId(id, MONTH));
      await t.close();
    });
  });

  it("viewer gets 403", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, url } = await setup(t);
      const viewer = await t.login("01722222222");
      await join(t, owner, familyId, viewer, "viewer");
      const res = await t.app.inject({ method: "POST", url, headers: t.as(viewer), payload: {} });
      expect(res.statusCode).toBe(403);
      await t.close();
    });
  });

  it("suspended family gets 423", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId, url } = await setup(t);
      await sql`update families.families set status = 'suspended', suspended_at = now() where id = ${familyId}`;
      const res = await t.app.inject({ method: "POST", url, headers: t.as(owner), payload: {} });
      expect(res.statusCode).toBe(423);
      await t.close();
    });
  });
});
