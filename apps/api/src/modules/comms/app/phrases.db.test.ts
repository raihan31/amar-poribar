import Fastify from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { describe, expect, it } from "vitest";
import { withTestDb } from "../../../../tests/support/db-test.js";
import type { Db } from "../../../platform/db.js";
import { registerErrorHandler } from "../../../platform/errors.js";
import { phraseRoutes } from "../http/phrase-routes.js";
import { getPhrase, listActivePhrases } from "./phrases.js";

const SEEDED = [
  ["come_eat", "খেতে আসুন", "Come and eat"],
  ["call_me", "ফোন করুন", "Please call"],
  ["come_home", "বাড়ি আসুন", "Come home"],
  ["log_expense", "খরচ লিখুন", "Log your spending"],
  ["take_medicine", "ওষুধ খান", "Take your medicine"],
  ["just_calling", "শুধু ডাকছি", "Just thinking of you"],
  ["budget_over", "বাজেট শেষ", "Budget is over"],
] as const;

/** The phrase routes alone, behind a pass-through `authenticate` (the module wiring lives in comms/index.ts). */
async function build(db: Db) {
  const app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandler(app);
  app.decorate("authenticate", async () => {});
  phraseRoutes(app, { db });
  await app.ready();
  return app;
}

describe("nudge phrase catalogue (db)", () => {
  it("seeded seven phrases", async () => {
    await withTestDb(async ({ db }) => {
      const rows = await listActivePhrases(db);
      expect(rows.map((r) => [r.id, r.textBn, r.textEn])).toEqual(SEEDED.map((s) => [...s]));
      expect(await getPhrase(db, "budget_over")).toEqual({
        id: "budget_over",
        textBn: "বাজেট শেষ",
        textEn: "Budget is over",
      });
      expect(await getPhrase(db, "nope")).toBeNull();
    });
  });

  it("ordered", async () => {
    await withTestDb(async ({ db, sql }) => {
      await sql`update comms.nudge_phrases set sort = 0 where id = 'budget_over'`;
      const app = await build(db);
      for (const locale of ["bn", "en"] as const) {
        const res = await app.inject({ method: "GET", url: `/v1/nudge-phrases?locale=${locale}` });
        expect(res.statusCode).toBe(200);
        expect(res.headers["cache-control"]).toBe("private, max-age=3600");
        const items = res.json<{ items: { id: string; text: string; textBn: string; textEn: string }[] }>().items;
        expect(items.map((i) => i.id)).toEqual([
          "budget_over",
          "come_eat",
          "call_me",
          "come_home",
          "log_expense",
          "take_medicine",
          "just_calling",
        ]);
        expect(items[1]).toEqual({
          id: "come_eat",
          text: locale === "bn" ? "খেতে আসুন" : "Come and eat",
          textBn: "খেতে আসুন",
          textEn: "Come and eat",
        });
      }
      // Bangla is the default locale.
      const def = await app.inject({ method: "GET", url: "/v1/nudge-phrases" });
      expect(def.json().items[0].text).toBe("বাজেট শেষ");
      const bad = await app.inject({ method: "GET", url: "/v1/nudge-phrases?locale=fr" });
      expect(bad.statusCode).toBe(400);
      await app.close();
    });
  });

  it("ETag 304", async () => {
    await withTestDb(async ({ db, sql }) => {
      const app = await build(db);
      const first = await app.inject({ method: "GET", url: "/v1/nudge-phrases?locale=bn" });
      const etag = first.headers.etag;
      expect(typeof etag).toBe("string");
      const again = await app.inject({
        method: "GET",
        url: "/v1/nudge-phrases?locale=bn",
        headers: { "if-none-match": String(etag) },
      });
      expect(again.statusCode).toBe(304);
      expect(again.body).toBe("");
      expect(again.headers.etag).toBe(etag);
      // The English list is a different representation.
      const en = await app.inject({ method: "GET", url: "/v1/nudge-phrases?locale=en" });
      expect(en.headers.etag).not.toBe(etag);
      // A wording change on the server invalidates the cached copy.
      await sql`update comms.nudge_phrases set text_bn = 'খেতে এসো' where id = 'come_eat'`;
      const changed = await app.inject({
        method: "GET",
        url: "/v1/nudge-phrases?locale=bn",
        headers: { "if-none-match": String(etag) },
      });
      expect(changed.statusCode).toBe(200);
      expect(changed.headers.etag).not.toBe(etag);
      await app.close();
    });
  });

  it("inactive hidden", async () => {
    await withTestDb(async ({ db, sql }) => {
      await sql`update comms.nudge_phrases set active = false where id = 'take_medicine'`;
      const app = await build(db);
      const res = await app.inject({ method: "GET", url: "/v1/nudge-phrases?locale=en" });
      const ids = res.json<{ items: { id: string }[] }>().items.map((i) => i.id);
      expect(ids).toHaveLength(6);
      expect(ids).not.toContain("take_medicine");
      expect(await getPhrase(db, "take_medicine")).toBeNull();
      await app.close();
    });
  });
});
