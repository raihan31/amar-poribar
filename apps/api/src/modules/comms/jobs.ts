import { z } from "zod";
import { defineJob, type JobDefinition } from "../../platform/jobs/define.js";
import type { ModuleContext } from "../../platform/module.js";
import { BACKFILL_JOB, runBackfillOnce, type BackfillDeps } from "./app/backfill.js";

import { DELETE_MEDIA_JOB, deleteMessageMedia } from "./app/delete-message.js";
import { MessageMediaDeletionRequestedSchema } from "./events.js";

export const jobs: readonly never[] = [];

export function registerMessageMediaCleanup({
  bus,
  db,
  jobs,
  storage,
}: Pick<ModuleContext, "bus" | "db" | "jobs" | "storage">): void {
  jobs.register(
    defineJob({
      name: DELETE_MEDIA_JOB,
      schema: MessageMediaDeletionRequestedSchema,
      handler: ({ familyId, mediaId }) => deleteMessageMedia(db, storage, familyId, mediaId),
    }),
  );
  bus.on("comms.MessageMediaDeletionRequested.v1", DELETE_MEDIA_JOB, async ({ payload }) => {
    await jobs.send(DELETE_MEDIA_JOB, payload, { singletonKey: payload.mediaId });
  });
}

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
