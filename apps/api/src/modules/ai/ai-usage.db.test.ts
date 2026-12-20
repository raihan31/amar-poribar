import Fastify from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { describe, expect, expectTypeOf, it } from "vitest";
import { PRIVATE_FIELDS } from "@amar-poribar/shared";
import { withTestDb } from "../../../tests/support/db-test.js";
import { registerErrorHandler } from "../../platform/errors.js";
import type { ModuleContext } from "../../platform/module.js";
import { createAiModule, type AiFacade } from "./index.js";

const NOW = new Date("2026-01-15T06:00:00.000Z");
const F1 = "11111111-1111-4111-8111-111111111111";
const F2 = "22222222-2222-4222-8222-222222222222";
const F3 = "33333333-3333-4333-8333-333333333333";

async function harness(
  db: ModuleContext["db"],
  opts: { quota?: number; role?: string; active?: number; prices?: { in: number; out: number } } = {},
) {
  const app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandler(app);
  app.decorate("authenticate", async (req: { user?: unknown }) => {
    req.user = { sub: "u1" };
  });
  const ctx = {
    db,
    config: { ai: { priceInPerMtokBdt: opts.prices?.in ?? 0, priceOutPerMtokBdt: opts.prices?.out ?? 0 } },
    clock: () => NOW,
    jobs: { register() {} },
    flags: { isOn: async () => false },
    facades: {
      families: {
        requireRole: async (_f: string, _u: string, min: string) => {
          if (opts.role === "viewer" || min === "viewer") return { role: opts.role ?? "viewer" };
          throw new Error("role");
        },
        getAiQuota: async () => ({ quotaMonth: opts.quota ?? 100, plan: "free" }),
      },
      billing: { entitlements: async () => ({ features: {} }) },
      ledger: {
        listCategories: async () => [],
        matchMerchantRule: async () => null,
        getMonthTotals: async () => ({}),
        askQueries: () => ({}),
        countActiveFamilies: async () => opts.active ?? 0,
      },
    },
  } as unknown as ModuleContext;
  const facade: AiFacade = await createAiModule().register(app, ctx);
  return { app, facade };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sql = (s: TemplateStringsArray, ...v: any[]) => PromiseLike<unknown>;
async function seed(sql: Sql, familyId: string, feature: string, requests: number, inTok = 0, outTok = 0, errors = 0) {
  await sql`insert into ai.ai_usage (family_id, month, feature, requests, input_tokens, output_tokens, errors)
    values (${familyId}, '2026-01', ${feature}, ${requests}, ${inTok}, ${outTok}, ${errors})`;
}

describe("ai usage (db)", () => {
  it("usage endpoint returns per feature counts", async () => {
    await withTestDb(async ({ db, sql }) => {
      await seed(sql, F1, "parse", 3);
      await seed(sql, F1, "ask", 2);
      await sql`insert into ai.ai_usage_daily (family_id, day, requests) values (${F1}, '2026-01-15', 4)`;
      const { app } = await harness(db, { quota: 100 });
      const res = await app.inject({ method: "GET", url: `/v1/families/${F1}/ai/usage?month=2026-01` });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        month: "2026-01",
        used: 5,
        limit: 100,
        remaining: 95,
        resetsOn: "2026-02-01",
        byFeature: { parse: 3, receipt: 0, ask: 2, summary: 0 },
        dailyUsed: 4,
        dailyLimit: 10,
      });
      const bad = await app.inject({ method: "GET", url: `/v1/families/${F1}/ai/usage?month=nope` });
      expect(bad.statusCode).toBe(400);
    });
  });

  it("viewer can read usage", async () => {
    await withTestDb(async ({ db }) => {
      const { app } = await harness(db, { role: "viewer" });
      const res = await app.inject({ method: "GET", url: `/v1/families/${F1}/ai/usage` });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ month: "2026-01", used: 0, limit: 100 });
    });
  });

  it("near quota lists families at 90 percent and above", async () => {
    await withTestDb(async ({ db, sql }) => {
      await seed(sql, F1, "parse", 90);
      await seed(sql, F2, "parse", 89);
      await seed(sql, F3, "ask", 100);
      const { facade } = await harness(db, { quota: 100 });
      const all = await facade.listFamiliesNearQuota({ threshold: 0.9, limit: 10 });
      expect(all.items).toEqual([
        { familyId: F1, used: 90, limit: 100 },
        { familyId: F3, used: 100, limit: 100 },
      ]);
      expect(all.nextCursor).toBeNull();
      const first = await facade.listFamiliesNearQuota({ limit: 1 });
      expect(first.items.map((i) => i.familyId)).toEqual([F1]);
      const next = await facade.listFamiliesNearQuota({ limit: 1, cursor: first.nextCursor });
      expect(next.items.map((i) => i.familyId)).toEqual([F3]);
    });
  });

  it("cost per active family uses tokens and prices", async () => {
    await withTestDb(async ({ db, sql }) => {
      await seed(sql, F1, "parse", 1, 2_000_000, 500_000);
      await seed(sql, F2, "ask", 1, 1_000_000, 500_000);
      const { facade } = await harness(db, { active: 4, prices: { in: 10, out: 40 } });
      // in: 3M * 10 = 30 BDT; out: 1M * 40 = 40 BDT; total 70; per family 17.5
      expect(await facade.getCostPerActiveFamily("2026-01")).toEqual({
        activeFamilies: 4,
        totalCostBdt: 70,
        perFamilyBdt: 17.5,
      });
      const free = await harness(db, { active: 0 });
      expect(await free.facade.getCostPerActiveFamily("2026-01")).toEqual({
        activeFamilies: 0,
        totalCostBdt: 0,
        perFamilyBdt: 0,
      });
    });
  });

  it("counts errors and fallbacks in a range", async () => {
    await withTestDb(async ({ db, sql }) => {
      await seed(sql, F1, "parse", 1, 0, 0, 2);
      await seed(sql, F1, "ask", 1, 0, 0, 3);
      const { facade } = await harness(db);
      expect(await facade.countAiErrorsAndFallbacks({ fromMonth: "2026-01", toMonth: "2026-01" })).toEqual({
        errors: 5,
        fallbacks: 2,
      });
      expect(await facade.countAiErrorsAndFallbacks({ fromMonth: "2025-01", toMonth: "2025-12" })).toEqual({
        errors: 0,
        fallbacks: 0,
      });
    });
  });

  it("facade types contain no private fields", () => {
    type Keys<T> = T extends readonly (infer U)[]
      ? Keys<U>
      : T extends Date
        ? never
        : T extends object
          ? { [K in keyof T]: K | Keys<T[K]> }[keyof T]
          : never;
    type Resolved<F> = F extends (...a: never[]) => Promise<infer R> ? R : never;
    type Private = (typeof PRIVATE_FIELDS)[number];
    expectTypeOf<Extract<Keys<Resolved<AiFacade["getFamilyAiUsage"]>>, Private>>().toEqualTypeOf<never>();
    expectTypeOf<Extract<Keys<Resolved<AiFacade["listFamiliesNearQuota"]>>, Private>>().toEqualTypeOf<never>();
    expectTypeOf<Extract<Keys<Resolved<AiFacade["getCostPerActiveFamily"]>>, Private>>().toEqualTypeOf<never>();
    expectTypeOf<Extract<Keys<Resolved<AiFacade["countAiErrorsAndFallbacks"]>>, Private>>().toEqualTypeOf<never>();
    expect(PRIVATE_FIELDS).toContain("phone");
  });
});
