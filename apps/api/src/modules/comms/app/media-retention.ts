import { sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import type { ObjectStorage } from "../../../platform/storage/storage.js";
import { mediaRepo } from "../infra/media.repo.js";

export const MEDIA_RETENTION_JOB = "comms.media-retention";
export const MEDIA_ORPHANS_JOB = "comms.media-orphans";
export const MEDIA_RETENTION_BATCH = 200;
export const ORPHAN_AGE_MS = 60 * 60 * 1_000;
export const DEFAULT_MEDIA_FAMILY_BYTES_ALARM = 524_288_000;

export interface MediaRetentionDeps {
  db: Db;
  storage: Pick<ObjectStorage, "delete">;
  clock: () => Date;
}

/** Deletes the object, then flips the row; a failed delete throws so the job retries (FR-PRIV-06, DEC-16). */
async function removeBatch(
  deps: MediaRetentionDeps,
  rows: { id: string; storageKey: string }[],
  tombstone: boolean,
  now: Date,
): Promise<void> {
  for (const row of rows) {
    await deps.storage.delete(row.storageKey);
    await deps.db.transaction((tx) => mediaRepo.markRemoved(tx, row.id, tombstone ? now : null));
  }
}

/** `comms.media-retention`: expired ready media in batches of 200. Returns how many were removed. */
export async function runMediaRetention(deps: MediaRetentionDeps): Promise<number> {
  const now = deps.clock();
  let removed = 0;
  for (;;) {
    const rows = await mediaRepo.listExpiredReady(deps.db, now, MEDIA_RETENTION_BATCH);
    if (rows.length === 0) return removed;
    await removeBatch(deps, rows, true, now);
    removed += rows.length;
  }
}

/** `comms.media-orphans`: uploads still pending after an hour. */
export async function runMediaOrphans(deps: MediaRetentionDeps): Promise<number> {
  const cutoff = new Date(deps.clock().getTime() - ORPHAN_AGE_MS);
  let removed = 0;
  for (;;) {
    const rows = await mediaRepo.listStalePending(deps.db, cutoff, MEDIA_RETENTION_BATCH);
    if (rows.length === 0) return removed;
    await removeBatch(deps, rows, false, deps.clock());
    removed += rows.length;
  }
}

export interface FamilyMediaAlarm {
  familyId: string;
  bytes: number;
  thresholdBytes: number;
}

/** @staff-safe Families whose ready media exceeds the alarm threshold (NFR-13), read from `comms.family_media_bytes`. */
export async function listMediaAlarms(db: Db, thresholdBytes: number): Promise<FamilyMediaAlarm[]> {
  const rows = await db.execute<{ family_id: string; bytes: string }>(
    sql`select family_id, bytes from comms.family_media_bytes where bytes > ${thresholdBytes} order by bytes desc`,
  );
  return rows.map((r) => ({ familyId: r.family_id, bytes: Number(r.bytes), thresholdBytes }));
}

/** Deletes call records (and participants) that started before `before` (FR-VIDEO-07, FR-PRIV-06). Returns calls removed. */
export async function purgeCallLog(db: Db, beforeDate: Date): Promise<number> {
  const before = beforeDate.toISOString();
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`delete from comms.call_participants where call_id in (select id from comms.call_sessions where started_at < ${before}::timestamptz)`,
    );
    const rows = await tx.execute(
      sql`delete from comms.call_sessions where started_at < ${before}::timestamptz returning id`,
    );
    return rows.length;
  });
}
