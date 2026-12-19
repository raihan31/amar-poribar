import { asc, eq } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { planLimits, plans } from "../schema.js";

export type PlanRow = typeof plans.$inferSelect;
export type PlanLimitRow = typeof planLimits.$inferSelect;

/** Active plans in display order. */
export function listActivePlans(db: Db): Promise<PlanRow[]> {
  return db.select().from(plans).where(eq(plans.active, true)).orderBy(asc(plans.sort));
}

export function listPlanLimits(db: Db): Promise<PlanLimitRow[]> {
  return db.select().from(planLimits);
}

/** Every plan, active or not, in display order (staff view). */
export function listAllPlans(db: Db): Promise<PlanRow[]> {
  return db.select().from(plans).orderBy(asc(plans.sort));
}

/** A database or a transaction. */
type Exec = Pick<Db, "select" | "insert" | "update">;

export async function updatePlanRow(
  db: Exec,
  planId: string,
  set: { priceMonthPaisa?: number; priceYearPaisa?: number | null },
): Promise<void> {
  await db.update(plans).set(set).where(eq(plans.id, planId));
}

export async function upsertPlanLimit(
  db: Exec,
  planId: string,
  key: string,
  v: { intValue: number | null; boolValue: boolean | null },
): Promise<void> {
  await db
    .insert(planLimits)
    .values({ planId, key, ...v })
    .onConflictDoUpdate({ target: [planLimits.planId, planLimits.key], set: v });
}
