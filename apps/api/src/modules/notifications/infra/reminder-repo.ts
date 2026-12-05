import { and, eq, inArray, like, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { inboxItems, jobState, preferences } from "../schema.js";

export interface ReminderPrefsRow {
  userId: string;
  kinds: Record<string, unknown>;
  /** "HH:MM" in Asia/Dhaka. */
  time: string;
}

/** Reads and writes `notifications.job_state` and the rows the reminder sweeps need (T-NOTIF-08). */
export const reminderRepo = {
  async lastRunAt(db: Db, name: string): Promise<Date | null> {
    const [row] = await db.select({ at: jobState.lastRunAt }).from(jobState).where(eq(jobState.name, name));
    return row?.at ?? null;
  },

  async setLastRunAt(db: Db, name: string, at: Date): Promise<void> {
    await db
      .insert(jobState)
      .values({ name, lastRunAt: at })
      .onConflictDoUpdate({
        target: jobState.name,
        set: { lastRunAt: at },
      });
  },

  /** Users who stored preferences, have the daily reminder on, and chose one of `times` ("HH:MM"). */
  async enabledAt(db: Db, times: readonly string[]): Promise<ReminderPrefsRow[]> {
    if (times.length === 0) return [];
    const hhmm = sql<string>`to_char(${preferences.dailyReminderTime}, 'HH24:MI')`;
    const rows = await db
      .select({ userId: preferences.userId, kinds: preferences.kinds, time: hhmm })
      .from(preferences)
      .where(and(eq(preferences.dailyReminderEnabled, true), inArray(hhmm, [...times])));
    return rows.map((r) => ({ userId: r.userId, kinds: (r.kinds ?? {}) as Record<string, unknown>, time: r.time }));
  },

  /** The subset of `userIds` that have a preferences row (the others use the defaults). */
  async withPreferences(db: Db, userIds: readonly string[]): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const rows = await db
      .select({ userId: preferences.userId })
      .from(preferences)
      .where(inArray(preferences.userId, [...userIds]));
    return new Set(rows.map((r) => r.userId));
  },

  /** The subset of `userIds` that already have an inbox item whose dedupe key starts with `prefix`. */
  async alreadyNotified(db: Db, userIds: readonly string[], prefix: string): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const escaped = prefix.replace(/[\\%_]/g, (c) => `\\${c}`);
    const rows = await db
      .selectDistinct({ userId: inboxItems.userId })
      .from(inboxItems)
      .where(and(inArray(inboxItems.userId, [...userIds]), like(inboxItems.dedupeKey, `${escaped}%`)));
    return new Set(rows.map((r) => r.userId));
  },
};
