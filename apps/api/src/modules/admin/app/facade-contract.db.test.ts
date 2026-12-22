import { describe, expect, it } from "vitest";
import { buildTestApp, FIXED_NOW } from "../../../../tests/support/app-test.js";
import { withTestDb } from "../../../../tests/support/db-test.js";
import { PRIVATE_FIELDS } from "@amar-poribar/shared";
import { createAdminUsage } from "../../ai/infra/admin-usage.js";
import { createAdminFacade as createFamiliesAdmin } from "../../families/app/admin-facade.js";
import { createAggregates } from "../../families/app/aggregates.js";
import { getDeliveryHealth } from "../../notifications/infra/delivery-health.js";
import { getOtpHealth } from "../../identity/infra/otp-health.js";
import { getLedgerCounts } from "../../ledger/infra/staff-counts.js";
import { createPrivacyAdmin } from "../../privacy/infra/admin-facade.js";
import { getSystemHealth } from "../../../platform/health/system-health.js";

const identity = {
  getUserBasics: async () => ({ id: "u", name: "Rahim Uddin", phone: "+8801711111111" }),
  maskPhone: (p: string) => `${p.slice(0, 6)}*****${p.slice(-2)}`,
};

describe("@staff-safe facades (db)", () => {
  it("returns aggregates with masked people and no private field names", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const created = await t.app.inject({
        method: "POST",
        url: "/v1/families",
        headers: t.as(owner),
        payload: { name: "পরিবার" },
      });
      const familyId = created.json<{ id: string }>().id;
      await t.app.inject({
        method: "POST",
        url: `/v1/families/${familyId}/transactions`,
        headers: t.as(owner),
        payload: { type: "expense", amountPaisa: 5000, occurredAt: "2026-01-10T06:00:00.000Z" },
      });

      const deps = {
        db,
        bus: undefined as never,
        identity: identity as never,
        clock: () => FIXED_NOW,
        publicWebUrl: "http://x",
      };
      const aggregates = createAggregates({ db, identity: identity as never, lastActivity: async () => FIXED_NOW });
      const families = createFamiliesAdmin(deps, aggregates);

      const list = await families.listFamiliesForAdmin({ limit: 10 });
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({ familyId, memberCount: 1, status: "active" });
      const detail = await families.getFamilyForAdmin(familyId);
      expect(detail?.members[0]?.initials).toBe("RU");
      expect(detail?.pendingInviteCount).toBe(0);
      expect(await families.getFamilyForAdmin("00000000-0000-4000-8000-000000000000")).toBeNull();
      expect(await families.adminScheduleDeletion(familyId)).toEqual({ ok: true });

      const walk = (v: unknown, path = ""): string[] =>
        v && typeof v === "object" && !(v instanceof Date)
          ? Object.entries(v).flatMap(([k, x]) => [
              ...((PRIVATE_FIELDS as readonly string[]).includes(k) ? [`${path}.${k}`] : []),
              ...walk(x, `${path}.${k}`),
            ])
          : [];
      expect(walk(list)).toEqual([]);
      expect(walk(detail)).toEqual([]);

      expect(await getLedgerCounts(db, familyId, FIXED_NOW)).toEqual({ transactionCountLast30d: 1 });
      expect(
        (await getOtpHealth(db, { from: new Date(0), to: new Date(FIXED_NOW.getTime() + 864e5) })).issued,
      ).toBeGreaterThan(0);
      expect(await getDeliveryHealth(db, { from: "2026-01-01", to: "2026-01-31" })).toEqual({ channels: [] });
      expect((await getSystemHealth(db)).metrics).toEqual({});

      await sql`insert into ai.ai_usage (family_id, month, feature, requests, input_tokens, output_tokens)
        values (${familyId}, '2026-01', 'parse', 4, 1000000, 100000)`;
      const usage = createAdminUsage(db);
      expect(await usage.getUsageSummary(familyId, "2026-01")).toMatchObject({
        requests: 4,
        inputTokens: 1000000,
        outputTokens: 100000,
        costPaisa: 18000,
      });
      expect((await usage.getCostSummary("2026-01")).perActiveFamilyPaisa).toBe(18000);

      const userId = ((await sql`select id from identity.users limit 1`) as unknown as { id: string }[])[0]!.id;
      await sql`insert into privacy.requests (user_id, kind, step, due_at) values (${userId}, 'export', 'queued', now() + interval '30 days')`;
      const privacy = createPrivacyAdmin({ db, clock: () => FIXED_NOW, identity });
      const [req] = await privacy.listRequestsForAdmin();
      expect(req).toMatchObject({ personInitials: "RU", status: "open" });
      expect(req?.personPhoneMasked).not.toContain("1711111111");
      await expect(privacy.adminAdvance(req!.requestId, "generating")).resolves.toEqual({ ok: true });
      await expect(privacy.adminReject(req!.requestId, "invalid")).resolves.toEqual({ ok: true });
      await expect(privacy.adminReject(req!.requestId, "again")).rejects.toMatchObject({ status: 409 });
    });
  });
});
