import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PRIVATE_FIELDS } from "@amar-poribar/shared";
import { buildTestApp, FIXED_NOW, type TestApp } from "../../../../tests/support/app-test.js";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { testConfig } from "../../../../tests/support/config.js";
import { staffAuthConfig } from "../index.js";
import { signStaffToken } from "../domain/staff-token.js";
import { createStaffRepo } from "../infra/staff-repo.js";
import { createHealth, HealthReportSchema, JOB_STATE } from "./health.js";

let db: OwnedTestDb;
let t: TestApp;
const HOUR = 3_600_000;
const at = (hoursAgo: number) => new Date(FIXED_NOW.getTime() - hoursAgo * HOUR).toISOString();

async function staffToken(role: string): Promise<Record<string, string>> {
  const repo = createStaffRepo(db.db);
  const staff = await repo.insertStaff({
    email: `${role}-${randomUUID()}@example.test`,
    name: "SENTINEL_NAME_staff",
    role,
    passwordHash: "x",
    createdBy: null,
    createdAt: FIXED_NOW,
  });
  const sid = randomUUID();
  await repo.insertSession({
    id: sid,
    staffId: staff.id,
    now: FIXED_NOW,
    absoluteExpiresAt: new Date(FIXED_NOW.getTime() + 8 * HOUR),
    ip: null,
    userAgent: null,
  });
  const { token } = signStaffToken(
    staffAuthConfig(testConfig()).jwtSecret,
    { sub: staff.id, sid, role },
    FIXED_NOW.getTime(),
  );
  return { authorization: `Bearer ${token}` };
}

function makeHealth() {
  return createHealth({
    db: db.db,
    clock: () => FIXED_NOW,
    smsProvider: "sslwireless",
    notifications: { getDeliveryHealth: async () => ({ channels: [] }) },
    ai: { getCostSummary: async () => ({ perActiveFamilyPaisa: 1140 }) },
    jobs: { deadLetterCount: async () => 0 },
  });
}

async function reset() {
  await db.sql`truncate platform.health_samples, platform.health_incidents, platform.job_state`;
}
const sample = (key: string, value: number, hoursAgo = 1) =>
  db.sql`insert into platform.health_samples (at, key, value) values (${at(hoursAgo)}, ${key}, ${value})`;
const jobState = (name: string, hoursAgo: number, ok = true) =>
  db.sql`insert into platform.job_state (name, last_run_at, last_ok) values (${name}, ${at(hoursAgo)}, ${ok})
         on conflict (name) do update set last_run_at = excluded.last_run_at, last_ok = excluded.last_ok`;

beforeAll(async () => {
  db = await createTestDb();
  t = await buildTestApp({ db: db.db, sql: db.sql, clock: () => FIXED_NOW });
});
afterAll(async () => {
  await t.close();
  await db.drop();
});

describe("system health aggregator", () => {
  it("shape matches schema (zod)", async () => {
    await reset();
    await sample("http_p95_seconds", 0.182);
    await sample("http_ok_rate", 0.9993);
    await sample("otp_delivery_rate", 0.958);
    await jobState(JOB_STATE.backup, 3);
    await jobState(JOB_STATE.restoreTest, 24);
    const h = await staffToken("staff_owner");
    const res = await t.app.inject({ method: "GET", url: "/admin/v1/health?range=24h", headers: h });
    expect(res.statusCode).toBe(200);
    const body = HealthReportSchema.parse(res.json());
    expect(body.api).toMatchObject({ p95LatencyMs: 182, availabilityPct: 99.93, targetPct: 99.5 });
    expect(body.otpDelivery).toMatchObject({ deliveryRatePct: 95.8, normalMinPct: 98.5, providerStatus: "degraded" });
    expect(body.backups.lastRestoreTestOk).toBe(true);
    expect((await t.app.inject({ method: "GET", url: "/admin/v1/health?range=1y", headers: h })).statusCode).toBe(400);
    expect((await t.app.inject({ method: "GET", url: "/admin/v1/health?range=7d", headers: h })).statusCode).toBe(200);
  });

  it("incident opens once and resolves", async () => {
    await reset();
    const health = makeHealth();
    await sample("http_p95_seconds", 0.5);
    expect((await health.evaluate()).opened).toEqual(["api_latency"]);
    expect((await health.evaluate()).opened).toEqual([]);
    const open = await db.sql`select 1 from platform.health_incidents where status = 'open'`;
    expect(open).toHaveLength(1);
    await db.sql`delete from platform.health_samples`;
    await sample("http_p95_seconds", 0.1);
    expect((await health.evaluate()).resolved).toEqual(["api_latency"]);
    const after = await db.sql<
      { status: string; resolved_at: Date | null }[]
    >`select status, resolved_at from platform.health_incidents`;
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ status: "resolved" });
    expect(after[0]?.resolved_at).not.toBeNull();
  });

  it("OTP threshold rule", async () => {
    await reset();
    const health = makeHealth();
    await sample("otp_delivery_rate", 0.99);
    expect((await health.evaluate()).opened).toEqual([]);
    await reset();
    await sample("otp_delivery_rate", 0.958);
    expect((await health.evaluate()).opened).toEqual(["otp_delivery"]);
    const report = await health.report("24h");
    expect(report.incidents[0]).toMatchObject({
      severity: "warning",
      title: "OTP delivery below normal",
      status: "open",
    });
  });

  it("stale backup rule", async () => {
    await reset();
    const health = makeHealth();
    await jobState(JOB_STATE.backup, 25);
    expect((await health.evaluate()).opened).toEqual([]);
    await jobState(JOB_STATE.backup, 27);
    expect((await health.evaluate()).opened).toEqual(["backup_stale"]);
    await jobState(JOB_STATE.restoreTest, 9 * 24);
    expect((await health.evaluate()).opened).toEqual(["restore_test_stale"]);
    await jobState(JOB_STATE.backup, 1);
    expect((await health.evaluate()).resolved).toEqual(["backup_stale"]);
  });

  it("no PII (crawler helper)", async () => {
    await reset();
    await t.login("01700000001");
    await db.sql`update identity.users set name = 'SENTINEL_NAME_7f3a' where true`;
    await sample("http_p95_seconds", 0.2);
    const h = await staffToken("support");
    const res = await t.app.inject({ method: "GET", url: "/admin/v1/health", headers: h });
    expect(res.statusCode).toBe(200);
    const text = JSON.stringify(res.json()) + JSON.stringify(res.headers);
    expect(text).not.toMatch(/SENTINEL_/);
    expect(text).not.toMatch(/\+?8801\d{9}/);
    const keys = new Set<string>();
    const walk = (v: unknown): void => {
      if (!v || typeof v !== "object") return;
      for (const [k, x] of Object.entries(v)) {
        keys.add(k);
        walk(x);
      }
    };
    walk(res.json());
    // `otp` is the group name the task text fixes for delivery stats (numbers only), not a code value.
    expect([...keys].filter((k) => k !== "otp" && (PRIVATE_FIELDS as readonly string[]).includes(k))).toEqual([]);
  });

  it("read_only can view", async () => {
    const res = await t.app.inject({ method: "GET", url: "/admin/v1/health", headers: await staffToken("read_only") });
    expect(res.statusCode).toBe(200);
    expect((await t.app.inject({ method: "GET", url: "/admin/v1/health" })).statusCode).toBe(401);
  });
});
