import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, type TestApp } from "../../../../tests/support/app-test.js";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { createStaffAuth, staffAuthConfig } from "../index.js";
import { testConfig } from "../../../../tests/support/config.js";
import { GENESIS_HASH } from "../domain/audit-hash.js";
import { appendAudit, assertNoPrivateFields, verifyAuditChain } from "./audit.js";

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

const append = (action: string, extra: Record<string, unknown> = {}) =>
  db.db.transaction((tx) => appendAudit(tx, { action, targetType: "family", ...extra }));

describe("audit log", () => {
  it("concurrent appends keep a single chain (20 parallel)", async () => {
    await db.sql`truncate admin.audit_log restart identity`;
    await Promise.all(Array.from({ length: 20 }, (_, i) => append(`a.${i}`, { details: { i } })));
    const rows = await db.sql<{ id: number; prev_hash: string; hash: string }[]>`
      select id, prev_hash, hash from admin.audit_log order by id`;
    expect(rows).toHaveLength(20);
    expect(rows[0]!.prev_hash).toBe(GENESIS_HASH);
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.prev_hash).toBe(rows[i - 1]!.hash);
    expect(await verifyAuditChain(db.db)).toEqual({ ok: true, checked: 20 });
    expect(await verifyAuditChain(db.db, { from: 5, to: 9 })).toEqual({ ok: true, checked: 5 });
  });

  it("verify detects a modified row (disable trigger in test to tamper)", async () => {
    await db.sql`truncate admin.audit_log restart identity`;
    for (let i = 0; i < 5; i++) await append(`b.${i}`);
    await db.sql`alter table admin.audit_log disable trigger audit_log_no_update`;
    await db.sql`update admin.audit_log set reason = 'tampered' where id = 3`;
    await db.sql`alter table admin.audit_log enable trigger audit_log_no_update`;
    expect(await verifyAuditChain(db.db)).toEqual({ ok: false, checked: 3, firstBadId: 3 });
    expect(await verifyAuditChain(db.db, { to: 2 })).toMatchObject({ ok: true });
  });

  it("details with private field throws", async () => {
    expect(() => assertNoPrivateFields({ a: [{ amountPaisa: 1 }] })).toThrow(/amountPaisa/);
    await expect(append("c", { details: { nested: { phone: "+8801711111111" } } })).rejects.toThrow(/phone/);
    await expect(append("c", { details: { planId: "plus" } })).resolves.toBeTruthy();
  });

  it("filters work and export csv has no details column", async () => {
    await db.sql`truncate admin.audit_log restart identity`;
    const staff = "11111111-1111-4111-8111-111111111111";
    const fam = "22222222-2222-4222-8222-222222222222";
    await append("x.one", { staffId: staff, familyId: fam, reason: 'a, "b"', details: { secretish: "dets" } });
    await append("x.two", { staffId: staff });
    await append("y.one", { familyId: fam });

    const cfg = staffAuthConfig(testConfig());
    const auth = createStaffAuth({ db: db.db, clock: () => new Date(), ...cfg });
    const { token } = await auth.createInvite({ email: "boss@example.test", name: "Boss", role: "read_only" });
    const acc = await t.app.inject({
      method: "POST",
      url: "/admin/v1/auth/accept-invite",
      payload: { token, password: "a fine long passphrase" },
    });
    expect(acc.statusCode).toBe(200);
    // Staff without a session cannot read the log.
    expect((await t.app.inject({ method: "GET", url: "/admin/v1/audit" })).statusCode).toBe(401);

    const [s] = await db.sql<{ id: string }[]>`select id from admin.staff_users limit 1`;
    const { signStaffToken } = await import("../domain/staff-token.js");
    const sid = crypto.randomUUID();
    await db.sql`insert into admin.staff_sessions (id, staff_id, absolute_expires_at)
      values (${sid}, ${s!.id}, now() + interval '1 hour')`;
    const jwt = signStaffToken(cfg.jwtSecret, { sub: s!.id, sid, role: "read_only" }, Date.now()).token;
    const h = { authorization: `Bearer ${jwt}` };
    const get = (q: string) => t.app.inject({ method: "GET", url: `/admin/v1/audit${q}`, headers: h });

    const byStaff = (await get(`?staffId=${staff}`)).json<{ items: { action: string }[] }>();
    expect(byStaff.items.map((r) => r.action)).toEqual(["x.two", "x.one"]);
    expect((await get(`?familyId=${fam}`)).json().items).toHaveLength(2);
    expect((await get(`?action=y.one`)).json().items).toHaveLength(1);
    expect((await get(`?from=2999-01-01T00:00:00Z`)).json().items).toHaveLength(0);
    const page = (await get(`?familyId=${fam}&limit=1`)).json<{ items: unknown[]; nextCursor: number }>();
    expect(page.items).toHaveLength(1);
    const next = (await get(`?familyId=${fam}&limit=1&cursor=${page.nextCursor}`)).json();
    expect(next.items).toHaveLength(1);
    expect(next.nextCursor).toBeNull();

    const csv = await t.app.inject({ method: "GET", url: `/admin/v1/audit/export.csv?staffId=${staff}`, headers: h });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    const [header, ...lines] = csv.body.trim().split("\n");
    expect(header!.split(",")).not.toContain("details");
    expect(csv.body).not.toContain("dets");
    expect(lines).toHaveLength(2);
    expect(csv.body).toContain('"a, ""b"""');
  });
});
