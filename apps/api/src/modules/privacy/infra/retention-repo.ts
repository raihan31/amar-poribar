import { desc } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { retentionRuns } from "../schema.js";

export const retentionRepo = {
  async record(db: Db, ranAt: Date, results: unknown): Promise<void> {
    await db.insert(retentionRuns).values({ ranAt, results });
  },
  async latest(db: Db): Promise<{ ranAt: Date; results: unknown } | undefined> {
    const [row] = await db.select().from(retentionRuns).orderBy(desc(retentionRuns.ranAt)).limit(1);
    return row;
  },
};
