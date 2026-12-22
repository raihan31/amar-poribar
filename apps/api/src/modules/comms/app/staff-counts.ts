import type { Db } from "../../../platform/db.js";
import { readStaffCounts } from "../infra/staff-counts.repo.js";

export interface CommsCounts {
  conversations: number;
  messagesLast30d: number;
  voiceNotesLast30d: number;
  callsLast30d: number;
  mediaBytes: number;
}

/** @staff-safe Family totals only. No message content, recipient identifiers or storage keys. */
export async function getCommsCounts(db: Db, familyId: string, now: Date): Promise<CommsCounts> {
  const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1_000);
  return readStaffCounts(db, familyId, since, now);
}
