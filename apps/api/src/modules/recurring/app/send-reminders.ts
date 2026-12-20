import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../../../platform/db.js";
import type { EventBus } from "../../../platform/events/bus.js";
import { dueDateIn, isDueIn } from "../domain/due.js";
import { remindersSentRepo, templatesRepo, type Template } from "../infra/templates.repo.js";

export const REMINDER_PAGE_SIZE = 200;

export interface SendRemindersDeps {
  db: Db;
  bus: EventBus;
  clock: () => Date;
  logger: FastifyBaseLogger;
}

/** The Asia/Dhaka calendar date (YYYY-MM-DD) of an instant. */
export function dhakaToday(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function nextMonthOf(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

interface Due {
  month: string;
  kind: "before" | "due";
  dueOn: string;
  daysUntil: number;
}

/** Reminders that fall on `today` for one template. A "before" reminder may belong to next month's bill. */
function remindersFor(t: Template, today: string, skips: ReadonlySet<string>): Due[] {
  const out: Due[] = [];
  const thisMonth = today.slice(0, 7);
  for (const month of [thisMonth, nextMonthOf(thisMonth)]) {
    if (!isDueIn(t, month, skips)) continue;
    const dueOn = dueDateIn(month, t.dayOfMonth);
    if (dueOn === today) out.push({ month, kind: "due", dueOn, daysUntil: 0 });
    else if (t.remindDaysBefore > 0 && addDays(dueOn, -t.remindDaysBefore) === today) {
      out.push({ month, kind: "before", dueOn, daysUntil: t.remindDaysBefore });
    }
  }
  return out;
}

/**
 * Sends today's bill reminders (FR-REC-03, FR-NOT-03): `recurring.BillDue.v1` once per template, month and kind.
 * Pages through active templates 200 at a time. Safe to run twice: `reminders_sent` blocks repeats. Returns the count sent.
 */
export async function sendReminders(deps: SendRemindersDeps): Promise<number> {
  const today = dhakaToday(deps.clock());
  let sent = 0;
  let after: string | null = null;
  for (;;) {
    const page = await templatesRepo.listActivePage(deps.db, after, REMINDER_PAGE_SIZE);
    if (page.length === 0) break;
    const skips = await templatesRepo.skipsFor(
      deps.db,
      page.map((t) => t.id),
    );
    for (const t of page) {
      for (const r of remindersFor(t, today, skips.get(t.id) ?? new Set())) {
        const published = await deps.db.transaction(async (tx) => {
          if (!(await remindersSentRepo.tryInsert(tx, t.id, r.month, r.kind))) return false;
          await deps.bus.publish(
            tx,
            "recurring.BillDue.v1",
            {
              familyId: t.familyId,
              templateId: t.id,
              name: t.name,
              amountPaisa: t.amountPaisa,
              dueOn: r.dueOn,
              dueDate: r.dueOn,
              daysUntil: r.daysUntil,
              kind: r.kind,
            },
            { familyId: t.familyId },
          );
          return true;
        });
        if (published) sent++;
      }
    }
    if (page.length < REMINDER_PAGE_SIZE) break;
    after = page[page.length - 1]!.id;
  }
  deps.logger.info({ today, sent }, "recurring.remind");
  return sent;
}
