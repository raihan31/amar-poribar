import { describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../tests/support/app-test.js";
import { withTestDb, type TestDb } from "../../../../tests/support/db-test.js";

async function setup(db: TestDb, flagOn: boolean) {
  if (flagOn) {
    await db.sql`insert into platform.feature_flags (name, enabled) values ('comms_video_calls', true)
      on conflict (name) do update set enabled = true`;
  }
  const t = await buildTestApp({ ...db, dbLimiter: true });
  return { t, user: await t.login("01712345678") };
}

describe("GET /v1/rtc/ice", () => {
  it("401 without token", async () => {
    await withTestDb(async (db) => {
      const { t } = await setup(db, true);
      const res = await t.app.inject({ url: "/v1/rtc/ice" });
      expect(res.statusCode).toBe(401);
      await t.close();
    });
  });

  it("404 when flag off", async () => {
    await withTestDb(async (db) => {
      const { t, user } = await setup(db, false);
      const res = await t.app.inject({ url: "/v1/rtc/ice", headers: t.as(user) });
      expect(res.statusCode).toBe(404);
      await t.close();
    });
  });

  it("returns no servers without TURN_URLS", async () => {
    await withTestDb(async (db) => {
      const { t, user } = await setup(db, true);
      const res = await t.app.inject({ url: "/v1/rtc/ice", headers: t.as(user) });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toEqual({ iceServers: [], ttlSeconds: 3600 });
      await t.close();
    });
  });

  it("rate limit", async () => {
    await withTestDb(async (db) => {
      const { t, user } = await setup(db, true);
      for (let i = 0; i < 30; i++) {
        const ok = await t.app.inject({ url: "/v1/rtc/ice", headers: t.as(user) });
        expect(ok.statusCode, `request ${i + 1}`).toBe(200);
      }
      const res = await t.app.inject({ url: "/v1/rtc/ice", headers: t.as(user) });
      expect(res.statusCode).toBe(429);
      expect(res.headers["retry-after"]).toBeDefined();
      await t.close();
    });
  });
});
