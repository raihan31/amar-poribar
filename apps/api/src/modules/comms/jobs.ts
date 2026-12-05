import { z } from "zod";
import { defineJob, type JobDefinition } from "../../platform/jobs/define.js";
import { BACKFILL_JOB, runBackfillOnce, type BackfillDeps } from "./app/backfill.js";

export const jobs: readonly never[] = [];

/**
 * `comms.backfill-conversations` (T-COMM-03): enqueued at startup while its `comms.job_state` row is missing;
 * creates group conversations for families that predate the comms module. Idempotent.
 */
export function backfillConversationsJob(deps: BackfillDeps): JobDefinition {
  return defineJob({
    name: BACKFILL_JOB,
    schema: z.object({}).passthrough(),
    handler: async () => {
      await runBackfillOnce(deps);
    },
  });
}
