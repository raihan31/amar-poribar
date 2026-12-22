import { and, eq, gte, isNull, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { transactions } from "../schema.js";

/** Family totals only; no amounts, notes or categories (DEC-18). */
export interface LedgerCounts {
  transactionCountLast30d: number;
}

/** @staff-safe Number of live transactions dated in the last 30 days, private entries included as a count. */
export async function getLedgerCounts(db: Db, familyId: string, now: Date): Promise<LedgerCounts> {
  const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1_000);
  const [row] = await db
    .select({ n: sql<string>`count(*)` })
    .from(transactions)
    .where(
      and(eq(transactions.familyId, familyId), gte(transactions.occurredAt, since), isNull(transactions.deletedAt)),
    );
  return { transactionCountLast30d: Number(row?.n ?? 0) };
}
