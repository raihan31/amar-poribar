import { z } from "zod";
import { defineJob } from "../../platform/jobs/define.js";
import { sendReminders, type SendRemindersDeps } from "./app/send-reminders.js";

export const jobs: readonly never[] = [];

export const REMIND_JOB = "recurring.remind";

/** `recurring.remind`, 09:00 Asia/Dhaka daily (FR-REC-03). Idempotent through `recurring.reminders_sent`. */
export function remindJob(deps: SendRemindersDeps) {
  return defineJob({
    name: REMIND_JOB,
    schema: z.object({}).passthrough(),
    cron: "0 9 * * *",
    cronData: {},
    handler: async () => {
      await sendReminders(deps);
    },
  });
}
