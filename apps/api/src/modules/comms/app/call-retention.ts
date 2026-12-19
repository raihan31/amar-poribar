import { sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";

export const CALL_RETENTION_JOB = "comms.call-retention";
export const CALL_RETENTION_DAYS = 90;

/** Deletes call sessions (and participants) that ended more than 90 days ago (FR-VIDEO-07, FR-PRIV-06). Call cards in messages stay. */
export async function runCallRetention(db: Db, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - CALL_RETENTION_DAYS * 86_400_000).toISOString();
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`delete from comms.call_participants where call_id in (select id from comms.call_sessions where ended_at < ${cutoff}::timestamptz)`,
    );
    const rows = await tx.execute(
      sql`delete from comms.call_sessions where ended_at < ${cutoff}::timestamptz returning id`,
    );
    return rows.length;
  });
}
