import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { withTestDb, type TestDb } from "../../../../tests/support/db-test.js";
import { EventBus } from "../../../platform/events/bus.js";
import { sweepDueReminders } from "./due-reminders.js";

// 2026-01-15 06:00 UTC = 12:00 Dhaka, so today in Dhaka is 2026-01-15.
const NOW = new Date("2026-01-15T06:00:00.000Z");

async function insert(
  f: TestDb,
  over: { dueDate: string | null; createdBy?: string; isPrivate?: boolean; settled?: boolean; deleted?: boolean },
) {
  const id = randomUUID();
  await f.sql`insert into lending.dhar (id, family_id, direction, person_name, amount_paisa, date, due_date, is_private, created_by, settled_at, deleted_at)
    values (${id}, ${randomUUID()}, 'to_receive', 'করিম', 100000, '2026-01-01', ${over.dueDate}, ${over.isPrivate ?? false},
      ${over.createdBy ?? randomUUID()}, ${over.settled ? NOW.toISOString() : null}, ${over.deleted ? NOW.toISOString() : null})`;
  return id;
}

const events = (f: TestDb) =>
  f.sql<
    { payload: { dharId: string; daysBefore: number; createdBy: string; remainingPaisa: number; dueOn: string } }[]
  >`
    select payload from platform.outbox where name = 'lending.DharDue.v1' order by payload->>'daysBefore'`;

const sweep = (f: TestDb) => sweepDueReminders({ db: f.db, bus: new EventBus(), clock: () => NOW });

describe("lending due reminders", () => {
  it("fires at 3 days and 0 days once", async () => {
    await withTestDb(async (f) => {
      const today = await insert(f, { dueDate: "2026-01-15" });
      const soon = await insert(f, { dueDate: "2026-01-18" });
      await insert(f, { dueDate: "2026-01-17" });
      await insert(f, { dueDate: "2026-01-19" });
      await insert(f, { dueDate: null });
      await f.sql`insert into lending.dhar_repayments (dhar_id, amount_paisa, paid_on, created_by)
        values (${soon}, 40000, '2026-01-10', ${randomUUID()})`;
      expect(await sweep(f)).toBe(2);
      expect(await sweep(f)).toBe(0);
      const rows = await events(f);
      expect(rows.map((r) => [r.payload.dharId, r.payload.daysBefore, r.payload.dueOn])).toEqual([
        [today, 0, "2026-01-15"],
        [soon, 3, "2026-01-18"],
      ]);
      expect(rows[1]!.payload.remainingPaisa).toBe(60000);
    });
  });

  it("settled never fires", async () => {
    await withTestDb(async (f) => {
      await insert(f, { dueDate: "2026-01-15", settled: true });
      await insert(f, { dueDate: "2026-01-18", deleted: true });
      expect(await sweep(f)).toBe(0);
      expect(await events(f)).toHaveLength(0);
    });
  });

  it("private entry still notifies only creator", async () => {
    await withTestDb(async (f) => {
      const creator = randomUUID();
      await insert(f, { dueDate: "2026-01-15", isPrivate: true, createdBy: creator });
      await sweep(f);
      const rows = await events(f);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.payload.createdBy).toBe(creator);
    });
  });
});
