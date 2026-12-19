import { z } from "zod";
import { defineJob } from "../../platform/jobs/define.js";
import { RETENTION_CRON_DHAKA, RETENTION_JOB, runRetention, type RetentionDeps } from "./app/retention-jobs.js";
import { cleanupExpiredExports, EXPORT_JOB, runExport, type ExportDeps } from "./app/export-job.js";

export const jobs: readonly never[] = [];

/** `privacy.export {requestId}`: builds one user's archive (FR-PRIV-03). */
export function exportJob(deps: ExportDeps) {
  return defineJob({
    name: EXPORT_JOB,
    schema: z.object({ requestId: z.string().uuid(), retry: z.boolean().optional() }),
    retryLimit: 3,
    handler: (data) => runExport(deps, data),
  });
}

/** `privacy.export-cleanup`, 03:30 Asia/Dhaka daily: deletes archives older than 7 days. */
export function exportCleanupJob(deps: ExportDeps) {
  return defineJob({
    name: "privacy.export-cleanup",
    schema: z.object({}).passthrough(),
    cron: "30 3 * * *",
    handler: async () => {
      const removed = await cleanupExpiredExports(deps);
      deps.logger?.info({ removed }, "privacy.export-cleanup");
    },
  });
}

/** `privacy.retention-daily`, 03:00 Asia/Dhaka (21:00 UTC): runs every retention purge and records the run. */
export function retentionJob(deps: RetentionDeps) {
  return defineJob({
    name: RETENTION_JOB,
    schema: z.object({}).passthrough(),
    cron: RETENTION_CRON_DHAKA,
    cronData: {},
    handler: async () => {
      const results = await runRetention(deps);
      deps.logger?.info({ results }, RETENTION_JOB);
    },
  });
}
