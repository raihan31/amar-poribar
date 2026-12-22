import { describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";
import { createFakeClaude } from "./infra/fake-claude.js";

async function family(t: TestApp, phone: string) {
  const owner = await t.login(phone);
  const fam = await t.app.inject({ method: "POST", url: "/v1/families", headers: t.as(owner), payload: { name: "F" } });
  const familyId = fam.json<{ id: string }>().id;
  const cats = (
    await t.app.inject({ method: "GET", url: `/v1/families/${familyId}/categories`, headers: t.as(owner) })
  ).json<{ id: string; key: string }[]>();
  return { owner, familyId, cats };
}
const parse = (t: TestApp, familyId: string, who: Tokens, text: string) =>
  t.app.inject({
    method: "POST",
    url: `/v1/families/${familyId}/ai/parse`,
    headers: t.as(who),
    payload: { text },
  });

describe("merchant rule in parse (db)", () => {
  it("AC-35: after POST merchant-rules, parse returns the rule category with ruleApplied and the Claude fake was called zero times", async () => {
    await withTestDb(async ({ db, sql }) => {
      const fake = createFakeClaude();
      const t = await buildTestApp({ db, sql, anthropic: fake.client });
      const s = await family(t, "01711111111");
      const transport = s.cats.find((c) => c.key === "transport")!;
      const post = await t.app.inject({
        method: "POST",
        url: `/v1/families/${s.familyId}/merchant-rules`,
        headers: t.as(s.owner),
        payload: { pattern: "Shwapno", categoryId: transport.id },
      });
      expect(post.statusCode).toBe(201);
      const res = await parse(t, s.familyId, s.owner, "Shwapno 850");
      expect(res.statusCode).toBe(200);
      const body = res.json<{ drafts: { categoryKey: string; ruleApplied: { pattern: string } }[]; usedAi: boolean }>();
      expect(body.usedAi).toBe(false);
      expect(body.drafts[0]!.categoryKey).toBe("transport");
      expect(body.drafts[0]!.ruleApplied.pattern).toBeTruthy();
      expect(fake.calls.count).toBe(0);
      await t.close();
    });
  });

  it("rule from another family is not applied", async () => {
    await withTestDb(async ({ db, sql }) => {
      const fake = createFakeClaude();
      const t = await buildTestApp({ db, sql, anthropic: fake.client });
      const a = await family(t, "01711111111");
      const b = await family(t, "01722222222");
      await t.app.inject({
        method: "POST",
        url: `/v1/families/${a.familyId}/merchant-rules`,
        headers: t.as(a.owner),
        payload: { pattern: "Shwapno", categoryId: a.cats.find((c) => c.key === "transport")!.id },
      });
      const res = await parse(t, b.familyId, b.owner, "Shwapno 850");
      const body = res.json<{ drafts: { categoryKey: string; ruleApplied?: unknown }[] }>();
      expect(body.drafts[0]!.categoryKey).toBe("bazaar");
      expect(body.drafts[0]!.ruleApplied).toBeUndefined();
      await t.close();
    });
  });
});
