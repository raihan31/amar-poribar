import { and, asc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import type { Tx } from "../../../platform/events/bus.js";
import { budgets, festivalBudgetLines, festivalBudgets } from "../schema.js";

export type FestivalBudget = typeof festivalBudgets.$inferSelect;
export type FestivalLine = typeof festivalBudgetLines.$inferSelect;
export type NewFestivalBudget = typeof festivalBudgets.$inferInsert;

export const budgetsRepo = {
  /** Every budget row set for `month` or earlier (the caller picks the effective ones). */
  listUpTo(db: Db, familyId: string, month: string) {
    return db
      .select({
        id: budgets.id,
        categoryId: budgets.categoryId,
        month: budgets.month,
        limitPaisa: budgets.limitPaisa,
        source: budgets.source,
      })
      .from(budgets)
      .where(and(eq(budgets.familyId, familyId), lte(budgets.month, month)));
  },

  /**
   * Upsert limits for one month in one transaction. The unique index is an expression index
   * (NULL category = one overall key), so the conflict target repeats the expression.
   */
  upsertMonth(db: Db, familyId: string, month: string, items: { categoryId: string | null; limitPaisa: number }[]) {
    return db.transaction(async (tx) => {
      for (const b of items) {
        await tx.execute(sql`
          insert into budgeting.budgets (family_id, category_id, month, limit_paisa)
          values (${familyId}, ${b.categoryId}, ${month}, ${b.limitPaisa})
          on conflict (family_id, coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid), month)
          do update set limit_paisa = excluded.limit_paisa, source = 'manual'`);
      }
    });
  },

  /** Up to `limit` family ids (after `after`, ascending) that have at least one budget row in `month`. */
  async familiesWithBudgetsIn(db: Db, month: string, after: string | null, limit: number): Promise<string[]> {
    const rows = await db
      .selectDistinct({ familyId: budgets.familyId })
      .from(budgets)
      .where(and(eq(budgets.month, month), after ? gt(budgets.familyId, after) : undefined))
      .orderBy(asc(budgets.familyId))
      .limit(limit);
    return rows.map((r) => r.familyId);
  },

  /** Stores carried rows for `month`, keeping any row already there. Returns how many were inserted. */
  async insertCarried(
    tx: Db | Tx,
    familyId: string,
    month: string,
    items: { categoryId: string | null; limitPaisa: number }[],
  ): Promise<number> {
    let inserted = 0;
    for (const b of items) {
      const res = await tx.execute(sql`
        insert into budgeting.budgets (family_id, category_id, month, limit_paisa, source)
        values (${familyId}, ${b.categoryId}, ${month}, ${b.limitPaisa}, 'carried')
        on conflict (family_id, coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid), month)
        do nothing
        returning id`);
      inserted += res.length;
    }
    return inserted;
  },

  listFestivals(db: Db, familyId: string): Promise<FestivalBudget[]> {
    return db.select().from(festivalBudgets).where(eq(festivalBudgets.familyId, familyId));
  },

  async getFestival(db: Db | Tx, familyId: string, id: string): Promise<FestivalBudget | null> {
    const [row] = await db
      .select()
      .from(festivalBudgets)
      .where(and(eq(festivalBudgets.id, id), eq(festivalBudgets.familyId, familyId)));
    return row ?? null;
  },

  async insertFestival(db: Db | Tx, values: NewFestivalBudget): Promise<FestivalBudget> {
    const [row] = await db.insert(festivalBudgets).values(values).returning();
    return row!;
  },

  async updateFestival(
    db: Db | Tx,
    familyId: string,
    id: string,
    set: Partial<NewFestivalBudget>,
  ): Promise<FestivalBudget | null> {
    const [row] = await db
      .update(festivalBudgets)
      .set({ ...set, updatedAt: new Date() })
      .where(and(eq(festivalBudgets.id, id), eq(festivalBudgets.familyId, familyId)))
      .returning();
    return row ?? null;
  },

  listFestivalLines(db: Db, festivalIds: string[]): Promise<FestivalLine[]> {
    if (festivalIds.length === 0) return Promise.resolve([]);
    return db.select().from(festivalBudgetLines).where(inArray(festivalBudgetLines.festivalId, festivalIds));
  },

  /** Replaces all lines of a festival. */
  async replaceFestivalLines(
    db: Db | Tx,
    festivalId: string,
    lines: { categoryId: string; limitPaisa: number }[],
  ): Promise<void> {
    await db.delete(festivalBudgetLines).where(eq(festivalBudgetLines.festivalId, festivalId));
    if (lines.length > 0) {
      await db.insert(festivalBudgetLines).values(lines.map((l) => ({ ...l, festivalId })));
    }
  },

  async deleteFestival(db: Db, familyId: string, id: string): Promise<boolean> {
    const deleted = await db
      .delete(festivalBudgets)
      .where(and(eq(festivalBudgets.id, id), eq(festivalBudgets.familyId, familyId)))
      .returning({ id: festivalBudgets.id });
    return deleted.length > 0;
  },
};
