import { describe, expect, it, vi } from "vitest";
import { buildTestApp } from "../../../tests/support/app-test.js";
import { withTestDb } from "../../../tests/support/db-test.js";
import { queryRepo } from "../ledger/infra/query-repo.js";

async function setup(t: Awaited<ReturnType<typeof buildTestApp>>, phone: string) {
  const owner = await t.login(phone);
  const res = await t.app.inject({ method: "POST", url: "/v1/families", headers: t.as(owner), payload: { name: "F" } });
  return { owner, familyId: res.json<{ id: string }>().id };
}

const csvUrl = (familyId: string, q: string) => `/v1/families/${familyId}/reports/export.csv?${q}`;

describe("export csv (db)", () => {
  it("csv has BOM and header", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t, "01711111111");
      const res = await t.app.inject({ method: "GET", url: csvUrl(familyId, "month=2026-01"), headers: t.as(owner) });
      expect(res.statusCode).toBe(200);
      expect(res.body.startsWith("﻿Date,Type,")).toBe(true);
      expect(res.body.split("\r\n")[0]).toMatch(/,Note,Source,Split group$/);
      await t.close();
    });
  });

  it("csv excludes other members' private entries", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t, "01711111111");
      const member = await t.login("01722222222");
      const inv = await t.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/invites`,
        headers: t.as(owner),
        payload: { role: "member" },
      });
      await t.app.inject({
        method: "POST",
        url: `/v1/invites/${inv.json<{ token: string }>().token}/accept`,
        headers: t.as(member),
      });
      for (const [note, isPrivate] of [
        ["shared-row", false],
        ["secret-row", true],
      ] as const) {
        const r = await t.app.inject({
          method: "POST",
          url: `/v1/families/${familyId}/transactions`,
          headers: t.as(owner),
          payload: { type: "expense", amountPaisa: 100, occurredAt: "2026-01-10T06:00:00.000Z", note, isPrivate },
        });
        expect(r.statusCode).toBe(201);
      }
      const res = await t.app.inject({ method: "GET", url: csvUrl(familyId, "month=2026-01"), headers: t.as(member) });
      expect(res.body).toContain("shared-row");
      expect(res.body).not.toContain("secret-row");
      await t.close();
    });
  });

  it("range over 24 months returns 400", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t, "01711111111");
      const res = await t.app.inject({
        method: "GET",
        url: csvUrl(familyId, "from=2024-01&to=2026-06"),
        headers: t.as(owner),
      });
      expect(res.statusCode).toBe(400);
      await t.close();
    });
  });

  it("xlsx returns 501 while the flag is off", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t, "01711111111");
      for (const ext of ["xlsx", "pdf"]) {
        const res = await t.app.inject({
          method: "GET",
          url: `/v1/families/${familyId}/reports/export.${ext}`,
          headers: t.as(owner),
        });
        expect(res.statusCode).toBe(501);
        expect(res.json<{ error: { code: string; message: string } }>().error).toMatchObject({
          code: "not_implemented",
          message: "Excel and PDF export arrive in phase 3",
        });
      }
      await t.close();
    });
  });

  it("csv for 5,000 rows streams without loading all rows", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const { owner, familyId } = await setup(t, "01711111111");
      const userId = (await sql<{ id: string }[]>`select id from identity.users limit 1`)[0]!.id;
      await sql`
        insert into ledger.transactions (id, family_id, type, amount_paisa, occurred_at, created_by, paid_by_user_id, hlc, note)
        select gen_random_uuid(), ${familyId}::uuid, 'expense', 100 + n, '2026-01-05T00:00:00Z'::timestamptz + n * interval '1 minute', ${userId}::uuid, ${userId}::uuid, 'h' || n, 'row' || n
        from generate_series(1, 5000) n`;
      const spy = vi.spyOn(queryRepo, "listVisible");
      const res = await t.app.inject({ method: "GET", url: csvUrl(familyId, "month=2026-01"), headers: t.as(owner) });
      expect(res.statusCode).toBe(200);
      expect(res.body.split("\r\n").length).toBe(5002); // header + 5000 rows + trailing empty
      const limits = spy.mock.calls.map((c) => c[3].limit);
      expect(limits.every((l) => l === 1000)).toBe(true);
      expect(limits.length).toBe(6); // five full pages plus the empty one that ends the walk
      spy.mockRestore();
      await t.close();
    });
  });
});
