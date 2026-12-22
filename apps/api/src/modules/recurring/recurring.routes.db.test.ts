import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";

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

async function firstCategory(t: TestApp, tokens: Tokens, familyId: string): Promise<string> {
  const res = await t.app.inject({ method: "GET", url: `/v1/families/${familyId}/categories`, headers: t.as(tokens) });
  return res.json<{ id: string }[]>()[0]!.id;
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

const MONTH = "2026-03";
const template = (over: Record<string, unknown> = {}) => ({
  name: "House rent",
  amountPaisa: 1_200_000,
  dayOfMonth: 5,
  startsOn: "2026-01-01",
  ...over,
});

describe("recurring routes (db)", () => {
  it("confirm creates exactly one transaction for the month", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const familyId = await createFamily(t, owner);
      const created = await t.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/recurring`,
        headers: t.as(owner),
        payload: template({ categoryId: await firstCategory(t, owner, familyId) }),
      });
      expect(created.statusCode).toBe(201);
      const id = created.json<{ id: string }>().id;

      const url = `/v1/families/${familyId}/recurring/${id}/confirm?month=${MONTH}`;
      const [a, b] = await Promise.all([
        t.app.inject({ method: "POST", url, headers: t.as(owner), payload: {} }),
        t.app.inject({ method: "POST", url, headers: t.as(owner), payload: {} }),
      ]);
      expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);

      const rows = await sql<{ amount_paisa: string; note: string; occurred_at: Date }[]>`
        select amount_paisa, note, occurred_at from ledger.transactions where family_id = ${familyId}`;
      expect(rows).toHaveLength(1);
      expect(Number(rows[0]!.amount_paisa)).toBe(1_200_000);
      expect(rows[0]!.note).toBe("House rent");
      const [tpl] = await sql<{ last_confirmed_month: string }[]>`
        select last_confirmed_month from recurring.recurring_templates where id = ${id}`;
      expect(tpl!.last_confirmed_month).toBe(MONTH);
      await t.close();
    });
  });

  it("second confirm is rejected", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const familyId = await createFamily(t, owner);
      const created = await t.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/recurring`,
        headers: t.as(owner),
        payload: template(),
      });
      const id = created.json<{ id: string }>().id;
      const url = `/v1/families/${familyId}/recurring/${id}/confirm?month=${MONTH}`;
      expect((await t.app.inject({ method: "POST", url, headers: t.as(owner), payload: {} })).statusCode).toBe(201);
      const second = await t.app.inject({ method: "POST", url, headers: t.as(owner), payload: {} });
      expect(second.statusCode).toBe(409);
      expect(second.json<{ error: { code: string } }>().error.code).toBe("not_due");
      const drafts = await t.app.inject({
        method: "GET",
        url: `/v1/families/${familyId}/recurring/drafts?month=${MONTH}`,
        headers: t.as(owner),
      });
      expect(drafts.json<{ drafts: unknown[] }>().drafts).toHaveLength(0);
      await t.close();
    });
  });

  it("template with foreign category is rejected", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const other = await t.login("01722222222");
      const familyId = await createFamily(t, owner);
      const otherFamily = await createFamily(t, other);
      const foreign = await firstCategory(t, other, otherFamily);
      const res = await t.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/recurring`,
        headers: t.as(owner),
        payload: template({ categoryId: foreign }),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json<{ error: { code: string } }>().error.code).toBe("invalid_category");
      await t.close();
    });
  });

  async function setup(t: TestApp) {
    const owner = await t.login("01711111111");
    const familyId = await createFamily(t, owner);
    const created = await t.app.inject({
      method: "POST",
      url: `/v1/families/${familyId}/recurring`,
      headers: t.as(owner),
      payload: template(),
    });
    const id = created.json<{ id: string }>().id;
    const skipUrl = `/v1/families/${familyId}/recurring/${id}/skip?month=${MONTH}`;
    const drafts = async () =>
      (
        await t.app.inject({
          method: "GET",
          url: `/v1/families/${familyId}/recurring/drafts?month=${MONTH}`,
          headers: t.as(owner),
        })
      ).json<{ drafts: unknown[] }>().drafts.length;
    return { owner, familyId, id, skipUrl, drafts };
  }

  it("skip hides the draft", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, skipUrl, drafts } = await setup(t);
      expect(await drafts()).toBe(1);
      const res = await t.app.inject({ method: "POST", url: skipUrl, headers: t.as(owner), payload: {} });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ skipped: true, month: MONTH });
      expect(await drafts()).toBe(0);
      await t.close();
    });
  });

  it("skip is idempotent", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, skipUrl, id } = await setup(t);
      for (let i = 0; i < 2; i++) {
        const res = await t.app.inject({ method: "POST", url: skipUrl, headers: t.as(owner), payload: {} });
        expect(res.statusCode).toBe(200);
      }
      const rows = await sql`select 1 from recurring.recurring_skips where template_id = ${id}`;
      expect(rows).toHaveLength(1);
      await t.close();
    });
  });

  it("unskip restores the draft", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, skipUrl, drafts } = await setup(t);
      await t.app.inject({ method: "POST", url: skipUrl, headers: t.as(owner), payload: {} });
      const res = await t.app.inject({ method: "DELETE", url: skipUrl, headers: t.as(owner) });
      expect(res.statusCode).toBe(200);
      expect(await drafts()).toBe(1);
      await t.close();
    });
  });

  it("skip after confirm returns 409", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, skipUrl, familyId, id } = await setup(t);
      const url = `/v1/families/${familyId}/recurring/${id}/confirm?month=${MONTH}`;
      expect((await t.app.inject({ method: "POST", url, headers: t.as(owner), payload: {} })).statusCode).toBe(201);
      const res = await t.app.inject({ method: "POST", url: skipUrl, headers: t.as(owner), payload: {} });
      expect(res.statusCode).toBe(409);
      expect(res.json<{ error: { code: string } }>().error.code).toBe("already_confirmed");
      await t.close();
    });
  });

  it("viewer cannot skip", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, skipUrl, familyId } = await setup(t);
      const viewer = await t.login("01722222222");
      await join(t, owner, familyId, viewer, "viewer");
      const res = await t.app.inject({ method: "POST", url: skipUrl, headers: t.as(viewer), payload: {} });
      expect(res.statusCode).toBe(403);
      await t.close();
    });
  });

  it("drafts for another family are 404", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { id } = await setup(t);
      const other = await t.login("01733333333");
      const otherFamily = await createFamily(t, other);
      const res = await t.app.inject({
        method: "POST",
        url: `/v1/families/${otherFamily}/recurring/${id}/skip?month=${MONTH}`,
        headers: t.as(other),
        payload: {},
      });
      expect(res.statusCode).toBe(404);
      await t.close();
    });
  });
});
