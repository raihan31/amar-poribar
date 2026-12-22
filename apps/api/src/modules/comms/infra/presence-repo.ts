import { inArray } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { presenceSeen } from "../schema.js";

export interface PresenceRow {
  userId: string;
  lastSeenAt: Date;
  online: boolean;
}

/** The only file (with schema.ts) that reads or writes `comms.presence_seen` (T-COMM-12). */
export const presenceRepo = {
  async record(db: Db, userId: string, online: boolean, at: Date): Promise<void> {
    const values = { lastSeenAt: at, online };
    await db
      .insert(presenceSeen)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: presenceSeen.userId, set: values });
  },

  async findMany(db: Db, userIds: readonly string[]): Promise<Map<string, PresenceRow>> {
    if (userIds.length === 0) return new Map();
    const rows = await db
      .select({ userId: presenceSeen.userId, lastSeenAt: presenceSeen.lastSeenAt, online: presenceSeen.online })
      .from(presenceSeen)
      .where(inArray(presenceSeen.userId, [...userIds]));
    return new Map(rows.map((r) => [r.userId, r]));
  },
};
