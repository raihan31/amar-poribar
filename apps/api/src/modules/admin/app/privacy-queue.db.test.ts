import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { testConfig } from "../../../../tests/support/config.js";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { signStaffToken } from "../domain/staff-token.js";
import { staffAuthConfig } from "../index.js";

const DAY = 24 * 3600_000;
const NOW = new Date("2026-12-04T06:00:00.000Z");
const ADMIN = "/admin/v1/privacy-requests";

let db: OwnedTestDb;
let t: TestApp;
const now = NOW;
let seq = 0;

const userIdOf = (tok: Tokens) =>
  (JSON.parse(Buffer.from(tok.accessToken.split(".")[1]!, "base64url").toString("utf8")) as { sub: string }).sub;

async function staff(role: "staff_owner" | "support" | "read_only") {
  const id = randomUUID();
  const sid = randomUUID();
  await db.sql`insert into admin.staff_users (id, email, name, role, password_hash, totp_enabled)
    values (${id}, ${`s${++seq}@example.test`}, 'Staff', ${role}, 'x', true)`;
  await db.sql`insert into admin.staff_sessions (id, staff_id, absolute_expires_at)
    values (${sid}, ${id}, ${new Date(NOW.getTime() + 8 * 3600_000).toISOString()}::timestamptz)`;
  const { token } = signStaffToken(staffAuthConfig(testConfig()).jwtSecret, { sub: id, sid, role }, NOW.getTime());
  return { id, h: { authorization: `Bearer ${token}` } };
}

/** A family user plus a request row due `daysLeft` days from now. */
async function seed(opts: {
  daysLeft: number;
  kind?: "export" | "erasure";
  graceUntilDays?: number;
  waived?: boolean;
}) {
  const tok = await t.login(`0171${String(1000000 + ++seq)}`);
  const userId = userIdOf(tok);
  const kind = opts.kind ?? "erasure";
  const due = new Date(now.getTime() + opts.daysLeft * DAY);
  const grace = kind === "erasure" ? new Date(now.getTime() + (opts.graceUntilDays ?? opts.daysLeft) * DAY) : null;
  const [row] = await db.sql<{ id: string }[]>`insert into privacy.requests
    (user_id, kind, status, step, requested_at, due_at, grace_until, meta)
    values (${userId}, ${kind}, 'open', ${kind === "erasure" ? "grace" : "generating"}, ${now.toISOString()}::timestamptz, ${due.toISOString()}::timestamptz, ${grace ? grace.toISOString() : null}::timestamptz,
      ${JSON.stringify(opts.waived ? { graceWaived: true } : {})}::jsonb) returning id`;
  return { id: row!.id, userId, tok };
}

const auditCount = async (action: string) =>
  (await db.sql<{ n: number }[]>`select count(*)::int n from admin.audit_log where action = ${action}`)[0]!.n;

beforeAll(async () => {
  db = await createTestDb();
  t = await buildTestApp({ db: db.db, sql: db.sql, clock: () => now });
});
afterAll(async () => {
  await t.close();
  await db.drop();
});

describe("privacy request queue", () => {
  it("severity buckets (11, 10, 5, 4 days)", async () => {
    const s = await staff("support");
    const ids: Record<number, string> = {};
    for (const d of [11, 10, 5, 4]) ids[d] = (await seed({ daysLeft: d, graceUntilDays: 30 })).id;
    const res = await t.app.inject({ method: "GET", url: `${ADMIN}?status=open`, headers: s.h });
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      items: { id: string; daysLeft: number; severity: string }[];
      counts: Record<string, number>;
    }>();
    const sev = (d: number) => body.items.find((i) => i.id === ids[d])!;
    expect([sev(11).severity, sev(10).severity, sev(5).severity, sev(4).severity]).toEqual([
      "normal",
      "warning",
      "urgent",
      "urgent",
    ]);
    expect(sev(10).daysLeft).toBe(10);
    // most urgent first
    expect(body.items.map((i) => i.daysLeft)).toEqual([...body.items.map((i) => i.daysLeft)].sort((a, b) => a - b));
    expect(body.counts.open).toBeGreaterThanOrEqual(4);
  });

  it("masked phone", async () => {
    const s = await staff("read_only").then(() => staff("support"));
    const r = await seed({ daysLeft: 20 });
    const res = await t.app.inject({ method: "GET", url: `${ADMIN}/${r.id}`, headers: s.h });
    expect(res.statusCode).toBe(200);
    const d = res.json<{ personPhoneMasked: string; steps: { key: string; state: string }[] }>();
    expect(d.personPhoneMasked).toMatch(/^•+\d{3}$/);
    expect(JSON.stringify(res.json())).not.toMatch(/0171\d{7}|\+88017\d{8}/);
    expect(d.steps.map((x) => x.key)).toEqual([
      "identity_checked",
      "owner_transfer_needed",
      "export_offered",
      "erase_data",
      "confirmation_sent",
    ]);
    expect(d.steps.find((x) => x.key === "erase_data")?.state).toBe("waiting");
  });

  it("advance audited", async () => {
    const s = await staff("support");
    const r = await seed({ daysLeft: 20 });
    const noReason = await t.app.inject({
      method: "POST",
      url: `${ADMIN}/${r.id}/advance`,
      headers: s.h,
      payload: { step: "export_offered", reason: "short" },
    });
    expect(noReason.statusCode).toBe(400);
    const before = await auditCount("privacy.advance");
    const ok = await t.app.inject({
      method: "POST",
      url: `${ADMIN}/${r.id}/advance`,
      headers: s.h,
      payload: { step: "export_offered", reason: "Offered the export by phone" },
    });
    expect(ok.statusCode).toBe(200);
    expect(
      ok.json<{ steps: { key: string; state: string }[] }>().steps.find((x) => x.key === "export_offered")?.state,
    ).toBe("done");
    expect(await auditCount("privacy.advance")).toBe(before + 1);
    const [a] = await db.sql<
      { reason: string; target_id: string; staff_id: string; hash: string; prev_hash: string }[]
    >`
      select reason, target_id, staff_id, hash, prev_hash from admin.audit_log where action = 'privacy.advance' order by id desc limit 1`;
    expect(a).toMatchObject({ reason: "Offered the export by phone", target_id: r.id, staff_id: s.id });
    expect(a!.hash).toMatch(/^[0-9a-f]{64}$/);
    // a step staff cannot set
    const bad = await t.app.inject({
      method: "POST",
      url: `${ADMIN}/${r.id}/advance`,
      headers: s.h,
      payload: { step: "confirmation_sent", reason: "Trying something odd" },
    });
    expect(bad.statusCode).toBe(409);
  });

  it("reject needs reason", async () => {
    const s = await staff("support");
    const r = await seed({ daysLeft: 20, kind: "export" });
    const short = await t.app.inject({
      method: "POST",
      url: `${ADMIN}/${r.id}/reject`,
      headers: s.h,
      payload: { reason: "no" },
    });
    expect(short.statusCode).toBe(400);
    t.fakes.sms.clear();
    const ok = await t.app.inject({
      method: "POST",
      url: `${ADMIN}/${r.id}/reject`,
      headers: s.h,
      payload: { reason: "Could not verify the requester" },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ status: "rejected", rejectedReason: "Could not verify the requester" });
    expect(t.fakes.sms.last()?.text).toContain("Could not verify the requester");
    expect(await auditCount("privacy.reject")).toBeGreaterThanOrEqual(1);
    const again = await t.app.inject({
      method: "POST",
      url: `${ADMIN}/${r.id}/reject`,
      headers: s.h,
      payload: { reason: "Second try here" },
    });
    expect(again.statusCode).toBe(409);
    const list = await t.app.inject({ method: "GET", url: `${ADMIN}?status=rejected&kind=export`, headers: s.h });
    expect(list.json<{ items: { id: string }[] }>().items.map((i) => i.id)).toContain(r.id);
  });

  it("rejecting an erasure lifts the account hold", async () => {
    const s = await staff("support");
    const u = await seed({ daysLeft: 20 });
    await db.sql`update identity.users set erasure_requested_at = ${now.toISOString()}::timestamptz where id = ${u.userId}`;
    const res = await t.app.inject({
      method: "POST",
      url: `${ADMIN}/${u.id}/reject`,
      headers: s.h,
      payload: { reason: "Request was made in error" },
    });
    expect(res.statusCode).toBe(200);
    const [row] = await db.sql<
      { e: string | null }[]
    >`select erasure_requested_at::text e from identity.users where id = ${u.userId}`;
    expect(row!.e).toBeNull();
  });

  it("staff cannot erase during grace", async () => {
    const s = await staff("staff_owner");
    const r = await seed({ daysLeft: 30, graceUntilDays: 20 });
    const res = await t.app.inject({
      method: "POST",
      url: `${ADMIN}/${r.id}/advance`,
      headers: s.h,
      payload: { step: "erase_data", reason: "Person called and asked" },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("grace_period_running");
    const [row] = await db.sql<{ status: string }[]>`select status from privacy.requests where id = ${r.id}`;
    expect(row!.status).toBe("open");
  });

  it("user waiver lets staff erase now; after grace staff can erase without waiver", async () => {
    const s = await staff("support");
    const u = await t.login("01799991111");
    const phone = "01799991111";
    const mismatch = await t.app.inject({
      method: "POST",
      url: "/v1/me/erasure",
      headers: t.as(u),
      payload: { confirmLast3: phone.slice(-3), waiveGrace: true },
    });
    expect(mismatch.statusCode).toBe(400);
    const made = await t.app.inject({
      method: "POST",
      url: "/v1/me/erasure",
      headers: t.as(u),
      payload: { confirmLast3: phone.slice(-3), waiveGrace: true, confirmLast3Again: phone.slice(-3) },
    });
    expect(made.statusCode).toBe(202);
    const { requestId } = made.json<{ requestId: string }>();
    const detail = await t.app.inject({ method: "GET", url: `${ADMIN}/${requestId}`, headers: s.h });
    expect(detail.json()).toMatchObject({ graceWaived: true });
    const go = await t.app.inject({
      method: "POST",
      url: `${ADMIN}/${requestId}/advance`,
      headers: s.h,
      payload: { step: "erase_data", reason: "User asked for immediate erase" },
    });
    expect(go.statusCode).toBe(200);
    expect(go.json<{ status: string }>().status).toBe("done");

    const late = await seed({ daysLeft: 1, graceUntilDays: -1 });
    const res = await t.app.inject({
      method: "POST",
      url: `${ADMIN}/${late.id}/advance`,
      headers: s.h,
      payload: { step: "erase_data", reason: "Grace ended, running it" },
    });
    expect(res.statusCode).toBe(200);
  });

  it("read_only cannot advance 403", async () => {
    const s = await staff("read_only");
    const r = await seed({ daysLeft: 20 });
    const before = await auditCount("auth.denied");
    const res = await t.app.inject({
      method: "POST",
      url: `${ADMIN}/${r.id}/advance`,
      headers: s.h,
      payload: { step: "export_offered", reason: "Offering the export now" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("forbidden");
    expect(await auditCount("auth.denied")).toBe(before + 1);
    expect((await t.app.inject({ method: "GET", url: ADMIN })).statusCode).toBe(401);
  });
});
