import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { HttpError } from "../../../platform/errors.js";
import { codeForStep, decryptSecret, stepAt } from "../domain/totp.js";
import { createStaffAuth, type LoginResult, type StaffAuth } from "./staff-auth.js";

const PASSWORD = "a fine long passphrase";
const KEY = Buffer.alloc(32, 9);

let db: OwnedTestDb;
let now = new Date("2026-03-01T10:00:00.000Z");
let auth: StaffAuth;
let n = 0;

beforeAll(async () => {
  db = await createTestDb();
  auth = createStaffAuth({ db: db.db, clock: () => now, jwtSecret: "s".repeat(40), totpKey: KEY });
});
afterAll(async () => {
  await db.drop();
});

const errCode = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, code: e.code, details: e.details };
    throw e;
  }
  return null;
};

async function secretOf(email: string): Promise<string> {
  const [row] = await db.sql<
    { s: Buffer }[]
  >`select totp_secret_enc as s from admin.staff_users where email = ${email}`;
  return decryptSecret(KEY, row!.s);
}

/** Creates an owner through the invite flow and finishes TOTP setup; returns the email. */
async function enrolled(): Promise<{ email: string; secret: string }> {
  const email = `owner${++n}@example.test`;
  const { token } = await auth.createInvite({ email, name: "Owner", role: "staff_owner" });
  const setup = (await auth.acceptInvite(token, PASSWORD)) as Extract<LoginResult, { totpSetupRequired: true }>;
  expect(setup.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
  const secret = await secretOf(email);
  await auth.verifyCode(setup.challengeId, codeForStep(secret, stepAt(now.getTime())), {});
  return { email, secret };
}

describe("staff auth", () => {
  it("login without totp not allowed", async () => {
    const { email } = await enrolled();
    now = new Date(now.getTime() + 60_000);
    const res = await auth.login(email, PASSWORD);
    expect(res).toMatchObject({ totpRequired: true });
    expect(res).not.toHaveProperty("token");
    expect(await errCode(auth.verifyCode(res.challengeId, "000000", {}))).toMatchObject({ code: "invalid_code" });
    expect(await errCode(auth.verifyCode("00000000-0000-4000-8000-000000000000", "123456", {}))).toMatchObject({
      status: 401,
      code: "invalid_code",
    });
  });

  it("full flow returns a staff token and a working session", async () => {
    const { email, secret } = await enrolled();
    now = new Date(now.getTime() + 60_000);
    const res = await auth.login(email, PASSWORD);
    const out = await auth.verifyCode(res.challengeId, codeForStep(secret, stepAt(now.getTime())), {});
    expect(out.expiresAt.getTime()).toBe(now.getTime() + 30 * 60_000);
    const p = await auth.authenticate(out.token);
    expect(p?.role).toBe("staff_owner");
    expect((await auth.me(p!.staffId)).permissions).toContain("staff.manage");
    await auth.logout(p!.sessionId);
    expect(await auth.authenticate(out.token)).toBeNull();
  });

  it("5 wrong attempts lock for 15 minutes (fake clock)", async () => {
    const { email } = await enrolled();
    for (let i = 0; i < 5; i++) {
      expect(await errCode(auth.login(email, "wrong password here"))).toMatchObject({ code: "invalid_credentials" });
    }
    const locked = await errCode(auth.login(email, PASSWORD));
    expect(locked).toMatchObject({ status: 423, code: "account_locked" });
    expect(locked!.details!.retryAfterSeconds).toBe(900);
    now = new Date(now.getTime() + 14 * 60_000);
    expect(await errCode(auth.login(email, PASSWORD))).toMatchObject({ status: 423 });
  });

  it("lock expires", async () => {
    const { email } = await enrolled();
    for (let i = 0; i < 5; i++) await errCode(auth.login(email, "wrong password here"));
    expect(await errCode(auth.login(email, PASSWORD))).toMatchObject({ status: 423 });
    now = new Date(now.getTime() + 15 * 60_000 + 1000);
    expect(await auth.login(email, PASSWORD)).toMatchObject({ totpRequired: true });
    // A fresh count starts after the lock: one failure does not lock again.
    await errCode(auth.login(email, "wrong password here"));
    expect(await auth.login(email, PASSWORD)).toMatchObject({ totpRequired: true });
  });

  it("success resets counter", async () => {
    const { email, secret } = await enrolled();
    now = new Date(now.getTime() + 60_000);
    for (let i = 0; i < 4; i++) await errCode(auth.login(email, "wrong password here"));
    const res = await auth.login(email, PASSWORD);
    await auth.verifyCode(res.challengeId, codeForStep(secret, stepAt(now.getTime())), {});
    const [row] = await db.sql`select failed_attempts, locked_until from admin.staff_users where email = ${email}`;
    expect(row).toMatchObject({ failed_attempts: 0, locked_until: null });
  });

  it("wrong codes count toward the lock and a reused step is rejected", async () => {
    const { email, secret } = await enrolled();
    now = new Date(now.getTime() + 60_000);
    const code = codeForStep(secret, stepAt(now.getTime()));
    const res = await auth.login(email, PASSWORD);
    await auth.verifyCode(res.challengeId, code, {});
    const again = await auth.login(email, PASSWORD);
    expect(await errCode(auth.verifyCode(again.challengeId, code, {}))).toMatchObject({ code: "totp_replayed" });
    for (let i = 0; i < 4; i++) await errCode(auth.verifyCode(again.challengeId, "000000", {}));
    expect(await errCode(auth.login(email, PASSWORD))).toMatchObject({ status: 423 });
  });

  it("unknown email same response shape", async () => {
    const { email } = await enrolled();
    const unknown = await errCode(auth.login("nobody@example.test", "wrong password here"));
    const wrong = await errCode(auth.login(email, "wrong password here"));
    expect(unknown).toEqual(wrong);
    expect(unknown).toMatchObject({ status: 401, code: "invalid_credentials" });
  });

  it("secrets stored encrypted (raw column does not contain base32 secret)", async () => {
    const { email, secret } = await enrolled();
    const [row] = await db.sql<
      { s: Buffer }[]
    >`select totp_secret_enc as s from admin.staff_users where email = ${email}`;
    expect(row!.s.toString("latin1")).not.toContain(secret);
    expect(row!.s.toString("utf8")).not.toContain(secret);
  });

  it("invites are single use, expire, and enforce the password policy", async () => {
    const email = `invitee${++n}@example.test`;
    const { token } = await auth.createInvite({ email, name: "I", role: "support" });
    expect(await errCode(auth.acceptInvite(token, "short"))).toMatchObject({ status: 400 });
    expect(await errCode(auth.acceptInvite(token, "passwordpassword"))).toMatchObject({ status: 400 });
    await auth.acceptInvite(token, PASSWORD);
    expect(await errCode(auth.acceptInvite(token, PASSWORD))).toMatchObject({ status: 404 });
    const second = await auth.createInvite({ email: `late${++n}@example.test`, name: "L", role: "support" });
    now = new Date(now.getTime() + 73 * 3_600_000);
    expect(await errCode(auth.acceptInvite(second.token, PASSWORD))).toMatchObject({ status: 404 });
  });

  it("reset totp clears the authenticator and sessions; unlock clears a lock", async () => {
    const { email, secret } = await enrolled();
    now = new Date(now.getTime() + 60_000);
    const res = await auth.login(email, PASSWORD);
    const { token } = await auth.verifyCode(res.challengeId, codeForStep(secret, stepAt(now.getTime())), {});
    const p = (await auth.authenticate(token))!;
    await auth.resetTotp(p.staffId);
    expect(await auth.authenticate(token)).toBeNull();
    expect(await auth.login(email, PASSWORD)).toMatchObject({ totpSetupRequired: true });
    for (let i = 0; i < 5; i++) await errCode(auth.login(email, "wrong password here"));
    expect(await errCode(auth.login(email, PASSWORD))).toMatchObject({ status: 423 });
    expect(await auth.unlock(email)).toBe(true);
    expect(await auth.login(email, PASSWORD)).toMatchObject({ totpSetupRequired: true });
  });
});
