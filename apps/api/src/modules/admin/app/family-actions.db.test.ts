import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { addMember, createFamily, memberId, send } from "../../../../tests/support/comms-test.js";
import { testConfig } from "../../../../tests/support/config.js";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { codeForStep, decryptSecret, stepAt } from "../domain/totp.js";
import { createStaffAuth, staffAuthConfig } from "../index.js";
import { verifyAuditChain } from "./audit.js";

const NOW = new Date("2026-01-15T06:00:00.000Z");
const REASON = "Requested by the family owner by phone";
let db: OwnedTestDb;
let t: TestApp;
let owner: Tokens;
let ownerUserId: string;
let memberUserId: string;
let strangerUserId: string;
let familyId: string;
let convUrl: string;
let ownerHeaders: Record<string, string>;
let supportHeaders: Record<string, string>;
const FAMILY = "রহিম পরিবার";

async function staffToken(role: "staff_owner" | "support", email: string): Promise<Record<string, string>> {
  const cfg = staffAuthConfig(testConfig());
  const auth = createStaffAuth({ db: db.db, clock: () => NOW, ...cfg });
  const { token } = await auth.createInvite({ email, name: `Staff ${role}`, role });
  const setup = await t.app.inject({
    method: "POST",
    url: "/admin/v1/auth/accept-invite",
    payload: { token, password: "a fine long passphrase" },
  });
  const [row] = await db.sql<
    { s: Buffer }[]
  >`select totp_secret_enc as s from admin.staff_users where email = ${email}`;
  const code = codeForStep(decryptSecret(cfg.totpKey, row!.s), stepAt(NOW.getTime()));
  const done = await t.app.inject({
    method: "POST",
    url: "/admin/v1/auth/totp",
    payload: { challengeId: setup.json().challengeId, code },
  });
  return { authorization: `Bearer ${done.json().token}` };
}

const act = (action: string, payload: unknown, headers = ownerHeaders, id = familyId) =>
  t.app.inject({ method: "POST", url: `/admin/v1/families/${id}/${action}`, headers, payload: payload as object });
const auditRows = () =>
  db.sql<{ action: string; reason: string | null; details: Record<string, unknown> }[]>`
    select action, reason, details from admin.audit_log where family_id = ${familyId} and action like 'family.%' and action <> 'family.viewed' order by id`;
const status = async () =>
  (await db.sql<{ status: string }[]>`select status from families.families where id = ${familyId}`)[0]!.status;

beforeAll(async () => {
  db = await createTestDb();
  t = await buildTestApp({ db: db.db, sql: db.sql });
  owner = await t.login("01711111111");
  ownerUserId = await memberId(t, owner);
  familyId = await createFamily(t, owner);
  const member = await t.login("01722222222");
  await addMember(t, owner, member, familyId);
  memberUserId = await memberId(t, member);
  strangerUserId = await memberId(t, await t.login("01733333333"));
  await t.drain();
  const [c] = await db.sql<
    { id: string }[]
  >`select id from comms.conversations where family_id = ${familyId} and kind = 'group'`;
  convUrl = `/v1/conversations/${c!.id}/messages`;
  ownerHeaders = await staffToken("staff_owner", "owner@example.test");
  supportHeaders = await staffToken("support", "support@example.test");
});
afterAll(async () => {
  await t.close();
  await db.drop();
});

describe("admin family actions", () => {
  it("no reason rejected", async () => {
    const r = await act("quota", { extraEntries: 5 });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("reason_required");
  });

  it("9 char reason rejected", async () => {
    const r = await act("quota", { extraEntries: 5, reason: "123456789" });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("reason_required");
    expect((await act("quota", { extraEntries: 5, reason: "  1234567890  " })).statusCode).toBe(200);
  });

  it("delete without confirmFamilyName rejected", async () => {
    const r = await act("delete", { reason: REASON });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("confirm_mismatch");
    const s = await act("suspend", { reason: REASON });
    expect(s.json().error.code).toBe("confirm_mismatch");
  });

  it("wrong name rejected", async () => {
    for (const confirmFamilyName of ["রহিম", FAMILY.toUpperCase() + " ", "x"]) {
      const r = await act("suspend", { reason: REASON, confirmFamilyName });
      expect(r.statusCode).toBe(400);
      expect(r.json().error.code).toBe("confirm_mismatch");
    }
    expect(await status()).toBe("active");
  });

  it("suspend blocks comms send (cross-check 423)", async () => {
    expect((await send(t, owner, convUrl, "before")).statusCode).toBe(201);
    const r = await act("suspend", { reason: REASON, confirmFamilyName: FAMILY });
    expect(r.statusCode).toBe(200);
    expect(await status()).toBe("suspended");
    expect((await send(t, owner, convUrl, "during")).statusCode).toBe(423);
    const again = await act("suspend", { reason: REASON, confirmFamilyName: FAMILY });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("invalid_state");
  });

  it("unsuspend restores", async () => {
    expect((await act("unsuspend", { reason: REASON })).statusCode).toBe(200);
    expect(await status()).toBe("active");
    expect((await send(t, owner, convUrl, "after")).statusCode).toBe(201);
    expect((await act("unsuspend", { reason: REASON })).statusCode).toBe(409);
  });

  it("plan change updates entitlements", async () => {
    const r = await act("plan", { planId: "plus", interval: "month", reason: REASON });
    expect(r.statusCode).toBe(200);
    await t.drain();
    const [row] = await db.sql<{ plan: string }[]>`select plan from families.families where id = ${familyId}`;
    expect(row!.plan).toBe("plus");
    const bad = await act("plan", { planId: "nope", reason: REASON });
    expect(bad.statusCode).toBe(400);
  });

  it("quota override adds entries", async () => {
    const [before] = await db.sql<{ n: number }[]>`
      select coalesce(max(ai_entries_month), 0)::int n from billing.family_overrides where family_id = ${familyId}`;
    const r = await act("quota", { extraEntries: 100, reason: REASON });
    expect(r.statusCode).toBe(200);
    const [after] = await db.sql<{ n: number; reason: string }[]>`
      select ai_entries_month n, reason from billing.family_overrides where family_id = ${familyId}`;
    expect(after!.n).toBeGreaterThanOrEqual(before!.n + 100);
    expect(after!.reason).toBe(REASON);
    expect((await act("quota", { extraEntries: 1001, reason: REASON })).statusCode).toBe(400);
    expect((await act("quota", { extraEntries: 0, reason: REASON })).statusCode).toBe(400);
  });

  it("transfer to non member 404", async () => {
    const r = await act("transfer-ownership", { toUserId: strangerUserId, reason: REASON });
    expect(r.statusCode).toBe(404);
    const ok = await act("transfer-ownership", { toUserId: memberUserId, reason: REASON });
    expect(ok.statusCode).toBe(200);
    const [o] = await db.sql<{ user_id: string }[]>`
      select user_id from families.family_members where family_id = ${familyId} and role = 'owner'`;
    expect(o!.user_id).toBe(memberUserId);
    expect(ownerUserId).not.toBe(memberUserId);
  });

  it("support cannot delete 403", async () => {
    const r = await act("delete", { reason: REASON, confirmFamilyName: FAMILY }, supportHeaders);
    expect(r.statusCode).toBe(403);
    expect(r.json().error.code).toBe("forbidden");
    expect((await act("quota", { extraEntries: 1, reason: REASON }, supportHeaders)).statusCode).toBe(200);
    expect((await act("quota", { extraEntries: 1, reason: REASON }, {})).statusCode).toBe(401);
  });

  it("unknown family is 404", async () => {
    const r = await act(
      "quota",
      { extraEntries: 1, reason: REASON },
      ownerHeaders,
      "0198c0de-0000-7000-8000-000000000000",
    );
    expect(r.statusCode).toBe(404);
  });

  it("each success appends one audit row with reason and verifies chain", async () => {
    const del = await act("delete", { reason: REASON, confirmFamilyName: FAMILY });
    expect(del.statusCode).toBe(200);
    const rows = await auditRows();
    expect(rows.map((r) => r.action)).toEqual([
      "family.adjust_quota", // 9 char test (trimmed reason accepted)
      "family.suspend",
      "family.unsuspend",
      "family.change_plan",
      "family.adjust_quota",
      "family.transfer_ownership",
      "family.adjust_quota", // support
      "family.delete",
    ]);
    expect(rows.every((r) => r.reason !== null && r.reason.length >= 10)).toBe(true);
    const plan = rows.find((r) => r.action === "family.change_plan")!;
    expect(plan.details).toEqual({ planId: "plus", interval: "month" });
    const transfer = rows.find((r) => r.action === "family.transfer_ownership")!;
    expect(JSON.stringify(transfer.details)).not.toContain(memberUserId);
    expect(transfer.details).toEqual({ toUserMasked: `•••${memberUserId.slice(-4)}` });
    expect(JSON.stringify(rows)).not.toContain(FAMILY);
    expect(await verifyAuditChain(db.db)).toMatchObject({ ok: true });
  });
});
