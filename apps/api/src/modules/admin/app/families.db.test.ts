import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRIVATE_FIELDS } from "@amar-poribar/shared";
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
  for (const [i, name] of names.entries()) {
    const owner = await t.login(phones[i]!);
    const res = await t.app.inject({
      method: "POST",
      url: "/v1/families",
      headers: t.as(owner),
      payload: { name },
    });
    ids[name] = res.json<{ id: string }>().id;
    if (i === 0) {
      await t.app.inject({
        method: "POST",
        url: `/v1/families/${ids[name]}/transactions`,
        headers: t.as(owner),
        payload: { type: "expense", amountPaisa: 5000, note: "SENTINEL_NOTE_7f3a", occurredAt: NOW.toISOString() },
      });
    }
  }
  await db.sql`update families.families set plan = 'family_plus' where id = ${ids["Karim Family"]!}`.catch(() => {});
  staff = await staffToken("staff_owner", "owner@example.test");
});
afterAll(async () => {
  await t.close();
  await db.drop();
});

const rows = (r: { json(): unknown }) => (r.json() as { items: { name: string }[] }).items.map((i) => i.name);

describe("admin families", () => {
  it("requires a staff token with families.view", async () => {
    expect((await get("/families", {})).statusCode).toBe(401);
    const family = await t.login("+8801700000009");
    expect((await get("/families", t.as(family))).statusCode).toBe(401);
  });

  it("search by name", async () => {
    expect(rows(await get("/families?q=rahman"))).toEqual(["Rahman Family"]);
    expect(rows(await get("/families?q=family")).sort()).toEqual(["Karim Family", "Rahman Family"]);
  });

  it("search by last digits only", async () => {
    expect(rows(await get("/families?q=456"))).toEqual(["Rahman Family"]);
    expect(rows(await get("/families?q=567")).sort()).toEqual(["Karim Family"]);
    expect(rows(await get("/families?q=999"))).toEqual([]);
  });

  it("7 digit full number rejected as q", async () => {
    for (const q of ["1123456", "01711123456", "%2B8801711123456"]) {
      const r = await get(`/families?q=${q}`);
      expect(r.statusCode).toBe(400);
      expect(r.json().error.code).toBe("invalid_query");
    }
    expect(rows(await get("/families?q=12"))).toEqual([]); // under 3 digits is only a name search
  });

  it("filters", async () => {
    expect((await get("/families?status=suspended")).json().items).toEqual([]);
    expect(rows(await get("/families?status=no_owner"))).toEqual([]);
    expect((await get("/families?plan=free")).json().items.length).toBeGreaterThanOrEqual(1);
    expect((await get("/families?plan=nope")).json().items).toEqual([]);
    expect((await get("/families?quotaOver=90")).json().items).toEqual([]);
    expect((await get("/families?quotaOver=0")).json().items.length).toBe(3);
    expect((await get("/families?status=bogus")).statusCode).toBe(400);
  });

  it("pagination and sort", async () => {
    const first = await get("/families?sort=name&order=asc&limit=2");
    expect(rows(first)).toEqual(["Alam House", "Karim Family"]);
    const next = first.json().nextCursor as string;
    expect(next).toBeTruthy();
    const second = await get(`/families?sort=name&order=asc&limit=2&cursor=${next}`);
    expect(rows(second)).toEqual(["Rahman Family"]);
    expect(second.json().nextCursor).toBeNull();
    expect(rows(await get("/families?sort=name&order=desc"))[0]).toBe("Rahman Family");
    expect((await get("/families?limit=101")).statusCode).toBe(400);
    expect((await get("/families?cursor=garbage")).statusCode).toBe(400);
    expect((await get("/families?sort=members")).statusCode).toBe(200);
  });

  it("csv uses the same filters and only aggregate columns", async () => {
    const r = await get("/families.csv?q=rahman");
    expect(r.headers["content-type"]).toContain("text/csv");
    const lines = r.body.trim().split("\n");
    expect(lines[0]).toBe("familyId,name,memberCount,planId,aiUsed,aiQuota,status,lastActiveAt");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("Rahman Family");
  });

  it("detail masks phones", async () => {
    const r = await get(`/families/${ids["Rahman Family"]}`);
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d.members).toHaveLength(1);
    expect(d.members[0].phoneMasked).toBe("•••456");
    expect(d.members[0].initials.length).toBeLessThanOrEqual(2);
    expect(d.members[0]).not.toHaveProperty("displayName");
    expect(d.ownerPhoneMasked).toBe("•••456");
    expect(d.counts).toHaveProperty("ledger");
    expect(d.counts).toHaveProperty("comms");
    expect(d.counts).toHaveProperty("lending");
    expect(d.counts).toHaveProperty("shopping");
    expect(d.plan.planId).toBeTruthy();
    expect(d.quota).toMatchObject({ month: "2026-01" });
    expect(d.pendingInviteCount).toBe(0);
    expect(r.body).not.toMatch(/\+?8801\d{9}/);
    expect((await get("/families/00000000-0000-4000-8000-000000000000")).statusCode).toBe(404);
    expect((await get("/families/not-a-uuid")).statusCode).toBe(400);
  });

  it("audit entry on view but throttled", async () => {
    const id = ids["Karim Family"]!;
    const count = async (staffName?: string) =>
      Number(
        (
          await db.sql<
            { n: string }[]
          >`select count(*) n from admin.audit_log where action = 'family.viewed' and family_id = ${id}`
        )[0]!.n,
      ) + (staffName ? 0 : 0);
    await get(`/families/${id}`);
    await get(`/families/${id}`);
    expect(await count()).toBe(1);
    const other = await staffToken("read_only", "ro@example.test");
    await get(`/families/${id}`, other);
    expect(await count()).toBe(2);
    expect((await get("/families/00000000-0000-4000-8000-000000000000")).statusCode).toBe(404);
    const [chain] = await db.sql<{ ok: boolean }[]>`
      select coalesce(bool_and(prev_hash = p), true) ok from (select prev_hash, coalesce(lag(hash) over (order by id), repeat('0', 64)) p from admin.audit_log) x`;
    expect(chain!.ok).toBe(true);
  });

  it("no private field in response", async () => {
    const urls = ["/families", "/families.csv", `/families/${ids["Rahman Family"]}`];
    const walk = (v: unknown, path = ""): string[] =>
      v && typeof v === "object"
        ? Object.entries(v).flatMap(([k, x]) => [
            ...((PRIVATE_FIELDS as readonly string[]).includes(k) ? [`${path}.${k}`] : []),
            ...walk(x, `${path}.${k}`),
          ])
        : [];
    for (const u of urls) {
      const r = await get(u);
      expect(r.statusCode).toBe(200);
      expect(r.body).not.toMatch(/SENTINEL_|\+?8801\d{9}/);
      if (u !== "/families.csv") expect(walk(r.json())).toEqual([]);
    }
  });
});
