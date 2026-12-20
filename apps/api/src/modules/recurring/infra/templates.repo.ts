import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import type { Tx } from "../../../platform/events/bus.js";
import { recurringSkips, recurringTemplates, remindersSent } from "../schema.js";

export type Template = typeof recurringTemplates.$inferSelect;
export type NewTemplate = typeof recurringTemplates.$inferInsert;
type Executor = Db | Tx;

export const templatesRepo = {
  listByFamily(x: Executor, familyId: string): Promise<Template[]> {
    return x.select().from(recurringTemplates).where(eq(recurringTemplates.familyId, familyId));
  },

  listActive(x: Executor): Promise<Template[]> {
    return x.select().from(recurringTemplates).where(eq(recurringTemplates.active, true));
  },

  /** Active templates in id order after the cursor; the keyset page for the reminder job. */
  listActivePage(x: Executor, after: string | null, limit: number): Promise<Template[]> {
    const active = eq(recurringTemplates.active, true);
    return x
      .select()
      .from(recurringTemplates)
      .where(after ? and(active, gt(recurringTemplates.id, after)) : active)
      .orderBy(asc(recurringTemplates.id))
      .limit(limit);
  },

  async insert(x: Executor, values: NewTemplate): Promise<Template> {
    const [row] = await x.insert(recurringTemplates).values(values).returning();
    if (!row) throw new Error("recurring template insert returned no row");
    return row;
  },

  async update(x: Executor, familyId: string, id: string, patch: Partial<NewTemplate>): Promise<Template | null> {
    const [row] = await x
      .update(recurringTemplates)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(recurringTemplates.id, id), eq(recurringTemplates.familyId, familyId)))
      .returning();
    return row ?? null;
  },

  /** Row lock held until the surrounding transaction ends. */
  async getForUpdate(tx: Tx, familyId: string, id: string): Promise<Template | null> {
    const [row] = await tx
      .select()
      .from(recurringTemplates)
      .where(and(eq(recurringTemplates.id, id), eq(recurringTemplates.familyId, familyId)))
      .for("update");
    return row ?? null;
  },

  /** Idempotent: a no-op when the month is already recorded. */
  async markConfirmed(x: Executor, id: string, month: string): Promise<void> {
    await x
      .update(recurringTemplates)
      .set({ lastConfirmedMonth: month })
      .where(
        and(eq(recurringTemplates.id, id), sql`${recurringTemplates.lastConfirmedMonth} is distinct from ${month}`),
      );
  },

  /** Skipped months per template, loaded with one query. */
  async skipsFor(x: Executor, templateIds: string[]): Promise<Map<string, Set<string>>> {
    const out = new Map<string, Set<string>>();
    if (templateIds.length === 0) return out;
    const rows = await x.select().from(recurringSkips).where(inArray(recurringSkips.templateId, templateIds));
    for (const r of rows) {
      const set = out.get(r.templateId) ?? new Set<string>();
      set.add(r.month);
      out.set(r.templateId, set);
    }
    return out;
  },

  async addSkip(x: Executor, templateId: string, month: string, userId: string): Promise<void> {
    await x.insert(recurringSkips).values({ templateId, month, skippedBy: userId }).onConflictDoNothing();
  },

  async removeSkip(x: Executor, templateId: string, month: string): Promise<void> {
    await x
      .delete(recurringSkips)
      .where(and(eq(recurringSkips.templateId, templateId), eq(recurringSkips.month, month)));
  },
};

export const remindersSentRepo = {
  /** Records one sent reminder; true only for the caller that inserted it (others lose the race and send nothing). */
  async tryInsert(x: Executor, templateId: string, month: string, kind: "before" | "due"): Promise<boolean> {
    const rows = await x
      .insert(remindersSent)
      .values({ templateId, month, kind })
      .onConflictDoNothing()
      .returning({ templateId: remindersSent.templateId });
    return rows.length > 0;
  },
};
