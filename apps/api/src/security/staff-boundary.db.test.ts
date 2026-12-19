import { SENTINEL_PREFIXES } from "@amar-poribar/shared";
import { seedSentinelFamily, SENTINEL_PHONES, type SentinelFamily } from "@amar-poribar/fixtures";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, FIXED_NOW, type TestApp } from "../../tests/support/app-test.js";
import { testConfig } from "../../tests/support/config.js";
import { createTestDb, type OwnedTestDb } from "../../tests/support/db-test.js";
import { POLICY_VERSION } from "../modules/identity/index.js";
import { signStaffToken } from "../modules/admin/domain/staff-token.js";
import { staffAuthConfig } from "../modules/admin/index.js";
import {
  adminOperations,
  crawl,
  leaksIn,
  findLeaks,
  loadOpenApi,
  missingFixtures,
  missingMessage,
  type LeakRules,
  type Observation,
} from "../modules/admin/test-helpers/crawler.js";
import { ADMIN_ROUTE_MAP, type AdminCtx } from "./admin-route-map.js";
import { MemoryObjectStorage } from "../platform/storage/memory.js";

/** AC-31 staff data boundary crawler: no `/admin/v1` response, header, CSV export or audit entry holds private data. */

const doc = loadOpenApi(new URL("../../openapi.json", import.meta.url));
const ops = adminOperations(doc);
let db: OwnedTestDb;
let t: TestApp;
let fam: SentinelFamily;
let rules: LeakRules;
let observations: Observation[] = [];

async function staffToken(role: string, email: string): Promise<{ id: string; token: string }> {
  const [u] = await db.sql<{ id: string }[]>`
    insert into admin.staff_users (email, name, role, password_hash, totp_enabled)
    values (${email}, ${email}, ${role}, 'x', true) returning id`;
  const at = FIXED_NOW.getTime();
  const [s] = await db.sql<{ id: string }[]>`
    insert into admin.staff_sessions (staff_id, created_at, last_seen_at, absolute_expires_at)
    values (${u!.id}, ${FIXED_NOW.toISOString()}::timestamptz, ${FIXED_NOW.toISOString()}::timestamptz,
            ${new Date(at + 8 * 3_600_000).toISOString()}::timestamptz) returning id`;
  const cfg = staffAuthConfig(testConfig());
  return { id: u!.id, token: signStaffToken(cfg.jwtSecret, { sub: u!.id, sid: s!.id, role }, at).token };
}

beforeAll(async () => {
  db = await createTestDb();
  const storage = new MemoryObjectStorage();
  t = await buildTestApp({ db: db.db, sql: db.sql, storage });
  fam = await seedSentinelFamily({
    call: async (method, url, opts) => {
      const res = await t.app.inject({
        method,
        url,
        payload: opts?.body as object | undefined,
        ...(opts?.token ? { headers: { authorization: `Bearer ${opts.token}` } } : {}),
      });
      let body: unknown = res.body;
      try {
        body = JSON.parse(res.body);
      } catch {
        /* not JSON */
      }
      return { status: res.statusCode, body };
    },
    login: async (phone) => (await t.login(phone)).accessToken,
    sql: (s, ...v) => db.sql(s, ...(v as never[])),
    putObject: (key, bytes, mime) => storage.putObject(key, bytes, mime),
    drain: () => t.drain(),
    policyVersion: POLICY_VERSION,
  });
  await t.drain();
  rules = { sentinels: [...fam.sentinels, ...fam.privateIds], phones: fam.phones };

  const owner = await staffToken("staff_owner", "owner@staff.test");
  const readOnly = await staffToken("read_only", "readonly@staff.test");
  const spare = await staffToken("support", "spare@staff.test");
  const target = await staffToken("support", "target@staff.test");
  const ctx: AdminCtx = { fam, targetStaffId: target.id, selfStaffId: owner.id };
  observations = await crawl({
    app: t.app,
    ops,
    map: ADMIN_ROUTE_MAP,
    ctx,
    tokens: { staff_owner: owner.token, read_only: readOnly.token },
    spareToken: spare.token,
  });
});
afterAll(async () => {
  await t.close();
  await db.drop();
});

describe("AC-31 staff data boundary", () => {
  it("AC-31 every /admin/v1 operation of openapi.json has a crawler fixture", () => {
    expect(ops.length).toBeGreaterThan(25);
    const missing = missingFixtures(ops, ADMIN_ROUTE_MAP);
    expect(missing, missingMessage(missing)).toEqual([]);
  });

  it("AC-31 the crawler called every operation and the fixture family is planted", () => {
    const called = new Set(observations.map((o) => o.key));
    expect(ops.filter((o) => !called.has(o.key)).map((o) => o.key)).toEqual([]);
    expect(fam.sentinels.every((s) => SENTINEL_PREFIXES.some((p) => s.startsWith(p)))).toBe(true);
    // The planted data really is in the database (the crawl is not trivially clean).
    return db.sql<{ n: number }[]>`
      select count(*)::int n from ledger.transactions where note like 'SENTINEL_NOTE_%'`.then((r) =>
      expect(r[0]!.n).toBe(1),
    );
  });

  it("AC-31 staff routes answer (no route crashed)", () => {
    const crashed = observations.filter((o) => o.status >= 500).map((o) => `${o.key} as ${o.as}: ${o.status}`);
    expect(crashed).toEqual([]);
    const ok = observations.filter((o) => o.as === "staff_owner" && o.status === 200).length;
    expect(ok).toBeGreaterThan(15);
  });

  it("AC-31 no response body, header or CSV contains a sentinel or a full phone number", () => {
    expect(leaksIn(observations, rules)).toEqual([]);
  });

  it("AC-31 no audit entry contains a sentinel or a full phone number", async () => {
    const rows = await db.sql<{ r: string }[]>`select row_to_json(a)::text as r from admin.audit_log a`;
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.flatMap((r) => findLeaks("admin.audit_log", r.r, rules))).toEqual([]);
  });

  it("AC-31 phones appear only as bullets plus 3 digits", () => {
    const bad: string[] = [];
    let masked = 0;
    const walk = (v: unknown, where: string) => {
      if (Array.isArray(v)) v.forEach((x) => walk(x, where));
      else if (v && typeof v === "object")
        for (const [k, x] of Object.entries(v)) {
          if (/phone/i.test(k) && typeof x === "string") {
            if (/^•••\d{3}$/.test(x)) masked++;
            else bad.push(`${where}: ${k}=${x}`);
          } else walk(x, where);
        }
    };
    for (const o of observations) {
      const body = o.text.slice(o.text.indexOf("\n", o.text.indexOf("\n") + 1) + 1);
      try {
        walk(JSON.parse(body), o.key);
      } catch {
        /* CSV or empty */
      }
    }
    expect(bad).toEqual([]);
    expect(masked).toBeGreaterThan(0);
    expect(SENTINEL_PHONES.length).toBe(3);
  });
});
