import { z } from "zod";
import { defineJob, type JobDefinition } from "../../platform/jobs/define.js";
import { BILL_REMINDER_SWEEP, runBillReminderSweep } from "./app/bill-reminders.js";
import { DAILY_REMINDER_SWEEP, runDailyReminderSweep } from "./app/daily-reminder.js";
import type { NotifyInput, NotifyResult } from "./app/notify-types.js";
import { DELIVER_REMINDER, deliverReminder, reminderDeliverySchema, type ReminderDeps } from "./app/reminders.js";

export const jobs: readonly never[] = [];

export { BILL_REMINDER_SWEEP, DAILY_REMINDER_SWEEP, DELIVER_REMINDER };

/**
 * Reminder jobs (T-NOTIF-08). Schedules are evaluated in Asia/Dhaka (platform jobs), and both sweeps read the
 * injected clock:
 * - `notifications.daily-reminder-sweep` every 5 minutes (FR-NOT-02);
 * - `notifications.bill-reminder-sweep` daily at 09:00 (FR-REC-03, FR-NOT-03);
 * - `notifications.deliver-reminder` sends one queued reminder to one user.
 */
export function reminderJobs(
  deps: ReminderDeps & { notify(input: NotifyInput): Promise<NotifyResult> },
): JobDefinition[] {
  const sweep = z.object({}).passthrough();
  return [
    defineJob({
      name: DAILY_REMINDER_SWEEP,
      schema: sweep,
      cron: "*/5 * * * *",
      retryLimit: 0,
      handler: async () => {
        await runDailyReminderSweep(deps);
      },
    }),
    defineJob({
      name: BILL_REMINDER_SWEEP,
      schema: sweep,
      cron: "0 9 * * *",
      handler: async () => {
        await runBillReminderSweep(deps);
      },
    }),
    defineJob({
      name: DELIVER_REMINDER,
      schema: reminderDeliverySchema,
      handler: async (data) => {
        await deliverReminder((input) => deps.notify(input), data);
      },
    }),
  ] as JobDefinition[];
}
