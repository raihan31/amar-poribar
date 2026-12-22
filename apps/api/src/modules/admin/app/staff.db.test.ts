import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, FIXED_NOW, type TestApp } from "../../../../tests/support/app-test.js";
import { testConfig } from "../../../../tests/support/config.js";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { codeForStep, decryptSecret, stepAt } from "../domain/totp.js";
import { createStaffAuth, staffAuthConfig } from "../index.js";
import type { StaffRole } from "../domain/permissions.js";
import { createStaffAdmin } from "./staff.js";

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

const cfg = () => staffAuthConfig(testConfig());
const authSvc = () => createStaffAuth({ db: db.db, clock: () => FIXED_NOW, ...cfg() });
const post = (url: string, payload: object, headers: Record<string, string> = {}) =>
  t.app.inject({ method: "POST", url, payload, headers });
const REASON = "Quarterly access review";

/** Creates a staff member through the invite flow and logs in; returns headers and id. */
async function staff(role: StaffRole, email: string): Promise<{ h: Record<string, string>; id: string }> {
  const { token } = await authSvc().createInvite({ email, name: role, role });
  const acc = await post("/admin/v1/auth/accept-invite", { token, password: "a fine long passphrase" });
  return { ...(await login(acc.json().challengeId, email)) };
}
async function login(challengeId: string, email: string) {
  const [row] = await db.sql<
    { s: Buffer; id: string }[]
  >`select totp_secret_enc as s, id from admin.staff_users where email = ${email}`;
  const code = codeForStep(decryptSecret(cfg().totpKey, row!.s), stepAt(FIXED_NOW.getTime()));
  const done = await post("/admin/v1/auth/totp", { challengeId, code });
  return { h: { authorization: `Bearer ${done.json<{ token: string }>().token}` }, id: row!.id };
}
const patch = (h: Record<string, string>, id: string, payload: object) =>
  t.app.inject({ method: "PATCH", url: `/admin/v1/staff/${id}`, headers: h, payload });

describe("staff management (T-ADM-11)", () => {
  it("invite email recorded in fake mailer with token link", async () => {
    const owner = await staff("staff_owner", "o1@example.test");
    const res = await post(
      "/admin/v1/staff/invites",
      { email: "New.Person@example.test", role: "support", reason: REASON },
      owner.h,
    );
    expect(res.statusCode).toBe(201);
    const body = res.json<{ inviteId: string; expiresAt: string }>();
    expect(Object.keys(body).sort()).toEqual(["expiresAt", "inviteId"]);
    expect(new Date(body.expiresAt).getTime() - FIXED_NOW.getTime()).toBe(7 * 24 * 3_600_000);
    const mail = t.fakes.mailer.last()!;
    expect(mail.to).toBe("new.person@example.test");
    const token = /accept-invite\?token=([\w-]+)/.exec(mail.text)?.[1];
    expect(token).toBeTruthy();
    // the emailed token really works
    const acc = await post("/admin/v1/auth/accept-invite", { token, password: "a fine long passphrase" });
    expect(acc.statusCode).toBe(200);
    const [audit] = await db.sql<{ reason: string; details: object }[]>`
      select reason, details from admin.audit_log where action = 'staff.invite'`;
    expect(audit!.reason).toBe(REASON);
    expect(JSON.stringify(audit!.details)).not.toContain(token!);
  });

  it("token hashed in db", async () => {
    const owner = await staff("staff_owner", "o2@example.test");
    await post("/admin/v1/staff/invites", { email: "hash@example.test", role: "read_only", reason: REASON }, owner.h);
    const token = /token=([\w-]+)/.exec(t.fakes.mailer.last()!.text)![1]!;
    const [row] = await db.sql<{ token_hash: string }[]>`
      select token_hash from admin.staff_invites where email = 'hash@example.test'`;
    expect(row!.token_hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(row!.token_hash).not.toContain(token);
  });

  it("list shows statuses and matrix", async () => {
    const owner = await staff("staff_owner", "o3@example.test");
    await post("/admin/v1/staff/invites", { email: "pending@example.test", role: "support", reason: REASON }, owner.h);
    const res = await t.app.inject({ method: "GET", url: "/admin/v1/staff", headers: owner.h });
    expect(res.statusCode).toBe(200);
    const { items, matrix } = res.json<{
      items: { email: string; status: string; totpEnabled: boolean }[];
      matrix: { permission: string }[];
    }>();
    expect(items.find((i) => i.email === "pending@example.test")?.status).toBe("invited");
    expect(items.find((i) => i.email === "o3@example.test")).toMatchObject({ status: "active", totpEnabled: true });
    expect(matrix.map((m) => m.permission)).toContain("staff.manage");
  });

  it("support cannot manage 403", async () => {
    const support = await staff("support", "s1@example.test");
    expect((await t.app.inject({ method: "GET", url: "/admin/v1/staff", headers: support.h })).statusCode).toBe(403);
    const inv = await post(
      "/admin/v1/staff/invites",
      { email: "x@example.test", role: "support", reason: REASON },
      support.h,
    );
    expect(inv.statusCode).toBe(403);
    expect((await patch(support.h, support.id, { disabled: true, reason: REASON })).statusCode).toBe(403);
  });

  it("cannot demote last owner", async () => {
    const owner = await staff("staff_owner", "o4@example.test");
    // Every other owner is disabled, so `o4` is the only active one; a third party (service call) tries to demote it.
    await db.sql`update admin.staff_users set disabled_at = now() where role = 'staff_owner' and email <> 'o4@example.test'`;
    const svc = createStaffAdmin({
      db: db.db,
      clock: () => FIXED_NOW,
      auth: authSvc(),
      mailer: t.fakes.mailer,
      adminUrl: "http://x",
    });
    const stranger = "00000000-0000-4000-8000-000000000001";
    await expect(svc.update(stranger, owner.id, { role: "support", reason: REASON })).rejects.toMatchObject({
      status: 409,
      code: "last_owner",
    });
    await expect(svc.update(stranger, owner.id, { disabled: true, reason: REASON })).rejects.toMatchObject({
      code: "last_owner",
    });
    // with a second owner the demotion is allowed
    const other = await staff("staff_owner", "o5@example.test");
    const ok = await patch(other.h, owner.id, { role: "support", reason: REASON });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ role: "support" });
    const [a] = await db.sql<{ reason: string }[]>`select reason from admin.audit_log where action = 'staff.update'`;
    expect(a!.reason).toBe(REASON);
  });

  it("cannot disable self", async () => {
    const owner = await staff("staff_owner", "o6@example.test");
    const res = await patch(owner.h, owner.id, { disabled: true, reason: REASON });
    expect(res.statusCode).toBe(409);
    expect((await patch(owner.h, owner.id, { role: "read_only", reason: REASON })).statusCode).toBe(409);
    const short = await patch(owner.h, owner.id, { disabled: true, reason: "short" });
    expect(short.statusCode).toBe(400);
  });

  it("disable revokes sessions", async () => {
    const owner = await staff("staff_owner", "o7@example.test");
    const victim = await staff("support", "v1@example.test");
    expect((await t.app.inject({ method: "GET", url: "/admin/v1/me", headers: victim.h })).statusCode).toBe(200);
    const res = await patch(owner.h, victim.id, { disabled: true, reason: REASON });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "disabled" });
    expect((await t.app.inject({ method: "GET", url: "/admin/v1/me", headers: victim.h })).statusCode).toBe(401);
    const [{ n } = { n: -1 }] = await db.sql<{ n: number }[]>`
      select count(*)::int as n from admin.staff_sessions where staff_id = ${victim.id} and revoked_at is null`;
    expect(n).toBe(0);
    const list = await t.app.inject({ method: "GET", url: "/admin/v1/staff", headers: owner.h });
    expect(list.json<{ items: { id: string; status: string }[] }>().items.find((i) => i.id === victim.id)?.status).toBe(
      "disabled",
    );
  });

  it("reset totp forces setup", async () => {
    const owner = await staff("staff_owner", "o8@example.test");
    const victim = await staff("support", "v2@example.test");
    const res = await post(`/admin/v1/staff/${victim.id}/reset-totp`, { reason: REASON }, owner.h);
    expect(res.statusCode).toBe(204);
    const login1 = await post("/admin/v1/auth/login", {
      email: "v2@example.test",
      password: "a fine long passphrase",
    });
    expect(login1.json()).toMatchObject({ totpSetupRequired: true });
    expect((await post(`/admin/v1/staff/${victim.id}/reset-totp`, { reason: "short" }, owner.h)).statusCode).toBe(400);
    const [a] = await db.sql<
      { reason: string }[]
    >`select reason from admin.audit_log where action = 'staff.reset_totp'`;
    expect(a!.reason).toBe(REASON);
  });

  it("unlock clears a lock", async () => {
    const owner = await staff("staff_owner", "o9@example.test");
    const victim = await staff("read_only", "v3@example.test");
    await db.sql`update admin.staff_users set locked_until = ${new Date(FIXED_NOW.getTime() + 600_000).toISOString()}::timestamptz, failed_attempts = 5 where id = ${victim.id}`;
    const list = await t.app.inject({ method: "GET", url: "/admin/v1/staff", headers: owner.h });
    expect(list.json<{ items: { id: string; status: string }[] }>().items.find((i) => i.id === victim.id)?.status).toBe(
      "locked",
    );
    expect((await post(`/admin/v1/staff/${victim.id}/unlock`, { reason: REASON }, owner.h)).statusCode).toBe(204);
    const [row] = await db.sql<{ l: Date | null; f: number }[]>`
      select locked_until as l, failed_attempts as f from admin.staff_users where id = ${victim.id}`;
    expect(row).toEqual({ l: null, f: 0 });
    const [a] = await db.sql<
      { n: number }[]
    >`select count(*)::int as n from admin.audit_log where action = 'staff.unlock'`;
    expect(a!.n).toBe(1);
  });

  it("expired invite rejected", async () => {
    const owner = await staff("staff_owner", "o10@example.test");
    await post("/admin/v1/staff/invites", { email: "late@example.test", role: "support", reason: REASON }, owner.h);
    const token = /token=([\w-]+)/.exec(t.fakes.mailer.last()!.text)![1]!;
    await db.sql`update admin.staff_invites set expires_at = ${new Date(FIXED_NOW.getTime() - 1000).toISOString()}::timestamptz where email = 'late@example.test'`;
    const acc = await post("/admin/v1/auth/accept-invite", { token, password: "a fine long passphrase" });
    expect(acc.statusCode).toBe(404);
  });
});
