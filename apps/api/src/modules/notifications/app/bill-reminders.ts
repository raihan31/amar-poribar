import { reminderRepo } from "../infra/reminder-repo.js";
import { billDueNotification, billDuePrefix, isAdmin } from "./handlers.js";
import { DELIVER_REMINDER, dhakaDate, type ReminderDeps } from "./reminders.js";

export const BILL_REMINDER_SWEEP = "notifications.bill-reminder-sweep";

/**
 * `notifications.bill-reminder-sweep`, daily at 09:00 Asia/Dhaka (FR-REC-03, FR-NOT-03). `recurring` owns
 * `recurring.BillDue.v1`; this sweep is the safety net: for every unconfirmed bill whose reminder window has
 * started, the family's owner and admins who have no `bill_due` item for that occurrence yet (any day count, so
 * the event handler's delivery counts) get one now. Overdue bills are left to the bills screen.
 */
export async function runBillReminderSweep(deps: ReminderDeps): Promise<{ queued: string[] }> {
  const today = dhakaDate(deps.clock());
  const queued: string[] = [];
  for (const bill of await deps.ports().listDueReminders(today)) {
    if (bill.daysUntil < 0) continue;
    const roles = await deps.getMemberRoles(bill.familyId);
    const admins = [...roles].filter(([, r]) => isAdmin(r)).map(([id]) => id);
    if (admins.length === 0) {
      deps.warn?.("notifications: bill reminder: no recipients in family", { familyId: bill.familyId });
      continue;
    }
    const done = await reminderRepo.alreadyNotified(deps.db, admins, billDuePrefix(bill.id, bill.dueOn));
    const n = billDueNotification({
      familyId: bill.familyId,
      templateId: bill.id,
      name: bill.name,
      amountPaisa: bill.amountPaisa,
      dueOn: bill.dueOn,
      days: bill.daysUntil,
    });
    const dedupeKey = n.dedupeKey ?? "";
    for (const userId of admins) {
      if (done.has(userId)) continue;
      await deps.enqueue(
        DELIVER_REMINDER,
        { userId, familyId: bill.familyId, kind: "bill_due", params: n.params, data: n.data ?? {}, dedupeKey },
        { singletonKey: `${dedupeKey}:${userId}` },
      );
      queued.push(userId);
    }
  }
  return { queued };
}
