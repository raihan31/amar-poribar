import { randomInt, randomUUID } from "node:crypto";
import { DELETED_USER_ID } from "@amar-poribar/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, type TestApp } from "../../../../tests/support/app-test.js";
import { addMember, createFamily, memberId, send } from "../../../../tests/support/comms-test.js";
import { createTestDb, type OwnedTestDb } from "../../../../tests/support/db-test.js";
import { createPrivacyHooks, type PrivacyHooks } from "../../../platform/privacy-hooks.js";
import { MemoryObjectStorage } from "../../../platform/storage/memory.js";
import { storageKeys } from "../../../platform/storage/keys.js";

/**
 * T-PRIV-04: one user with data in every module is erased through the real request, sweep and hooks, then each
 * row of the table in `erase-contract.md` is asserted.
 */
const DAY = 24 * 3600_000;
const NAME = "Zubayer-Sentinel-Name";
const NOTE = "SENTINEL-PRIVATE-NOTE";
const MSG = "SENTINEL-CHAT-BODY";
const INBOX = "SENTINEL-INBOX-BODY";
const KEPT_NOTE = "kept shared note";

let db: OwnedTestDb;
let t: TestApp;
let hooks: PrivacyHooks;
let storage: MemoryObjectStorage;
let now = new Date("2027-03-01T06:00:00.000Z");

const newPhone = () => `0171${String(randomInt(0, 10_000_000)).padStart(7, "0")}`;

async function user(phone = newPhone()) {
  const tok = await t.login(phone);
  return { tok, id: await memberId(t, tok), phone };
}

async function txn(
  familyId: string,
  createdBy: string,
  o: { isPrivate?: boolean; paidBy?: string | null; note?: string | null } = {},
) {
  const id = randomUUID();
  await db.sql`insert into ledger.transactions (id, family_id, type, amount_paisa, occurred_at, created_by, paid_by_user_id, note, is_private)
    values (${id}, ${familyId}, 'expense', 5000, ${now.toISOString()}::timestamptz, ${createdBy}, ${o.paidBy ?? createdBy}, ${o.note ?? null}, ${o.isPrivate ?? false})`;
  return id;
}

beforeAll(async () => {
  db = await createTestDb();
  hooks = createPrivacyHooks();
  storage = new MemoryObjectStorage();
  t = await buildTestApp({ db: db.db, sql: db.sql, privacyHooks: hooks, storage, clock: () => now });
});

afterAll(async () => {
  await t?.close();
  await db?.drop();
});

describe("erase hooks contract (FR-PRIV-04, AC-28)", () => {
  let target: Awaited<ReturnType<typeof user>>;
  let other: Awaited<ReturnType<typeof user>>;
  let shared: string;
  let solo: string;
  let privateTxn: string;
  let sharedTxn: string;
  let othersTxnPaidByTarget: string;
  let controlTxn: string;
  let requestId: string;

  beforeAll(async () => {
    other = await user();
    target = await user();
    shared = await createFamily(t, other.tok);
    await addMember(t, other.tok, target.tok, shared);
    solo = await createFamily(t, target.tok);
    await t.drain();
    await db.sql`update identity.users set name = ${NAME}, locale = 'en' where id = ${target.id}`;
    // ledger
    privateTxn = await txn(shared, target.id, { isPrivate: true, note: NOTE });
    await storage.putObject(storageKeys.receipt(shared, privateTxn), new Uint8Array([1]), "image/jpeg");
    sharedTxn = await txn(shared, target.id, { note: KEPT_NOTE });
    othersTxnPaidByTarget = await txn(shared, other.id, { paidBy: target.id });
    controlTxn = await txn(shared, other.id);
    await txn(solo, target.id);
    // comms
    const [conv] = await db.sql<
      { id: string }[]
    >`select id from comms.conversations where family_id = ${shared} and kind = 'group'`;
    expect((await send(t, target.tok, `/v1/conversations/${conv!.id}/messages`, MSG)).statusCode).toBe(201);
    // notifications
    await db.sql`insert into notifications.inbox_items (user_id, family_id, kind, title, body, speech_text)
      values (${target.id}, ${shared}, 'invite', 't', ${INBOX}, 's')`;
    await db.sql`insert into notifications.preferences (user_id) values (${target.id})`;
    // recurring
    await db.sql`insert into recurring.recurring_templates (family_id, name, amount_paisa, day_of_month, starts_on, created_by)
      values (${shared}, 'rent', 1000, 5, '2027-01-01', ${target.id})`;
    // identity
    await db.sql`insert into identity.devices (user_id, device_id, platform) values (${target.id}, 'd1', 'android')`;
    await db.sql`insert into identity.consents (user_id, kind, version, locale) values (${target.id}, 'privacy_policy', 'v1', 'bn')`;
    // families: an invite sent to the user's phone, one the user created
    const rows = await db.sql<{ phone: string }[]>`select phone from identity.users where id = ${target.id}`;
    const phone = rows[0]?.phone ?? "";
    await db.sql`insert into families.family_invites (family_id, token, phone, created_by, expires_at)
      values (${shared}, ${randomUUID()}, ${phone}, ${other.id}, ${new Date(now.getTime() + DAY).toISOString()}::timestamptz),
             (${shared}, ${randomUUID()}, null, ${target.id}, ${new Date(now.getTime() + DAY).toISOString()}::timestamptz)`;
    // privacy export record keeps counts only
    const res = await t.app.inject({
      method: "POST",
      url: "/v1/me/erasure",
      headers: t.as(target.tok),
      payload: { confirmLast3: target.phone.slice(-3) },
    });
    expect(res.statusCode).toBe(202);
    requestId = res.json<{ requestId: string }>().requestId;
    // The confirmation card and the other handlers run when the request is made, long before the erasure.
    await t.drain();
    now = new Date(now.getTime() + 31 * DAY);
    await t.jobs.send("privacy.erasure-sweep", {});
    await t.drain();
  });

  it("after erasure no row anywhere contains the user's phone, name or sentinel strings seeded in notes/messages", async () => {
    const [req] = await db.sql<{ status: string }[]>`select status from privacy.requests where id = ${requestId}`;
    expect(req!.status).toBe("done");
    const tables = await db.sql<{ s: string; t: string }[]>`
      select schemaname as s, tablename as t from pg_tables
      where schemaname not in ('pg_catalog', 'information_schema', 'public', 'drizzle')`;
    const needles = [target.phone.slice(1), NAME, NOTE, MSG, INBOX];
    const hits: string[] = [];
    for (const { s, t: tbl } of tables) {
      const rows = await db.sql.unsafe<{ r: string }[]>(`select x::text as r from "${s}"."${tbl}" x`);
      for (const { r } of rows) {
        for (const n of needles) if (r.includes(n)) hits.push(`${s}.${tbl} has ${n}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("identity: sessions, devices, consents, otp deleted; user row anonymised and kept", async () => {
    const q = async (sql: string) => (await db.sql.unsafe<{ n: string }[]>(sql))[0]!.n;
    expect(await q(`select count(*) n from identity.sessions where user_id = '${target.id}'`)).toBe("0");
    expect(await q(`select count(*) n from identity.devices where user_id = '${target.id}'`)).toBe("0");
    expect(await q(`select count(*) n from identity.consents where user_id = '${target.id}'`)).toBe("0");
    const [u] = await db.sql<{ phone: string; name: string | null; locale: string; erased_at: Date | null }[]>`
      select phone, name, locale, erased_at from identity.users where id = ${target.id}`;
    expect(u!.phone).toBe(`erased:${target.id}`);
    expect(u!.name).toBeNull();
    expect(u!.locale).toBe("bn");
    expect(u!.erased_at).not.toBeNull();
  });

  it("families: memberships and invites removed, other members kept, solo family deleted", async () => {
    const members = await db.sql<
      { user_id: string }[]
    >`select user_id from families.family_members where family_id = ${shared}`;
    expect(members.map((m) => m.user_id)).toEqual([other.id]);
    expect(
      await db.sql`select 1 from families.family_invites where created_by = ${target.id} or phone is not null`,
    ).toHaveLength(0);
    expect(await db.sql`select 1 from families.families where id = ${solo}`).toHaveLength(0);
    expect(await db.sql`select 1 from ledger.transactions where family_id = ${solo}`).toHaveLength(0);
    expect(await db.sql`select 1 from families.families where id = ${shared}`).toHaveLength(1);
  });

  it("ledger: private rows and receipts deleted, shared rows keep amounts with the deleted-user id", async () => {
    expect(await db.sql`select 1 from ledger.transactions where id = ${privateTxn}`).toHaveLength(0);
    expect(storage.objects.has(storageKeys.receipt(shared, privateTxn))).toBe(false);
    const rows = await db.sql<
      { id: string; created_by: string; paid_by_user_id: string; amount_paisa: string; note: string | null }[]
    >`
      select id, created_by, paid_by_user_id, amount_paisa, note from ledger.transactions where family_id = ${shared}`;
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(sharedTxn)).toMatchObject({
      created_by: DELETED_USER_ID,
      paid_by_user_id: DELETED_USER_ID,
      amount_paisa: "5000",
    });
    expect(byId.get(othersTxnPaidByTarget)).toMatchObject({ created_by: other.id, paid_by_user_id: DELETED_USER_ID });
    expect(byId.get(controlTxn)).toMatchObject({ created_by: other.id, paid_by_user_id: other.id });
    expect(rows.some((r) => r.created_by === target.id || r.paid_by_user_id === target.id)).toBe(false);
  });

  it("comms, notifications and recurring follow the table", async () => {
    const [m] = await db.sql<{ body: string | null; meta: Record<string, unknown> }[]>`
      select body, meta from comms.messages where sender_id = ${target.id}`;
    expect(m).toMatchObject({ body: null, meta: { sender_erased: true } });
    expect(await db.sql`select 1 from notifications.inbox_items where user_id = ${target.id}`).toHaveLength(0);
    expect(await db.sql`select 1 from notifications.preferences where user_id = ${target.id}`).toHaveLength(0);
    const rec = await db.sql<
      { created_by: string }[]
    >`select created_by from recurring.recurring_templates where family_id = ${shared}`;
    expect(rec).toEqual([{ created_by: DELETED_USER_ID }]);
  });

  it("each module's report lists counts", async () => {
    const rows = await db.sql<{ module: string; status: string; report: Record<string, Record<string, unknown>> }[]>`
      select module, status, report from privacy.erase_progress where request_id = ${requestId}`;
    const modules = rows.map((r) => r.module).sort();
    for (const expected of ["comms", "families", "identity", "ledger", "notifications", "privacy", "recurring"]) {
      expect(modules, expected).toContain(expected);
    }
    for (const r of rows) {
      expect(r.status, r.module).toBe("done");
      const leaves: unknown[] = [];
      const walk = (v: unknown) => (v && typeof v === "object" ? Object.values(v).forEach(walk) : leaves.push(v));
      walk(r.report);
      expect(leaves.length, r.module).toBeGreaterThan(0);
      expect(
        leaves.every((x) => typeof x === "number"),
        r.module,
      ).toBe(true);
    }
    const ledger = rows.find((r) => r.module === "ledger")!.report;
    expect(ledger.deleted).toMatchObject({ private_transactions: 1, attachments: 1 });
    expect(rows.find((r) => r.module === "families")!.report.deleted).toMatchObject({ memberships: 2, families: 1 });
  });

  it("sentinel id constant exported from shared", () => {
    expect(DELETED_USER_ID).toBe("00000000-0000-0000-0000-000000000000");
  });

  it("orphan rules: oldest admin, else oldest member becomes owner; an empty family is deleted", async () => {
    const run = async (id: string) => {
      const hook = hooks.eraseHooks().find((h) => h.module === "families")!;
      return hook.fn(id, { requestId: randomUUID(), now });
    };
    const mk = async (roles: [string, string][]) => {
      const fam = randomUUID();
      await db.sql`insert into families.families (id, name, created_by) values (${fam}, 'f', ${DELETED_USER_ID})`;
      const ids: string[] = [];
      let i = 0;
      for (const [, role] of roles) {
        const u = await user();
        ids.push(u.id);
        await db.sql`insert into families.family_members (family_id, user_id, role, joined_at)
          values (${fam}, ${u.id}, ${role}::families.role, ${new Date(now.getTime() + i++ * 1000).toISOString()}::timestamptz)`;
      }
      return { fam, ids };
    };
    const a = await mk([
      ["a", "owner"],
      ["b", "member"],
      ["c", "admin"],
      ["d", "admin"],
    ]);
    await run(a.ids[0]!);
    const roleOf = async (fam: string, id: string) =>
      (
        await db.sql<
          { role: string }[]
        >`select role::text from families.family_members where family_id = ${fam} and user_id = ${id}`
      )[0]?.role;
    expect(await roleOf(a.fam, a.ids[2]!)).toBe("owner");
    expect(await roleOf(a.fam, a.ids[3]!)).toBe("admin");
    const b = await mk([
      ["a", "owner"],
      ["b", "member"],
      ["c", "viewer"],
    ]);
    await run(b.ids[0]!);
    expect(await roleOf(b.fam, b.ids[1]!)).toBe("owner");
    const c = await mk([["a", "owner"]]);
    await run(c.ids[0]!);
    expect(await db.sql`select 1 from families.families where id = ${c.fam}`).toHaveLength(0);
  });
});
