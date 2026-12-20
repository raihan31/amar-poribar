import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";

async function createFamily(t: TestApp, tokens: Tokens): Promise<string> {
  const res = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(tokens),
    payload: { name: "ফ" },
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
  const res = await t.app.inject({
    method: "POST",
    url: `/v1/invites/${invite.json<{ token: string }>().token}/accept`,
    headers: t.as(who),
  });
  expect(res.statusCode).toBe(200);
}

type Line = { categoryId: string; nameBn: string; weightPercent: number; suggestedPaisa: number };

describe("festival budget lines", () => {
  it("suggest returns lines for eid_adha", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const familyId = await createFamily(t, owner);
      const res = await t.app.inject({
        method: "GET",
        url: `/v1/families/${familyId}/festival-budgets/suggest?limitPaisa=2000100&preset=eid_adha`,
        headers: t.as(owner),
      });
      expect(res.statusCode).toBe(200);
      const body = res.json<{ preset: string; lines: Line[] }>();
      expect(body.preset).toBe("eid_adha");
      expect(body.lines.map((l) => l.weightPercent)).toEqual([40, 25, 20, 15]);
      expect(body.lines.reduce((a, l) => a + l.suggestedPaisa, 0)).toBe(2_000_100);
      await t.close();
    });
  });

  it("lines above the limit are rejected", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const familyId = await createFamily(t, owner);
      const cats = await t.app.inject({
        method: "GET",
        url: `/v1/families/${familyId}/festival-budgets/suggest?limitPaisa=1000&preset=custom`,
        headers: t.as(owner),
      });
      const [a, b] = cats.json<{ lines: Line[] }>().lines;
      const post = (lines: unknown[]) =>
        t.app.inject({
          method: "POST",
          url: `/v1/families/${familyId}/festival-budgets`,
          headers: t.as(owner),
          payload: { name: "Eid", startsOn: "2026-05-20", endsOn: "2026-05-30", limitPaisa: 1_000, lines },
        });
      const bad = await post([
        { categoryId: a!.categoryId, limitPaisa: 600 },
        { categoryId: b!.categoryId, limitPaisa: 401 },
      ]);
      expect(bad.statusCode).toBe(400);
      expect(JSON.stringify(bad.json())).toContain("lines_exceed_limit");
      const ok = await post([
        { categoryId: a!.categoryId, limitPaisa: 600 },
        { categoryId: b!.categoryId, limitPaisa: 400 },
      ]);
      expect(ok.statusCode).toBe(201);
      const id = ok.json<{ id: string; lines: unknown[] }>().id;
      // Lowering the limit below the stored lines is rejected too.
      const patch = await t.app.inject({
        method: "PATCH",
        url: `/v1/families/${familyId}/festival-budgets/${id}`,
        headers: t.as(owner),
        payload: { limitPaisa: 900 },
      });
      expect(patch.statusCode).toBe(400);
      await t.close();
    });
  });

  it("festival line spent counts only transactions in range", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const familyId = await createFamily(t, owner);
      const sug = await t.app.inject({
        method: "GET",
        url: `/v1/families/${familyId}/festival-budgets/suggest?limitPaisa=10000&preset=custom`,
        headers: t.as(owner),
      });
      const [bazaar] = sug.json<{ lines: Line[] }>().lines;
      const spend = (amountPaisa: number, occurredAt: string, categoryId: string) =>
        t.app.inject({
          method: "POST",
          url: `/v1/families/${familyId}/transactions`,
          headers: t.as(owner),
          payload: { type: "expense", amountPaisa, occurredAt, categoryId },
        });
      await spend(1_000, "2026-05-19T10:00:00.000Z", bazaar!.categoryId);
      await spend(3_000, "2026-05-20T10:00:00.000Z", bazaar!.categoryId);
      await spend(2_000, "2026-05-25T10:00:00.000Z", bazaar!.categoryId);
      await spend(9_000, "2026-05-31T10:00:00.000Z", bazaar!.categoryId);
      const created = await t.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/festival-budgets`,
        headers: t.as(owner),
        payload: {
          name: "Eid",
          startsOn: "2026-05-20",
          endsOn: "2026-05-30",
          limitPaisa: 10_000,
          lines: [{ categoryId: bazaar!.categoryId, limitPaisa: 6_000 }],
        },
      });
      expect(created.statusCode).toBe(201);
      const list = await t.app.inject({
        method: "GET",
        url: `/v1/families/${familyId}/festival-budgets`,
        headers: t.as(owner),
      });
      expect(list.json<{ lines: unknown[] }[]>()[0]!.lines).toMatchObject([
        { categoryId: bazaar!.categoryId, limitPaisa: 6_000, spentPaisa: 5_000, level: "warning" },
      ]);
      await t.close();
    });
  });

  it("viewer reads but cannot create", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const viewer = await t.login("01722222222");
      const familyId = await createFamily(t, owner);
      await join(t, owner, familyId, viewer, "viewer");
      const list = await t.app.inject({
        method: "GET",
        url: `/v1/families/${familyId}/festival-budgets`,
        headers: t.as(viewer),
      });
      expect(list.statusCode).toBe(200);
      const post = await t.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/festival-budgets`,
        headers: t.as(viewer),
        payload: { name: "Eid", startsOn: "2026-05-20", endsOn: "2026-05-30", limitPaisa: 1_000 },
      });
      expect(post.statusCode).toBe(403);
      await t.close();
    });
  });
});
