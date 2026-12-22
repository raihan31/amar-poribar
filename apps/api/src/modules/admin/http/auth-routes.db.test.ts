import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, type TestApp } from "../../../../tests/support/app-test.js";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { createStaffAuth, staffAuthConfig } from "../index.js";
import { testConfig } from "../../../../tests/support/config.js";
import { codeForStep, decryptSecret, stepAt } from "../domain/totp.js";

let db: OwnedTestDb;
let t: TestApp;
beforeAll(async () => {
  db = await createTestDb();
  t = await buildTestApp({ db: db.db, sql: db.sql });
});
afterAll(async () => {
  await t.close();
  await db.drop();
});

describe("staff auth routes", () => {
  it("invite, setup, login, me, logout, reset-totp", async () => {
    const cfg = staffAuthConfig(testConfig());
    const auth = createStaffAuth({ db: db.db, clock: () => new Date("2026-01-15T06:00:00.000Z"), ...cfg });
    const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
      t.app.inject({ method: "POST", url, payload: payload as object, headers });

    const { token } = await auth.createInvite({ email: "boss@example.test", name: "Boss", role: "staff_owner" });
    const bad = await post("/admin/v1/auth/accept-invite", { token, password: "short" });
    expect(bad.statusCode).toBe(400);
    const acc = await post("/admin/v1/auth/accept-invite", { token, password: "a fine long passphrase" });
    expect(acc.statusCode).toBe(200);
    expect(acc.json()).toMatchObject({ totpSetupRequired: true });

    const [row] = await db.sql<{ s: Buffer }[]>`select totp_secret_enc as s from admin.staff_users`;
    const secret = decryptSecret(cfg.totpKey, row!.s);
    const code = codeForStep(secret, stepAt(Date.parse("2026-01-15T06:00:00.000Z")));
    const done = await post("/admin/v1/auth/totp", { challengeId: acc.json().challengeId, code });
    expect(done.statusCode).toBe(200);
    const { token: jwt, expiresAt } = done.json<{ token: string; expiresAt: string }>();
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.parse("2026-01-15T06:00:00.000Z"));
    const h = { authorization: `Bearer ${jwt}` };

    const me = await t.app.inject({ method: "GET", url: "/admin/v1/me", headers: h });
    expect(me.json()).toMatchObject({ name: "Boss", role: "staff_owner" });
    expect(me.json().permissions).toContain("families.delete");

    const login = await post("/admin/v1/auth/login", {
      email: "BOSS@example.test",
      password: "a fine long passphrase",
    });
    expect(login.json()).toMatchObject({ totpRequired: true });
    const wrong = await post("/admin/v1/auth/login", { email: "boss@example.test", password: "nope nope nope nope" });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error.code).toBe("invalid_credentials");
    const actions = await db.sql<{ action: string }[]>`select action from admin.audit_log order by id`;
    expect(actions.map((a) => a.action)).toEqual(["staff.login", "staff.login_failed"]);

    expect((await t.app.inject({ method: "GET", url: "/admin/v1/me" })).statusCode).toBe(401);
    // A family token is not a staff token.
    const family = await t.login("+8801711111111");
    expect((await t.app.inject({ method: "GET", url: "/admin/v1/me", headers: t.as(family) })).statusCode).toBe(401);

    const staffId = me.json().id as string;
    expect(
      (await post(`/admin/v1/staff/${staffId}/reset-totp`, { reason: "Lost the phone with the authenticator" }, h))
        .statusCode,
    ).toBe(204);
    expect((await t.app.inject({ method: "GET", url: "/admin/v1/me", headers: h })).statusCode).toBe(401);
  });
});
