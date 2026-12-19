import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import type { Tx } from "../../../platform/events/bus.js";
import type { EraseReport } from "../../../platform/privacy-hooks.js";
import { statusOf, stepOf } from "../domain/erasure-machine.js";
import { eraseProgress, requests } from "../schema.js";
import type { RequestRow } from "./export-repo.js";

type Conn = Db | Tx;

const isUniqueViolation = (e: unknown) =>
  (e as { code?: string }).code === "23505" || (e as { cause?: { code?: string } }).cause?.code === "23505";

const erasure = eq(requests.kind, "erasure");

export const erasureRepo = {
  /** Inserts the open erasure request; `null` when the user already has a live one (unique partial index). */
  async create(
    db: Conn,
    v: { userId: string; now: Date; graceUntil: Date; meta: Record<string, unknown> },
  ): Promise<RequestRow | null> {
    try {
      const rows = await db
        .insert(requests)
        .values({
          userId: v.userId,
          kind: "erasure",
          status: statusOf("requested"),
          step: stepOf("requested"),
          requestedAt: v.now,
          dueAt: v.graceUntil,
          graceUntil: v.graceUntil,
          meta: v.meta,
        })
        .returning();
      return rows[0] ?? null;
    } catch (e) {
      if (isUniqueViolation(e)) return null;
      throw e;
    }
  },

  async find(db: Conn, id: string): Promise<RequestRow | null> {
    const rows = await db
      .select()
      .from(requests)
      .where(and(eq(requests.id, id), erasure));
    return rows[0] ?? null;
  },

  /** The user's live (open or in progress) erasure request. */
  async liveOf(db: Conn, userId: string): Promise<RequestRow | null> {
    const rows = await db
      .select()
      .from(requests)
      .where(and(eq(requests.userId, userId), erasure, inArray(requests.status, ["open", "in_progress"])));
    return rows[0] ?? null;
  },

  /** `open` -> `cancelled`; null when there is no open request (already executing, or none). */
  async cancel(db: Conn, userId: string, now: Date): Promise<RequestRow | null> {
    const rows = await db
      .update(requests)
      .set({ status: "cancelled", step: stepOf("cancelled"), completedAt: now })
      .where(and(eq(requests.userId, userId), erasure, eq(requests.status, "open")))
      .returning();
    return rows[0] ?? null;
  },

  async dueForSweep(db: Conn, now: Date, limit: number): Promise<RequestRow[]> {
    return db
      .select()
      .from(requests)
      .where(and(erasure, eq(requests.status, "open"), lte(requests.graceUntil, now)))
      .orderBy(asc(requests.graceUntil))
      .limit(limit);
  },

  /** `open` -> `in_progress`; false when another sweep took it first or it was cancelled. */
  async start(db: Conn, id: string, now: Date): Promise<boolean> {
    const rows = await db
      .update(requests)
      .set({
        status: "in_progress",
        step: stepOf("executing"),
        meta: sql`${requests.meta} || ${JSON.stringify({ executingSince: now.toISOString() })}::jsonb`,
      })
      .where(and(eq(requests.id, id), erasure, eq(requests.status, "open")))
      .returning({ id: requests.id });
    return rows.length === 1;
  },

  async inProgress(db: Conn, limit: number): Promise<RequestRow[]> {
    return db
      .select()
      .from(requests)
      .where(and(erasure, eq(requests.status, "in_progress")))
      .orderBy(asc(requests.requestedAt))
      .limit(limit);
  },

  /** Finished requests that still list modules in `meta.timedOutModules`. */
  async withTimedOutModules(db: Conn, limit: number): Promise<RequestRow[]> {
    return db
      .select()
      .from(requests)
      .where(
        and(
          erasure,
          eq(requests.status, "done"),
          sql`jsonb_array_length(coalesce(${requests.meta}->'timedOutModules', '[]'::jsonb)) > 0`,
        ),
      )
      .orderBy(asc(requests.requestedAt))
      .limit(limit);
  },

  async mergeMeta(db: Conn, id: string, meta: Record<string, unknown>): Promise<void> {
    await db
      .update(requests)
      .set({ meta: sql`${requests.meta} || ${JSON.stringify(meta)}::jsonb` })
      .where(eq(requests.id, id));
  },

  async finish(db: Conn, id: string, now: Date, meta: Record<string, unknown>): Promise<boolean> {
    const rows = await db
      .update(requests)
      .set({
        status: "done",
        step: stepOf("done"),
        completedAt: now,
        meta: sql`${requests.meta} || ${JSON.stringify(meta)}::jsonb`,
      })
      .where(and(eq(requests.id, id), erasure, eq(requests.status, "in_progress")))
      .returning({ id: requests.id });
    return rows.length === 1;
  },

  async upsertProgress(
    db: Conn,
    v: { requestId: string; module: string; status: "done" | "failed"; report: EraseReport; now: Date },
  ): Promise<void> {
    await db
      .insert(eraseProgress)
      .values({ requestId: v.requestId, module: v.module, status: v.status, report: v.report, updatedAt: v.now })
      .onConflictDoUpdate({
        target: [eraseProgress.requestId, eraseProgress.module],
        set: { status: v.status, report: v.report, updatedAt: v.now },
      });
  },

  async progressOf(db: Conn, requestId: string): Promise<{ module: string; status: string; report: EraseReport }[]> {
    const rows = await db.select().from(eraseProgress).where(eq(eraseProgress.requestId, requestId));
    return rows.map((r) => ({ module: r.module, status: r.status, report: r.report as EraseReport }));
  },
};
