import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { outbox } from "../../../platform/events/outbox.schema.js";
import { dhar, dharRepayments } from "../schema.js";
import { dharRepo, type Executor } from "./dhar.repo.js";

export interface DueEntry {
  id: string;
  familyId: string;
  createdBy: string;
  personName: string;
  amountPaisa: number;
  paidPaisa: number;
  dueDate: string;
}

export const remindersRepo = {
  /** Open, live entries whose due date is one of `dates`, with the amount repaid so far. */
  async openDueOn(x: Executor, dates: string[]): Promise<DueEntry[]> {
    const rows = await x
      .select({
        id: dhar.id,
        familyId: dhar.familyId,
        createdBy: dhar.createdBy,
        personName: dhar.personName,
        amountPaisa: dhar.amountPaisa,
        dueDate: dhar.dueDate,
      })
      .from(dhar)
      .where(and(isNull(dhar.settledAt), isNull(dhar.deletedAt), inArray(dhar.dueDate, dates)));
    const paid = await dharRepo.paidTotals(
      x,
      rows.map((r) => r.id),
    );
    return rows.map((r) => ({
      id: r.id,
      familyId: r.familyId,
      createdBy: r.createdBy,
      personName: r.personName,
      amountPaisa: r.amountPaisa,
      paidPaisa: paid.get(r.id) ?? 0,
      dueDate: r.dueDate!,
    }));
  },
  async eventExists(x: Executor, id: string): Promise<boolean> {
    const [row] = await x.select({ id: outbox.id }).from(outbox).where(eq(outbox.id, id));
    return Boolean(row);
  },
};

export const privacyRepo = {
  /** Every dhar row the user created (private or not), including soft-deleted ones. */
  async listOwn(db: Db, userId: string) {
    return db.select().from(dhar).where(eq(dhar.createdBy, userId)).orderBy(dhar.createdAt, dhar.id);
  },
  async listOwnRepayments(db: Db, userId: string) {
    return db
      .select()
      .from(dharRepayments)
      .where(
        sql`${dharRepayments.createdBy} = ${userId} or ${dharRepayments.dharId} in (select id from lending.dhar where created_by = ${userId})`,
      )
      .orderBy(dharRepayments.createdAt, dharRepayments.id);
  },
  /** Deletes the user's dhar rows and all repayments on them; returns counts. Others' entries are untouched. */
  async eraseOwn(x: Executor, userId: string): Promise<{ dhar: number; repayments: number }> {
    const ids = (await x.select({ id: dhar.id }).from(dhar).where(eq(dhar.createdBy, userId))).map((r) => r.id);
    if (ids.length === 0) return { dhar: 0, repayments: 0 };
    const reps = await x
      .delete(dharRepayments)
      .where(inArray(dharRepayments.dharId, ids))
      .returning({ id: dharRepayments.id });
    await x.delete(dhar).where(inArray(dhar.id, ids));
    return { dhar: ids.length, repayments: reps.length };
  },
  async counts(x: Executor, familyId: string): Promise<{ open: number; settled: number }> {
    const [row] = await x
      .select({
        open: sql<number>`count(*) filter (where ${dhar.settledAt} is null)::int`,
        settled: sql<number>`count(*) filter (where ${dhar.settledAt} is not null)::int`,
      })
      .from(dhar)
      .where(and(eq(dhar.familyId, familyId), isNull(dhar.deletedAt)));
    return { open: row?.open ?? 0, settled: row?.settled ?? 0 };
  },
};
