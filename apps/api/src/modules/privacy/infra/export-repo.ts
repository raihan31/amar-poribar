import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import type { Tx } from "../../../platform/events/bus.js";
import { exportFiles, requests } from "../schema.js";

export type RequestRow = typeof requests.$inferSelect;
export type ExportFileRow = typeof exportFiles.$inferSelect;

type Conn = Db | Tx;

const isUniqueViolation = (e: unknown) =>
  (e as { code?: string }).code === "23505" || (e as { cause?: { code?: string } }).cause?.code === "23505";

export const exportRepo = {
  /** Inserts an open export request; `null` when the user already has one open (unique partial index). */
  async createRequest(db: Conn, userId: string, now: Date, dueAt: Date): Promise<RequestRow | null> {
    try {
      const rows = await db
        .insert(requests)
        .values({ userId, kind: "export", status: "open", step: "queued", requestedAt: now, dueAt })
        .returning();
      return rows[0] ?? null;
    } catch (e) {
      if (isUniqueViolation(e)) return null;
      throw e;
    }
  },

  async findRequest(db: Conn, id: string): Promise<RequestRow | null> {
    const rows = await db
      .select()
      .from(requests)
      .where(and(eq(requests.id, id), eq(requests.kind, "export")));
    return rows[0] ?? null;
  },

  async setProgress(db: Conn, id: string, status: string, step: string): Promise<void> {
    await db.update(requests).set({ status, step }).where(eq(requests.id, id));
  },

  /** Marks the request done and merges `meta` into the stored meta. */
  async finish(db: Conn, id: string, now: Date, meta: Record<string, unknown>): Promise<void> {
    await db
      .update(requests)
      .set({
        status: "done",
        step: "ready",
        completedAt: now,
        meta: sql`${requests.meta} || ${JSON.stringify(meta)}::jsonb`,
      })
      .where(eq(requests.id, id));
  },

  /** One file row per request: a re-run replaces the previous one. */
  async replaceFile(
    db: Conn,
    v: { requestId: string; storageKey: string; bytes: number; expiresAt: Date; now: Date },
  ): Promise<void> {
    await db.delete(exportFiles).where(eq(exportFiles.requestId, v.requestId));
    await db.insert(exportFiles).values({
      requestId: v.requestId,
      storageKey: v.storageKey,
      bytes: v.bytes,
      expiresAt: v.expiresAt,
      createdAt: v.now,
    });
  },

  async fileFor(db: Conn, requestId: string): Promise<ExportFileRow | null> {
    const rows = await db.select().from(exportFiles).where(eq(exportFiles.requestId, requestId)).limit(1);
    return rows[0] ?? null;
  },

  async expiredFiles(db: Conn, now: Date, limit: number): Promise<ExportFileRow[]> {
    return db.select().from(exportFiles).where(lte(exportFiles.expiresAt, now)).limit(limit);
  },

  /** Every privacy request of the user, oldest first. */
  async requestsOf(db: Conn, userId: string): Promise<RequestRow[]> {
    return db.select().from(requests).where(eq(requests.userId, userId)).orderBy(asc(requests.requestedAt));
  },

  /** Deletes the file rows of all the user's export requests; returns how many. */
  async deleteFilesOf(db: Conn, userId: string): Promise<number> {
    const own = db.select({ id: requests.id }).from(requests).where(eq(requests.userId, userId));
    const rows = await db
      .delete(exportFiles)
      .where(inArray(exportFiles.requestId, own))
      .returning({ id: exportFiles.id });
    return rows.length;
  },

  /** Removes file rows and marks their (done) requests with step `expired`. */
  async removeFiles(db: Conn, files: readonly ExportFileRow[]): Promise<void> {
    if (files.length === 0) return;
    const ids = files.map((f) => f.id);
    const requestIds = files.map((f) => f.requestId);
    await db.delete(exportFiles).where(inArray(exportFiles.id, ids));
    await db
      .update(requests)
      .set({ step: "expired" })
      .where(and(inArray(requests.id, requestIds), eq(requests.status, "done")));
  },
};
