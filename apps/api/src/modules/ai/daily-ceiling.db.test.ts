import Fastify, { type LightMyRequestResponse } from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { describe, expect, it } from "vitest";
import { withTestDb } from "../../../tests/support/db-test.js";
import { registerErrorHandler } from "../../platform/errors.js";
import type { ModuleContext } from "../../platform/module.js";
import { dailyCeiling, nextDhakaMidnight } from "./app/daily-ceiling.js";
import { createAiModule, type AiClient, type AiFacade } from "./index.js";

const FAMILY = "11111111-1111-4111-8111-111111111111";
// 12:00 in Dhaka on 2026-01-15
const NOW = new Date("2026-01-15T06:00:00.000Z");

const reply = {
  parsed_output: {
    drafts: [
      {
        type: "expense",
        amountTaka: 120,
        feeTaka: 0,
        date: "2026-01-15",
        categoryKey: null,
        accountType: null,
        note: "rickshaw",
        counterparty: null,
        confidence: 0.9,
      },
    ],
  },
  stop_reason: "end_turn",
  content: [],
  usage: { input_tokens: 1, output_tokens: 1 },
};

interface Harness {
  app: ReturnType<typeof Fastify>;
  clock: { now: Date };
  calls: { count: number };
  facade: AiFacade;
  metricHits: { count: number };
  parse(): Promise<LightMyRequestResponse>;
  ask(): Promise<LightMyRequestResponse>;
}

async function harness(db: ModuleContext["db"], quota: number): Promise<Harness> {
  const calls = { count: 0 };
  const metricHits = { count: 0 };
  const client = {
    beta: {
      messages: {
        parse: async () => {
          calls.count++;
          return reply;
        },
      },
    },
  } as unknown as AiClient;
  const clock = { now: NOW };
  const app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandler(app);
  app.decorate("authenticate", async (req: { user?: unknown }) => {
    req.user = { sub: "u1" };
  });
  const ctx = {
    db,
    config: { metrics: { aiCeilingHit: () => metricHits.count++ } },
    clock: () => clock.now,
    jobs: { register() {} },
    flags: { isOn: async () => false },
    facades: {
      families: {
        requireRole: async () => ({ role: "owner", family: { id: "f", name: "f", role: "owner" } }),
        getAiQuota: async () => ({ quotaMonth: quota, plan: "free" }),
      },
      billing: { entitlements: async () => ({ features: {} }) },
      ledger: {
        listCategories: async () => [],
        matchMerchantRule: async () => null,
        getMonthTotals: async () => ({}),
        askQueries: () => ({}),
      },
    },
  } as unknown as ModuleContext;
  const facade = await createAiModule({ client }).register(app, ctx);
  return {
    app,
    clock,
    calls,
    facade,
    metricHits,
    parse: () =>
      app.inject({
        method: "POST",
        url: `/v1/families/${FAMILY}/ai/parse`,
        payload: { text: "rickshaw er bhara kintu keu jane na", now: clock.now.toISOString() },
      }),
    ask: () =>
      app.inject({
        method: "POST",
        url: `/v1/families/${FAMILY}/ai/ask`,
        payload: { question: "How much did we spend?" },
      }),
  };
}

type Sql = (s: TemplateStringsArray, ...v: unknown[]) => Promise<{ requests: number }[]>;
const monthly = async (sql: Sql) =>
  (await sql`select coalesce(sum(requests), 0)::int as requests from ai.ai_usage where family_id = ${FAMILY}`)[0]!
    .requests;
const daily = async (sql: Sql) =>
  (await sql`select coalesce(sum(requests), 0)::int as requests from ai.ai_usage_daily where family_id = ${FAMILY}`)[0]!
    .requests;

describe("daily ceiling (db)", () => {
  it("ceiling formula for 100 and 1000", () => {
    expect(dailyCeiling(100)).toBe(10);
    expect(dailyCeiling(1000)).toBe(100);
    expect(dailyCeiling(0)).toBe(5);
    expect(dailyCeiling(10)).toBe(5);
  });

  it("eleventh call in a day is denied on the Free plan", async () => {
    await withTestDb(async ({ db }) => {
      const h = await harness(db, 100);
      for (let i = 0; i < 10; i++) {
        const res = await h.parse();
        expect(res.json()).toMatchObject({ usedAi: true });
      }
      // Parse degrades like monthly exhaustion.
      const eleventh = await h.parse();
      expect(eleventh.statusCode).toBe(200);
      expect(eleventh.json()).toMatchObject({ usedAi: false, quotaExhausted: true });
      expect(h.calls.count).toBe(10);
      const ask = await h.ask();
      expect(ask.statusCode).toBe(429);
      expect(ask.json().error).toMatchObject({
        code: "ai_daily_limit",
        details: { limit: 10, resetsAt: "2026-01-15T18:00:00.000Z" },
      });
      // The next Dhaka day starts afresh.
      h.clock.now = new Date("2026-01-15T18:00:01.000Z");
      expect((await h.parse()).json()).toMatchObject({ usedAi: true });
      await h.app.close();
    });
  });

  it("daily and monthly reservations roll back together", async () => {
    await withTestDb(async ({ db, sql }) => {
      const dailyDenied = await harness(db, 100);
      for (let i = 0; i < 11; i++) await dailyDenied.parse();
      expect(await monthly(sql as unknown as Sql)).toBe(10);
      expect(await daily(sql as unknown as Sql)).toBe(10);
      await sql`delete from ai.ai_usage`;
      await sql`delete from ai.ai_usage_daily`;
      await dailyDenied.app.close();

      // Quota 3 has a ceiling of 5, so the monthly limit denies first and the daily count must not move.
      const monthlyDenied = await harness(db, 3);
      for (let i = 0; i < 4; i++) await monthlyDenied.parse();
      expect(await monthly(sql as unknown as Sql)).toBe(3);
      expect(await daily(sql as unknown as Sql)).toBe(3);
      await monthlyDenied.app.close();
    });
  });

  it("resetsAt is the next Dhaka midnight", () => {
    expect(nextDhakaMidnight(new Date("2026-01-15T06:00:00.000Z"))).toBe("2026-01-15T18:00:00.000Z");
    // 23:30 Dhaka is still the same day; 00:30 Dhaka is the next.
    expect(nextDhakaMidnight(new Date("2026-01-15T17:30:00.000Z"))).toBe("2026-01-15T18:00:00.000Z");
    expect(nextDhakaMidnight(new Date("2026-01-15T18:30:00.000Z"))).toBe("2026-01-16T18:00:00.000Z");
    expect(nextDhakaMidnight(new Date("2026-12-31T20:00:00.000Z"))).toBe("2027-01-01T18:00:00.000Z");
  });

  it("ceiling hit increments the counter", async () => {
    await withTestDb(async ({ db }) => {
      const h = await harness(db, 100);
      expect(h.facade.countCeilingHitsToday()).toBe(0);
      for (let i = 0; i < 12; i++) await h.parse();
      expect(h.facade.countCeilingHitsToday()).toBe(2);
      expect(h.metricHits.count).toBe(2);
      h.clock.now = new Date("2026-01-16T06:00:00.000Z");
      expect(h.facade.countCeilingHitsToday()).toBe(0);
      await h.app.close();
    });
  });
});
