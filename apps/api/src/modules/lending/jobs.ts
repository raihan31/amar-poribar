import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import { defineJob } from "../../platform/jobs/define.js";
import { sweepDueReminders, type DueReminderDeps } from "./app/due-reminders.js";

export const jobs: readonly never[] = [];

/**
 * `lending.due-sweep`, daily 09:00 Asia/Dhaka (= 03:00 UTC; the scheduler evaluates cron in Dhaka time):
 * publishes `DharDue` for open entries due today or in 3 days. Idempotent.
 */
export function dueSweepJob(deps: DueReminderDeps & { logger: FastifyBaseLogger }) {
  return defineJob({
    name: "lending.due-sweep",
    schema: z.object({}).passthrough(),
    cron: "0 9 * * *",
    cronData: {},
    handler: async () => {
      const published = await sweepDueReminders(deps);
      deps.logger.info({ published }, "lending.due-sweep");
    },
  });
}
