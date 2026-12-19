import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, type TestApp } from "../../../../tests/support/app-test.js";
import { testConfig } from "../../../../tests/support/config.js";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { codeForStep, decryptSecret, stepAt } from "../domain/totp.js";
import { createStaffAuth, staffAuthConfig } from "../index.js";

const NOW = new Date("2026-01-15T06:00:00.000Z");
let db: OwnedTestDb;
let t: TestApp;
let staff: Record<string, string>;
const ids: Record<string, string> = {};
const phones = ["+8801711123456", "+8801811234567", "+8801911345678"];
const DAY = 86_400_000;

async function staffToken(role: "staff_owner" | "read_only", email: string): Promise<Record<string, string>> {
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

const get = (url: string, headers = staff) => t.app.inject({ method: "GET", url: `/admin/v1${url}`, headers });

beforeAll(async () => {
  db = await createTestDb();
  t = await buildTestApp({ db: db.db, sql: db.sql });
  const names = ["Rahman Family", "Karim Family", "Alam House"];
  const owners: string[] = [];
  for (const [i, name] of names.entries()) {
    const owner = await t.login(phones[i]!);
    const res = await t.app.inject({ method: "POST", url: "/v1/families", headers: t.as(owner), payload: { name } });
    ids[name] = res.json<{ id: string }>().id;
    const occurredAt = i === 2 ? new Date(NOW.getTime() - 45 * DAY) : NOW;
    await t.app.inject({
      method: "POST",
      url: `/v1/families/${ids[name]}/transactions`,
      headers: t.as(owner),
      payload: { type: "expense", amountPaisa: 5000, note: "SENTINEL_NOTE_7f3a", occurredAt: occurredAt.toISOString() },
    });
  }
  // a second member in the first family: 4 members over 3 families
  await t.login("+8801611000001");
  const uid = async (phone: string) =>
    (await db.sql<{ id: string }[]>`select id from identity.users where phone = ${phone}`)[0]!.id;
  owners.push(await uid(phones[0]!), await uid(phones[1]!));
  const extraId = await uid("+8801611000001");
  await db.sql`insert into families.family_members (family_id, user_id, role) values (${ids["Rahman Family"]!}, ${extraId}, 'member')`;
  await db.sql`insert into families.family_members (family_id, user_id, role) values (${ids["Karim Family"]!}, ${extraId}, 'member')`;
  const created = ["2026-01-14T05:00:00Z", "2026-01-05T05:00:00Z", "2025-12-20T05:00:00Z"];
  for (const [i, name] of names.entries())
    await db.sql`update families.families set created_at = ${created[i]!} where id = ${ids[name]!}`;
  await db.sql`delete from families.family_members where family_id = ${ids["Alam House"]!} and role = 'owner'`;
  for (let i = 0; i < 8; i++)
    await db.sql`insert into identity.otp_challenges (phone_hash, code_hash, created_at, expires_at)
      values (${"h" + i}, 'c', ${new Date(NOW.getTime() - DAY).toISOString()}, ${NOW.toISOString()})`;
  await db.sql`insert into privacy.requests (user_id, kind, status, step, requested_at, due_at)
    values (${owners[0]!}, 'export', 'open', 'requested', ${new Date(NOW.getTime() - 12 * DAY).toISOString()}, ${new Date(NOW.getTime() + 18 * DAY).toISOString()}),
           (${owners[1]!}, 'erasure', 'done', 'done', ${new Date(NOW.getTime() - 40 * DAY).toISOString()}, ${new Date(NOW.getTime() - 10 * DAY).toISOString()})`;
  staff = await staffToken("read_only", "ro@example.test");
});
afterAll(async () => {
  await t.close();
  await db.drop();
});

describe("admin overview", () => {
  it("permission required", async () => {
    expect((await get("/overview", {})).statusCode).toBe(401);
    const family = await t.login("+8801700000009");
    expect((await get("/overview", t.as(family))).statusCode).toBe(401);
    expect((await get("/overview?days=0")).statusCode).toBe(400);
  });

  it("numbers match seeded fixture", async () => {
    const r = await get("/overview?days=30");
    expect(r.statusCode).toBe(200);
    const o = r.json();
    expect(o.asOf).toBe(NOW.toISOString());
    expect(o.windowDays).toBe(30);
    expect(o.activeFamilies).toBe(2);
    expect(o.activeFamiliesChange).toBe(1); // 2 now, 1 in the 30 days before
    expect(o.avgMembersPerFamily).toBe(1.3); // 3 owners + 2 extra members - 1 removed owner = 4 members over 3 families
    expect(o.openPrivacyRequests).toBe(1);
    expect(o.oldestOpenPrivacyDays).toBe(12);
    expect(o.newFamiliesPerWeek).toHaveLength(8);
    expect(o.newFamiliesPerWeek.at(-1)).toEqual({ weekStart: "2026-01-12", count: 1 });
    expect(o.newFamiliesPerWeek.find((w: { weekStart: string }) => w.weekStart === "2026-01-05").count).toBe(1);
    expect(o.newFamiliesPerWeek[0].weekStart).toBe("2025-11-24");
    expect(o.newFamiliesPerWeek.reduce((a: number, w: { count: number }) => a + w.count, 0)).toBe(3);
  });

  it("goal fields present", async () => {
    const o = (await get("/overview?days=7")).json();
    expect(o.avgMembersGoal).toBe(2.5);
    expect(o.aiCostGoalPaisa).toBe(1500);
    expect(typeof o.aiCostPerActiveFamilyPaisa).toBe("number");
    expect(o.windowDays).toBe(7);
  });

  it("attention list ordering", async () => {
    const o = (await get("/overview")).json();
    expect(o.windowDays).toBe(30);
    expect(o.attention.map((a: { kind: string }) => a.kind)).toEqual(["otp_failures", "no_owner"]);
    expect(o.attention[0].normalMax).toBe(0.015);
    expect(o.attention[0].rate).toBeGreaterThan(0.015);
    expect(o.attention[1]).toEqual({ kind: "no_owner", count: 1, link: "/families?status=no_owner" });
    expect(JSON.stringify(o)).not.toContain("SENTINEL_NOTE_7f3a");
  });
});
