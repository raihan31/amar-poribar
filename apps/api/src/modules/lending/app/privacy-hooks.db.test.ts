import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { withTestDb, type TestDb } from "../../../../tests/support/db-test.js";
import { createPrivacyHooks } from "../../../platform/privacy-hooks.js";
import { eraseUser, exportUserData, registerLendingPrivacyHooks } from "./privacy-hooks.js";
import { privacyRepo } from "../infra/reminders.repo.js";

async function dhar(f: TestDb, createdBy: string, familyId: string, isPrivate = false) {
  const id = randomUUID();
  await f.sql`insert into lending.dhar (id, family_id, direction, person_name, amount_paisa, date, is_private, created_by)
    values (${id}, ${familyId}, 'to_give', 'রহিম', 5000, '2026-01-01', ${isPrivate}, ${createdBy})`;
  return id;
}

describe("lending privacy hooks", () => {
  it("export own", async () => {
    await withTestDb(async (f) => {
      const me = randomUUID();
      const other = randomUUID();
      const family = randomUUID();
      const mine = await dhar(f, me, family, true);
      await dhar(f, other, family);
      await f.sql`insert into lending.dhar_repayments (dhar_id, amount_paisa, paid_on, created_by) values (${mine}, 1000, '2026-01-05', ${me})`;
      const out = await exportUserData(f.db, me);
      expect(out.dhar.map((d) => d.id)).toEqual([mine]);
      expect(out.repayments).toHaveLength(1);
      const hooks = createPrivacyHooks();
      registerLendingPrivacyHooks({ db: f.db }, hooks);
      const section = await hooks
        .exportHooks()
        .find((h) => h.module === "lending")!
        .fn(me);
      expect(section.files[0]!.path).toBe("lending/dhar.json");
      expect(JSON.parse(String(section.files[0]!.body))).toEqual(out);
    });
  });

  it("erase own only", async () => {
    await withTestDb(async (f) => {
      const me = randomUUID();
      const other = randomUUID();
      const family = randomUUID();
      const mine = await dhar(f, me, family, true);
      const mine2 = await dhar(f, me, family);
      const theirs = await dhar(f, other, family);
      await f.sql`insert into lending.dhar_repayments (dhar_id, amount_paisa, paid_on, created_by) values
        (${mine}, 1000, '2026-01-05', ${me}), (${mine2}, 1000, '2026-01-05', ${other}), (${theirs}, 1000, '2026-01-05', ${other})`;
      expect(await eraseUser(f.db, me)).toEqual({ dhar: 2, repayments: 2 });
      const left = await f.sql<{ id: string }[]>`select id from lending.dhar`;
      expect(left.map((r) => r.id)).toEqual([theirs]);
      expect(await f.sql`select 1 from lending.dhar_repayments`).toHaveLength(1);
      expect(await privacyRepo.counts(f.db, family)).toEqual({ open: 1, settled: 0 });
    });
  });
});
