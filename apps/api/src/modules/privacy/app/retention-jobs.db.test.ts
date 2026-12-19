import { randomUUID } from "node:crypto";
import { INBOX_KINDS } from "@amar-poribar/shared";
import { describe, expect, it } from "vitest";
import { buildTestApp, FIXED_NOW, type TestApp, type Tokens } from "../../../../tests/support/app-test.js";
import { withTestDb } from "../../../../tests/support/db-test.js";
import * as R from "../domain/retention.js";
import { getRetentionStatus, runRetention, RETENTION_JOB, type RetentionPorts } from "./retention-jobs.js";

const DAY = 24 * 3600_000;
const ago = (ms: number) => new Date(FIXED_NOW.getTime() - ms).toISOString();

async function createFamily(t: TestApp, tokens: Tokens): Promise<string> {
  const res = await t.app.inject({
    method: "POST",
    url: "/v1/families",
    headers: t.as(tokens),
    payload: { name: "পরিবার" },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ id: string }>().id;
}

describe("retention jobs (db)", () => {
  it("constants match the policy", () => {
    expect([R.SOFT_DELETED_TRANSACTION_DAYS, R.MEDIA_DAYS, R.CALL_LOG_DAYS, R.INBOX_DAYS]).toEqual([30, 180, 90, 90]);
    expect([R.INVITE_DAYS, R.OTP_HOURS, R.EXPORT_FILE_DAYS, R.AI_LOG_DAYS]).toEqual([30, 24, 7, 90]);
  });

  it("purges by the policy windows and records the run", async () => {
    await withTestDb(async ({ db, sql }) => {
      const t = await buildTestApp({ db, sql });
      const owner = await t.login("01711111111");
      const familyId = await createFamily(t, owner);
      const userId = ((await sql`select id from identity.users limit 1`) as unknown as { id: string }[])[0]!.id;

      // Soft-deleted transactions at 29 and 31 days.
      const base = `/v1/families/${familyId}/transactions`;
      const ids: string[] = [];
      for (const days of [29, 31]) {
        const c = await t.app.inject({
          method: "POST",
          url: base,
          headers: t.as(owner),
          payload: { type: "expense", amountPaisa: 5000, occurredAt: "2026-01-10T06:00:00.000Z" },
        });
        const id = c.json<{ id: string }>().id;
        expect((await t.app.inject({ method: "DELETE", url: `${base}/${id}`, headers: t.as(owner) })).statusCode).toBe(
          204,
        );
        await sql`update ledger.transactions set deleted_at = ${ago(days * DAY)} where id = ${id}`;
        ids.push(id);
      }
      // Invites: expired 29 and 31 days ago.
      for (const [i, days] of [29, 31].entries()) {
        await sql`insert into families.family_invites (family_id, token, created_by, expires_at)
          values (${familyId}, ${`tok-${i}`}, ${userId}, ${ago(days * DAY)})`;
      }
      // OTP challenges created 23h and 25h ago.
      for (const [i, hours] of [23, 25].entries()) {
        await sql`insert into identity.otp_challenges (phone_hash, code_hash, created_at, expires_at)
          values (${`ph${i}`}, 'c', ${ago(hours * 3600_000)}, ${ago(hours * 3600_000 - 300_000)})`;
      }
      // Inbox at 89 and 91 days.
      for (const days of [89, 91]) {
        await sql`insert into notifications.inbox_items (user_id, kind, title, body, speech_text, created_at)
          values (${userId}, ${INBOX_KINDS[0]}, 't', 'b', 's', ${ago(days * DAY)})`;
      }

      // Call records at 89 and 91 days.
      for (const days of [89, 91]) {
        await sql`insert into comms.call_sessions (id, family_id, initiator_id, started_at, ended_at)
          values (${randomUUID()}, ${familyId}, ${userId}, ${ago(days * DAY)}, ${ago(days * DAY)})`;
      }

      await t.jobs.send(RETENTION_JOB, {});

      const left = await sql`select id from ledger.transactions where id = any(${ids})`;
      expect(left.map((r) => r["id"] as string)).toEqual([ids[0]]); // 29 days kept, 31 purged
      expect(await sql`select 1 from families.family_invites where token like 'tok-%'`).toHaveLength(1);
      expect(await sql`select 1 from identity.otp_challenges where phone_hash like 'ph%'`).toHaveLength(1);
      expect(await sql`select 1 from comms.call_sessions`).toHaveLength(1);
      expect(await sql`select 1 from notifications.inbox_items where kind = ${INBOX_KINDS[0]}`).toHaveLength(1);

      const runs = await sql`select results from privacy.retention_runs`;
      expect(runs).toHaveLength(1);
      const status = await getRetentionStatus(db);
      expect(status.lastRunAt).toBe(FIXED_NOW.toISOString());
      expect(status.failed).toEqual([]);
      expect(status.counts).toMatchObject({ transactions: 1, invites: 1, otp: 1, inbox: 1, callLog: 1 });
      await t.close();
    });
  });

  it("one failure does not stop others and is recorded", async () => {
    await withTestDb(async ({ db }) => {
      const calls: string[] = [];
      const ok = (name: string) => async () => (calls.push(name), 3);
      const ports: RetentionPorts = {
        purgeDeletedTransactions: async () => {
          calls.push("transactions");
          throw new Error("boom");
        },
        purgeExpiredInvites: ok("invites"),
        purgeOtpChallenges: ok("otp"),
        purgeInbox: ok("inbox"),
        purgeComms: async () => (calls.push("comms"), { media: 1, calls: 2 }),
        purgeExports: ok("exports"),
      };
      const results = await runRetention({ db, clock: () => FIXED_NOW, ports });
      expect(calls).toEqual(["transactions", "invites", "otp", "inbox", "comms", "exports"]);
      expect(results["transactions"]).toEqual({ ok: false, error: "boom" });
      expect(results["callLog"]).toEqual({ ok: true, count: 2 });
      const status = await getRetentionStatus(db);
      expect(status.failed).toEqual(["transactions"]);
      expect(status.counts["transactions"]).toBeNull();
      expect(status.counts["invites"]).toBe(3);
    });
  });
});
