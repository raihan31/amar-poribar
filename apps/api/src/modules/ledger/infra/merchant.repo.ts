import { and, count, eq, sql } from "drizzle-orm";
import { categories, merchantRules } from "../schema.js";
import type { Executor } from "./catalog.repo.js";

export type MerchantRule = typeof merchantRules.$inferSelect;
export type MerchantRuleRow = MerchantRule & { categoryKey: string; categoryNameBn: string; categoryNameEn: string };

const withCategory = {
  rule: merchantRules,
  categoryKey: categories.key,
  categoryNameBn: categories.nameBn,
  categoryNameEn: categories.nameEn,
};

const flatten = (r: {
  rule: MerchantRule;
  categoryKey: string;
  categoryNameBn: string;
  categoryNameEn: string;
}): MerchantRuleRow => ({
  ...r.rule,
  categoryKey: r.categoryKey,
  categoryNameBn: r.categoryNameBn,
  categoryNameEn: r.categoryNameEn,
});

export const merchantRepo = {
  async list(x: Executor, familyId: string): Promise<MerchantRuleRow[]> {
    const rows = await x
      .select(withCategory)
      .from(merchantRules)
      .innerJoin(categories, eq(categories.id, merchantRules.categoryId))
      .where(eq(merchantRules.familyId, familyId))
      .orderBy(sql`${merchantRules.createdAt} desc`, merchantRules.id);
    return rows.map(flatten);
  },

  async count(x: Executor, familyId: string): Promise<number> {
    const [r] = await x.select({ n: count() }).from(merchantRules).where(eq(merchantRules.familyId, familyId));
    return r?.n ?? 0;
  },

  async find(x: Executor, familyId: string, pattern: string): Promise<MerchantRule | undefined> {
    const [r] = await x
      .select()
      .from(merchantRules)
      .where(and(eq(merchantRules.familyId, familyId), eq(merchantRules.pattern, pattern)));
    return r;
  },

  async findById(x: Executor, familyId: string, id: string): Promise<MerchantRule | undefined> {
    const [r] = await x
      .select()
      .from(merchantRules)
      .where(and(eq(merchantRules.familyId, familyId), eq(merchantRules.id, id)));
    return r;
  },

  /** Insert, or replace the category of the same pattern (hits and creator are kept). */
  async upsert(
    x: Executor,
    v: { familyId: string; pattern: string; categoryId: string; createdBy: string },
  ): Promise<MerchantRule> {
    const [r] = await x
      .insert(merchantRules)
      .values(v)
      .onConflictDoUpdate({
        target: [merchantRules.familyId, merchantRules.pattern],
        set: { categoryId: v.categoryId },
      })
      .returning();
    return r!;
  },

  async remove(x: Executor, familyId: string, id: string): Promise<void> {
    await x.delete(merchantRules).where(and(eq(merchantRules.familyId, familyId), eq(merchantRules.id, id)));
  },

  async recordHit(x: Executor, id: string, at: Date): Promise<void> {
    await x
      .update(merchantRules)
      .set({ hits: sql`${merchantRules.hits} + 1`, lastHitAt: at })
      .where(eq(merchantRules.id, id));
  },

  async categoryKeyOf(x: Executor, categoryId: string): Promise<string | undefined> {
    const [r] = await x.select({ key: categories.key }).from(categories).where(eq(categories.id, categoryId));
    return r?.key;
  },
};
