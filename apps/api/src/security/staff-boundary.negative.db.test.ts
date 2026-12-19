import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import {
  adminOperations,
  crawl,
  leaksIn,
  missingFixtures,
  missingMessage,
  type LeakRules,
  type OpenApiDoc,
  type RouteMap,
} from "../modules/admin/test-helpers/crawler.js";

/**
 * Negative tests for the staff boundary crawler (T-ADM-13): a deliberately leaking route and a route
 * without a fixture must both be detected. Passing here means the detection works.
 */

const NOTE = "SENTINEL_NOTE_1_7f3a";
const PHONE = "+8801700000001";
const rules: LeakRules = { sentinels: [NOTE], phones: [PHONE] };

const doc: OpenApiDoc = {
  paths: {
    "/admin/v1/clean": { get: {} },
    "/admin/v1/leak-note": { get: {} },
    "/admin/v1/leak-phone": { get: {} },
    "/admin/v1/leak-header": { get: {} },
    "/admin/v1/leak-csv.csv": { get: {} },
    "/admin/v1/new-route": { get: {} },
    "/v1/not-admin": { get: {} },
  },
};

async function leakingApp() {
  const app = Fastify();
  app.get("/admin/v1/clean", () => ({ phone: "•••123", name: "ok" }));
  app.get("/admin/v1/leak-note", () => ({ rows: [{ note: NOTE }] }));
  app.get("/admin/v1/leak-phone", () => ({ owner: "call 01711223344 now" }));
  app.get("/admin/v1/leak-header", (_req, reply) => reply.header("x-debug", NOTE).send({}));
  app.get("/admin/v1/leak-csv.csv", (_req, reply) => reply.type("text/csv").send(`name,phone\nA,${PHONE}\n`));
  app.get("/admin/v1/new-route", () => ({}));
  await app.ready();
  return app;
}

const map: RouteMap<null> = Object.fromEntries(
  ["clean", "leak-note", "leak-phone", "leak-header", "leak-csv.csv"].map((p) => [`GET /admin/v1/${p}`, () => ({})]),
);

describe("staff boundary crawler detects leaks", () => {
  it("only operations under /admin/v1 are listed", () => {
    expect(adminOperations(doc).map((o) => o.key)).not.toContain("GET /v1/not-admin");
  });

  it("fails for a route without a fixture, naming the route", () => {
    const missing = missingFixtures(adminOperations(doc), map);
    expect(missing).toEqual(["GET /admin/v1/new-route"]);
    expect(missingMessage(missing)).toContain("GET /admin/v1/new-route");
  });

  it("flags a leaking note, phone, header and CSV but not a clean route", async () => {
    const app = await leakingApp();
    try {
      const ops = adminOperations(doc).filter((o) => o.key in map);
      const obs = await crawl({ app, ops, map, ctx: null, tokens: { staff_owner: "t" } });
      const leaks = leaksIn(obs, rules);
      expect(leaks.some((l) => l.includes("/admin/v1/leak-note") && l.includes(NOTE))).toBe(true);
      expect(leaks.some((l) => l.includes("/admin/v1/leak-phone"))).toBe(true);
      expect(leaks.some((l) => l.includes("/admin/v1/leak-header"))).toBe(true);
      expect(leaks.some((l) => l.includes("/admin/v1/leak-csv.csv"))).toBe(true);
      expect(leaks.some((l) => l.includes("GET /admin/v1/clean"))).toBe(false);
    } finally {
      await app.close();
    }
  });
});
