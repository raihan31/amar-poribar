import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../tests/support/app-test.js";
import { matchMerchantRule } from "./app/merchant-rules.js";
import { withTestDb } from "../../../tests/support/db-test.js";

async function setup(t: TestApp) {
  const owner = await t.login("01711111111");
  const fam = await t.app.inject({ method: "POST", url: "/v1/families", headers: t.as(owner), payload: { name: "F" } });
  const familyId = fam.json<{ id: string }>().id;
  const cats = (
    await t.app.inject({ method: "GET", url: `/v1/families/${familyId}/categories`, headers: t.as(owner) })
  ).json<{ id: string; key: string; kind: string }[]>();
  const expense = cats.filter((c) => c.kind === "expense");
  return { owner, familyId, a: expense[0]!, b: expense[1]! };
}

const match = (t: TestApp, familyId: string, text: string) =>
  matchMerchantRule({ db: t.db, clock: () => new Date("2026-01-15T06:00:00.000Z") }, familyId, text);

const rules = (familyId: string) => `/v1/families/${familyId}/merchant-rules`;
const put = (t: TestApp, familyId: string, who: Tokens, pattern: string, categoryId: string) =>
  t.app.inject({ method: "POST", url: rules(familyId), headers: t.as(who), payload: { pattern, categoryId } });

describe("merchant rules (db)", () => {
  it("upsert replaces the category for the same pattern", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      expect((await put(t, s.familyId, s.owner, "Shwapno 12", s.a.id)).statusCode).toBe(201);
      await put(t, s.familyId, s.owner, "SHWAPNO", s.b.id);
      const list = (await t.app.inject({ method: "GET", url: rules(s.familyId), headers: t.as(s.owner) })).json<
        { pattern: string; categoryId: string; hits: number }[]
      >();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ pattern: "shwapno", categoryId: s.b.id, hits: 0 });
      expect((await put(t, s.familyId, s.owner, "ab1", s.a.id)).json<{ error: { code: string } }>().error.code).toBe(
        "invalid_pattern",
      );
      await t.close();
    });
  });

  it("longest pattern wins", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      await put(t, s.familyId, s.owner, "shwapno", s.a.id);
      await put(t, s.familyId, s.owner, "shwapno dhanmondi", s.b.id);
      const m = await match(t, s.familyId, "Shwapno Dhanmondi 12");
      expect(m).toMatchObject({ categoryId: s.b.id, categoryKey: s.b.key, pattern: "shwapno dhanmondi" });
      await t.close();
    });
  });

  it("matches at token boundaries only", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      await put(t, s.familyId, s.owner, "ram", s.a.id);
      expect(await match(t, s.familyId, "program fee")).toBeNull();
      expect((await match(t, s.familyId, "Ram Store 5"))?.categoryId).toBe(s.a.id);
      await new Promise((r) => setTimeout(r, 100));
      const [row] = await sql`select hits, last_hit_at from ledger.merchant_rules`;
      expect(row!.hits).toBe(1);
      expect(row!.last_hit_at).not.toBeNull();
      await t.close();
    });
  });

  it("matcher returns null for no rule", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      expect(await match(t, s.familyId, "anything")).toBeNull();
      await t.close();
    });
  });

  it("rule from another family never matches", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      const other = await t.login("01722222222");
      const f2 = (
        await t.app.inject({ method: "POST", url: "/v1/families", headers: t.as(other), payload: { name: "G" } })
      ).json<{ id: string }>().id;
      await put(t, s.familyId, s.owner, "shwapno", s.a.id);
      expect(await match(t, f2, "shwapno")).toBeNull();
      const foreign = await put(t, f2, other, "shwapno", s.a.id);
      expect(foreign.statusCode).toBe(400);
      await t.close();
    });
  });

  it("limit of 200 enforced", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      await sql`insert into ledger.merchant_rules (family_id, pattern, category_id, created_by)
        select ${s.familyId}::uuid, 'rule ' || chr(97 + (g / 26)) || chr(97 + (g % 26)), ${s.a.id}::uuid, gen_random_uuid()
        from generate_series(0, 199) g`;
      const res = await put(t, s.familyId, s.owner, "brand new", s.a.id);
      expect(res.statusCode).toBe(409);
      expect(res.json<{ error: { code: string } }>().error.code).toBe("rule_limit");
      // replacing an existing pattern is still allowed at the limit
      expect((await put(t, s.familyId, s.owner, "rule aa", s.b.id)).statusCode).toBe(201);
      await t.close();
    });
  });

  it("member can delete own rule but not another member's", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const s = await setup(t);
      const member = await t.login("01733333333");
      const inv = await t.app.inject({
        method: "POST",
        url: `/v1/families/${s.familyId}/invites`,
        headers: t.as(s.owner),
        payload: { role: "member" },
      });
      expect(inv.statusCode).toBeLessThan(300);
      const token = inv.json<{ token: string }>().token;
      expect(
        (await t.app.inject({ method: "POST", url: `/v1/invites/${token}/accept`, headers: t.as(member) })).statusCode,
      ).toBe(200);
      const ownerRule = (await put(t, s.familyId, s.owner, "owner rule", s.a.id)).json<{ id: string }>();
      const memberRule = (await put(t, s.familyId, member, "member rule", s.a.id)).json<{ id: string }>();
      const del = (who: Tokens, id: string) =>
        t.app.inject({ method: "DELETE", url: `${rules(s.familyId)}/${id}`, headers: t.as(who) });
      expect((await del(member, ownerRule.id)).statusCode).toBe(403);
      expect((await del(member, memberRule.id)).statusCode).toBe(204);
      expect((await del(s.owner, ownerRule.id)).statusCode).toBe(204);
      await t.close();
    });
  });
});
