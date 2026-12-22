import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../../platform/db.js";
import { defineJob } from "../../platform/jobs/define.js";
import { pruneArchives } from "./app/archive.js";

export const jobs: readonly never[] = [];

/** `shopping.prune-archives`, weekly Sunday 03:30 Asia/Dhaka: keeps the newest 10 archived lists per family. */
export function pruneArchivesJob(deps: { db: Db; logger: FastifyBaseLogger }) {
  return defineJob({
    name: "shopping.prune-archives",
    schema: z.object({}).passthrough(),
    cron: "30 3 * * 0",
    handler: async () => {
      const pruned = await pruneArchives(deps);
      deps.logger.info({ pruned }, "shopping.prune-archives");
    },
  });
}
