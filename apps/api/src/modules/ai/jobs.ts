import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import { defineJob } from "../../platform/jobs/define.js";
import { dailyRetentionCutoff } from "./app/daily-ceiling.js";
import type { AiStore } from "./app/deps.js";

export const jobs: readonly never[] = [];

/** `ai.purge-daily`, daily at 04:30 Asia/Dhaka: drops `ai_usage_daily` rows older than 40 days (FR-AI-15). */
export function purgeDailyJob(deps: { store: AiStore; clock: () => Date; logger: FastifyBaseLogger }) {
  return defineJob({
    name: "ai.purge-daily",
    schema: z.object({}).passthrough(),
    cron: "30 4 * * *",
    handler: async () => {
      const purged = await deps.store.purgeDaily(dailyRetentionCutoff(deps.clock()));
      deps.logger.info({ purged }, "ai.purge-daily");
    },
  });
}
