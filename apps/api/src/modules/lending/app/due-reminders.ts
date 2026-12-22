import { createHash } from "node:crypto";
import type { Db } from "../../../platform/db.js";
import type { EventBus } from "../../../platform/events/bus.js";
import { remindersRepo } from "../infra/reminders.repo.js";
import { dhakaToday } from "./dhar.js";

export const REMINDER_DAYS = [0, 3] as const;

export interface DueReminderDeps {
  db: Db;
  bus: EventBus;
  clock: () => Date;
}

const addDays = (date: string, n: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Deterministic event id for `dhar:{id}:{daysBefore}` (a version-5-shaped UUID), so a repeat sweep is a no-op. */
export function dedupeEventId(dharId: string, daysBefore: number): string {
  const h = createHash("sha1").update(`dhar:${dharId}:${daysBefore}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

/**
 * Publishes `lending.DharDue.v1` for open entries due today or in 3 days (Dhaka date). Idempotent: each
 * (entry, daysBefore) is published at most once. Returns the number of events published.
 */
export async function sweepDueReminders(deps: DueReminderDeps): Promise<number> {
  const now = deps.clock();
  const today = dhakaToday(now);
  const byDate = new Map(REMINDER_DAYS.map((d) => [addDays(today, d), d]));
  const entries = await remindersRepo.openDueOn(deps.db, [...byDate.keys()]);
  let published = 0;
  for (const e of entries) {
    const daysBefore = byDate.get(e.dueDate)!;
    const remainingPaisa = e.amountPaisa - e.paidPaisa;
    if (remainingPaisa <= 0) continue;
    const id = dedupeEventId(e.id, daysBefore);
    await deps.db.transaction(async (tx) => {
      if (await remindersRepo.eventExists(tx, id)) return;
      await deps.bus.publish(
        tx,
        "lending.DharDue.v1",
        {
          familyId: e.familyId,
          dharId: e.id,
          createdBy: e.createdBy,
          personName: e.personName,
          remainingPaisa,
          dueOn: e.dueDate,
          daysBefore,
        },
        { id, familyId: e.familyId, occurredAt: now },
      );
      published++;
    });
  }
  return published;
}
