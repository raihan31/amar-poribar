import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, FIXED_NOW, type TestApp } from "../../../../tests/support/app-test.js";
import { testConfig } from "../../../../tests/support/config.js";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { codeForStep, decryptSecret, stepAt } from "../domain/totp.js";
import { createStaffAuth, staffAuthConfig } from "../index.js";
import type { StaffRole } from "../domain/permissions.js";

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

/** Invites a staff member and completes first login; returns bearer headers. */
async function staff(role: StaffRole, email: string): Promise<Record<string, string>> {
  const cfg = staffAuthConfig(testConfig());
  const auth = createStaffAuth({ db: db.db, clock: () => FIXED_NOW, ...cfg });
  const { token } = await auth.createInvite({ email, name: role, role });
  const post = (url: string, payload: object) => t.app.inject({ method: "POST", url, payload });
  const acc = await post("/admin/v1/auth/accept-invite", { token, password: "a fine long passphrase" });
  const [row] = await db.sql<
    { s: Buffer }[]
  >`select totp_secret_enc as s from admin.staff_users where email = ${email}`;
  const code = codeForStep(decryptSecret(cfg.totpKey, row!.s), stepAt(FIXED_NOW.getTime()));
  const done = await post("/admin/v1/auth/totp", { challengeId: acc.json().challengeId, code });
  return { authorization: `Bearer ${done.json<{ token: string }>().token}` };
}

const put = (h: Record<string, string>, planId: string, payload: object) =>
  t.app.inject({ method: "PUT", url: `/admin/v1/plans/${planId}`, headers: h, payload });

describe("plans admin (T-ADM-10)", () => {
  it("limits edit audited", async () => {
    const owner = await staff("staff_owner", "owner@example.test");
    const res = await put(owner, "free", {
      priceMonthPaisa: 0,
      limits: { ai_entries_month: 120, members_max: 4 },
      reason: "Raise the free quota for the pilot",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().limits).toMatchObject({ aiEntriesMonth: 120, membersMax: 4 });
    const rows = await db.sql<{ action: string; reason: string; target_id: string; prev_hash: string; hash: string }[]>`
      select action, reason, target_id, prev_hash, hash from admin.audit_log where action = 'plans.edit'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ target_id: "free", reason: "Raise the free quota for the pilot" });
    expect(rows[0]!.hash).toMatch(/^[0-9a-f]{64}$/);

    const list = await t.app.inject({ method: "GET", url: "/admin/v1/plans", headers: owner });
    expect(list.statusCode).toBe(200);
    const free = list
      .json<{ plans: { planId: string; limits: { aiEntriesMonth: number }; familyCount: number }[] }>()
      .plans.find((p) => p.planId === "free");
    expect(free?.limits.aiEntriesMonth).toBe(120);
    expect(list.json()).toMatchObject({ goalPaisa: 1500 });
  });

  it("unknown key 400", async () => {
    const owner = await staff("staff_owner", "owner2@example.test");
    const bad = await put(owner, "free", { limits: { nope: 1 }, reason: "Trying an unknown key" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe("unknown_limit");
    const neg = await put(owner, "free", { limits: { members_max: -1 }, reason: "Trying a negative value" });
    expect(neg.statusCode).toBe(400);
    const short = await put(owner, "free", { limits: {}, reason: "short" });
    expect(short.statusCode).toBe(400);
  });

  it("entitlements reflect change", async () => {
    const owner = await staff("staff_owner", "owner3@example.test");
    const user = await t.login("01711111111");
    const created = await t.app.inject({
      method: "POST",
      url: "/v1/families",
      headers: t.as(user),
      payload: { name: "পরিবার" },
    });
    const familyId = created.json<{ id: string }>().id;
    const read = async () =>
      (await t.app.inject({ method: "GET", url: `/v1/families/${familyId}/entitlements`, headers: t.as(user) })).json<{
        aiEntriesMonth: number;
      }>().aiEntriesMonth;
    await read(); // warm the cache
    const res = await put(owner, "free", { limits: { ai_entries_month: 77 }, reason: "Tune the free quota again" });
    expect(res.statusCode).toBe(200);
    expect(await read()).toBe(77);
  });

  it("near quota list", async () => {
    const owner = await staff("staff_owner", "owner4@example.test");
    await put(owner, "free", { limits: { ai_entries_month: 100 }, reason: "Reset the free quota to 100" });
    const user = await t.login("01722222222");
    const created = await t.app.inject({
      method: "POST",
      url: "/v1/families",
      headers: t.as(user),
      payload: { name: "কাছাকাছি" },
    });
    const familyId = created.json<{ id: string }>().id;
    await db.sql`insert into ai.ai_usage (family_id, month, feature, requests) values (${familyId}, '2026-01', 'parse', 95)`;

    const near = await t.app.inject({ method: "GET", url: "/admin/v1/ai/near-quota?threshold=90", headers: owner });
    expect(near.statusCode).toBe(200);
    const items = near.json<{ items: { familyId: string; used: number; limit: number; pct: number }[] }>().items;
    expect(items.find((i) => i.familyId === familyId)).toMatchObject({ used: 95, limit: 100, pct: 95 });
    expect(JSON.stringify(near.json())).not.toMatch(/\+8801|01722222222/);

    const high = await t.app.inject({ method: "GET", url: "/admin/v1/ai/near-quota?threshold=99", headers: owner });
    expect(high.json().items.find((i: { familyId: string }) => i.familyId === familyId)).toBeUndefined();

    const catalogue = await t.app.inject({ method: "GET", url: "/admin/v1/plans", headers: owner });
    expect(catalogue.json().nearQuotaCount).toBeGreaterThanOrEqual(1);

    const cost = await t.app.inject({ method: "GET", url: "/admin/v1/ai/cost?months=3", headers: owner });
    expect(cost.statusCode).toBe(200);
    const body = cost.json<{ goalPaisa: number; series: { month: string }[] }>();
    expect(body.goalPaisa).toBe(1500);
    expect(body.series.map((s) => s.month)).toEqual(["2025-11", "2025-12", "2026-01"]);
  });

  it("read_only cannot edit", async () => {
    const ro = await staff("read_only", "ro@example.test");
    const res = await put(ro, "free", { limits: { members_max: 5 }, reason: "Read only should not edit" });
    expect(res.statusCode).toBe(403);
    expect((await t.app.inject({ method: "GET", url: "/admin/v1/plans", headers: ro })).statusCode).toBe(200);
    expect((await t.app.inject({ method: "GET", url: "/admin/v1/plans" })).statusCode).toBe(401);
  });
});
