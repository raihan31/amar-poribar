import { z } from "zod";
import { defineJob, type JobDefinition } from "../../platform/jobs/define.js";
import type { Db } from "../../platform/db.js";
import type { ModuleContext } from "../../platform/module.js";
import { BACKFILL_JOB, runBackfillOnce, type BackfillDeps } from "./app/backfill.js";

import { CALL_RETENTION_JOB, runCallRetention } from "./app/call-retention.js";
import { DELETE_MEDIA_JOB, deleteMessageMedia } from "./app/delete-message.js";
import {
  MEDIA_ORPHANS_JOB,
  MEDIA_RETENTION_JOB,
  runMediaOrphans,
  runMediaRetention,
  type MediaRetentionDeps,
} from "./app/media-retention.js";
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

/** `comms.media-retention` daily 02:30 Asia/Dhaka (T-COMM-15): expired voice/video becomes a tombstone. */
export function mediaRetentionJob(deps: MediaRetentionDeps): JobDefinition {
  return defineJob({
    name: MEDIA_RETENTION_JOB,
    schema: z.object({}).passthrough(),
    cron: "30 2 * * *",
    cronData: {},
    handler: async () => {
      await runMediaRetention(deps);
    },
  });
}

/** `comms.media-orphans` every 30 minutes (T-COMM-15): uploads never finished within an hour. */
export function mediaOrphansJob(deps: MediaRetentionDeps): JobDefinition {
  return defineJob({
    name: MEDIA_ORPHANS_JOB,
    schema: z.object({}).passthrough(),
    cron: "*/30 * * * *",
    cronData: {},
    handler: async () => {
      await runMediaOrphans(deps);
    },
  });
}

/** `comms.call-retention` daily 02:45 Asia/Dhaka (T-COMM-18): call records ended over 90 days ago are deleted. */
export function callRetentionJob(deps: { db: Db; clock: () => Date }): JobDefinition {
  return defineJob({
    name: CALL_RETENTION_JOB,
    schema: z.object({}).passthrough(),
    cron: "45 2 * * *",
    cronData: {},
    handler: async () => {
      await runCallRetention(deps.db, deps.clock());
    },
  });
}
