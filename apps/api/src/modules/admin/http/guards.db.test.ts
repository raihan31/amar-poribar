import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Fastify from "fastify";
import { buildTestApp, type TestApp } from "../../../../tests/support/app-test.js";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { testConfig } from "../../../../tests/support/config.js";
import { registerErrorHandler } from "../../../platform/errors.js";
import { createStaffAuth, staffAuthConfig } from "../index.js";
import { signStaffToken, verifyStaffToken } from "../domain/staff-token.js";
import { createGuards } from "./guards.js";

const T0 = Date.parse("2026-01-15T06:00:00.000Z");
const MIN = 60_000;
let now = T0;
const clock = () => new Date(now);

let db: OwnedTestDb;
let t: TestApp;
const cfg = staffAuthConfig(testConfig());

async function makeStaff(role: string, email: string) {
  const [u] = await db.sql<{ id: string }[]>`
    insert into admin.staff_users (email, name, role, password_hash) values (${email}, ${email}, ${role}, 'x') returning id`;
  return u!.id;
}
async function makeSession(staffId: string, role: string, at = now) {
  const [s] = await db.sql<{ id: string }[]>`
    insert into admin.staff_sessions (staff_id, created_at, last_seen_at, absolute_expires_at)
    values (${staffId}, ${new Date(at).toISOString()}::timestamptz, ${new Date(at).toISOString()}::timestamptz, ${new Date(at + 8 * 60 * MIN).toISOString()}::timestamptz) returning id`;
  return signStaffToken(cfg.jwtSecret, { sub: staffId, sid: s!.id, role }, at).token;
}
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

beforeAll(async () => {
  db = await createTestDb();
  t = await buildTestApp({ db: db.db, sql: db.sql, clock });
});
afterAll(async () => {
  await t.close();
  await db.drop();
});

describe("staff guards", () => {
  it("family token on admin route 401", async () => {
    const family = await t.login("+8801711111111");
    const res = await t.app.inject({ method: "GET", url: "/admin/v1/me", headers: t.as(family) });
    expect(res.statusCode).toBe(401);
  });

  it("staff token on /v1 route 401", async () => {
    const id = await makeStaff("staff_owner", "o1@example.test");
    const token = await makeSession(id, "staff_owner");
    const res = await t.app.inject({ method: "GET", url: "/v1/me", headers: bearer(token) });
    expect(res.statusCode).toBe(401);
  });

  it("staff token signed with the family secret and aud admin is still rejected by family auth", async () => {
    const family = await t.login("+8801722222222");
    const forged = t.app.jwt.sign({ sub: "x", sid: "y", typ: "access", aud: "admin" } as never);
    expect(forged).toBeTruthy();
    const res = await t.app.inject({ method: "GET", url: "/v1/me", headers: bearer(forged) });
    expect(res.statusCode).toBe(401);
    expect(family.accessToken).toBeTruthy();
  });

  it("idle timeout 30m (fake clock)", async () => {
    now = T0;
    const id = await makeStaff("support", "idle@example.test");
    const token = await makeSession(id, "support");
    now = T0 + 29 * MIN;
    expect((await t.app.inject({ method: "GET", url: "/admin/v1/me", headers: bearer(token) })).statusCode).toBe(200);
    // that request refreshed last_seen_at to T0+29m; 31 more minutes idle expires the session
    now = T0 + 29 * MIN + 31 * MIN;
    const res = await t.app.inject({ method: "GET", url: "/admin/v1/me", headers: bearer(token) });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("session_expired");
  });

  it("absolute 8h", async () => {
    now = T0;
    const id = await makeStaff("support", "abs@example.test");
    let token = await makeSession(id, "support");
    // keep the session active with a request every 20 minutes for 8 hours
    for (let m = 20; m <= 7 * 60 + 40; m += 20) {
      now = T0 + m * MIN;
      const res = await t.app.inject({ method: "GET", url: "/admin/v1/me", headers: bearer(token) });
      expect(res.statusCode).toBe(200);
      token = (res.headers["x-staff-token"] as string | undefined) ?? token;
    }
    now = T0 + 8 * 60 * MIN + MIN;
    const res = await t.app.inject({ method: "GET", url: "/admin/v1/me", headers: bearer(token) });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("session_expired");
  });

  it("sliding refresh header", async () => {
    now = T0;
    const id = await makeStaff("read_only", "slide@example.test");
    const token = await makeSession(id, "read_only");
    now = T0 + 4 * MIN;
    const early = await t.app.inject({ method: "GET", url: "/admin/v1/me", headers: bearer(token) });
    expect(early.statusCode).toBe(200);
    expect(early.headers["x-staff-token"]).toBeUndefined();
    now = T0 + 6 * MIN;
    const late = await t.app.inject({ method: "GET", url: "/admin/v1/me", headers: bearer(token) });
    expect(late.statusCode).toBe(200);
    const fresh = late.headers["x-staff-token"] as string;
    expect(fresh).toBeTruthy();
    const claims = verifyStaffToken(cfg.jwtSecret, fresh, now)!;
    expect(claims).toMatchObject({ sub: id, aud: "admin", iss: "amar-poribar", role: "read_only" });
    expect(claims.exp * 1000).toBe(now + 30 * MIN);
    const [row] = await db.sql<
      { t: Date }[]
    >`select last_seen_at as t from admin.staff_sessions where staff_id = ${id}`;
    expect(new Date(row!.t as unknown as string).getTime()).toBe(now);
    expect((await t.app.inject({ method: "GET", url: "/admin/v1/me", headers: bearer(fresh) })).statusCode).toBe(200);
  });

  it("read_only cannot suspend 403 and audited", async () => {
    now = T0;
    const auth = createStaffAuth({ db: db.db, clock, ...cfg });
    const guards = createGuards({ auth, db: db.db, clock });
    const app = Fastify();
    registerErrorHandler(app);
    app.post(
      "/admin/v1/families/:id/suspend",
      { preHandler: guards.requirePermission("families.suspend") },
      async () => ({
        ok: true,
      }),
    );
    app.get("/admin/v1/owner-only", { preHandler: guards.requireStaff("staff_owner") }, async () => ({ ok: true }));
    await app.ready();

    const ro = await makeStaff("read_only", "ro@example.test");
    const roToken = await makeSession(ro, "read_only");
    const denied = await app.inject({
      method: "POST",
      url: "/admin/v1/families/abc/suspend",
      headers: bearer(roToken),
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe("forbidden");
    const rows = await db.sql<{ action: string; staff_id: string; details: { permission: string } }[]>`
      select action, staff_id, details from admin.audit_log where staff_id = ${ro}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "auth.denied", details: { permission: "families.suspend" } });
    expect(
      (await app.inject({ method: "GET", url: "/admin/v1/owner-only", headers: bearer(roToken) })).statusCode,
    ).toBe(403);

    const sup = await makeStaff("support", "sup@example.test");
    const supToken = await makeSession(sup, "support");
    const ok = await app.inject({ method: "POST", url: "/admin/v1/families/abc/suspend", headers: bearer(supToken) });
    expect(ok.statusCode).toBe(200);
    expect(
      (await app.inject({ method: "GET", url: "/admin/v1/owner-only", headers: bearer(supToken) })).statusCode,
    ).toBe(403);
    await app.close();
  });
});
