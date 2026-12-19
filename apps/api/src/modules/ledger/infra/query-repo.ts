import { and, asc, desc, eq, gte, ilike, inArray, lt, max, or, sql } from "drizzle-orm";
import { escapeLike, type TransactionFilter } from "../domain/filter.js";
import type { Viewer } from "../domain/viewer.js";
import { visibleTo } from "./visibility.js";
import { accounts, categories, merchantRules, transactions } from "../schema.js";
import type { Executor } from "./catalog.repo.js";
import type { Transaction } from "./transactions.repo.js";

export interface VisibleFilter {
  start?: Date | undefined;
  end?: Date | undefined;
  limit?: number | undefined;
  /** `asc` walks oldest first (exports). Default `desc`. */
  order?: "asc" | "desc" | undefined;
  /** Keyset cursor: the last row of the previous page, in the same `order`. */
  after?: { occurredAt: Date; id: string } | undefined;
}

/** Rows for one page, newest first. Fetches `limit + 1` so the caller can tell whether another page exists. */
export function buildPageQuery(x: Executor, familyId: string, viewer: Viewer, f: TransactionFilter) {
  const c = [visibleTo(familyId, viewer)];
  if (f.start) c.push(gte(transactions.occurredAt, f.start));
  if (f.end) c.push(lt(transactions.occurredAt, f.end));
  if (f.categoryId) c.push(eq(transactions.categoryId, f.categoryId));
  if (f.memberId) c.push(eq(transactions.paidByUserId, f.memberId));
  if (f.accountId) c.push(eq(transactions.accountId, f.accountId));
  if (f.type) c.push(eq(transactions.type, f.type));
  if (f.source) c.push(eq(transactions.source, f.source));
  if (f.q) {
    const pattern = `%${escapeLike(f.q)}%`;
    c.push(or(ilike(transactions.note, pattern), ilike(transactions.counterparty, pattern))!);
  }
  if (f.cursor) {
    c.push(
      sql`(${transactions.occurredAt}, ${transactions.id}) < (${f.cursor.t.toISOString()}::timestamptz, ${f.cursor.id}::uuid)`,
    );
  }
  return (
    x
      .select()
      .from(transactions)
      .where(and(...c))
      // "nulls last" spells the index's order (txn_family_time_idx) so no sort is needed; both columns are not null.
      .orderBy(sql`${transactions.occurredAt} desc nulls last`, sql`${transactions.id} desc nulls last`)
      .limit(f.limit + 1)
  );
}

export const queryRepo = {
  page(x: Executor, familyId: string, viewer: Viewer, filter: TransactionFilter): Promise<Transaction[]> {
    return buildPageQuery(x, familyId, viewer, filter);
  },

  async categoryNames(x: Executor, ids: string[]): Promise<Map<string, { nameBn: string; nameEn: string }>> {
    if (ids.length === 0) return new Map();
    const rows = await x
      .select({ id: categories.id, nameBn: categories.nameBn, nameEn: categories.nameEn })
      .from(categories)
      .where(inArray(categories.id, ids));
    return new Map(rows.map((r) => [r.id, r]));
  },

  async accountNames(x: Executor, ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await x
      .select({ id: accounts.id, name: accounts.name })
      .from(accounts)
      .where(inArray(accounts.id, ids));
    return new Map(rows.map((r) => [r.id, r.name]));
  },

  /** Newest first, privacy applied by `visibleTo`. */
  listVisible(x: Executor, familyId: string, viewer: Viewer, filter: VisibleFilter): Promise<Transaction[]> {
    const conditions = [visibleTo(familyId, viewer)];
    if (filter.start) conditions.push(gte(transactions.occurredAt, filter.start));
    if (filter.end) conditions.push(lt(transactions.occurredAt, filter.end));
    const asc_ = filter.order === "asc";
    if (filter.after) {
      const cmp = asc_ ? sql`>` : sql`<`;
      conditions.push(
        sql`(${transactions.occurredAt}, ${transactions.id}) ${cmp} (${filter.after.occurredAt.toISOString()}::timestamptz, ${filter.after.id}::uuid)`,
      );
    }
    const dir = asc_ ? asc : desc;
    return x
      .select()
      .from(transactions)
      .where(and(...conditions))
      .orderBy(dir(transactions.occurredAt), dir(transactions.id))
      .limit(filter.limit ?? 200);
  },

  /** Latest change of any row, tombstones included. */
  async lastActivity(x: Executor, familyId: string): Promise<Date | null> {
    const [row] = await x
      .select({ at: max(transactions.updatedAt) })
      .from(transactions)
      .where(eq(transactions.familyId, familyId));
    return row?.at ?? null;
  },

  /**
   * True when `userId` created a transaction in any family that was entered (server time) or dated (`occurred_at`,
   * so an offline entry synced late counts) inside `[start, end)`.
   */
  async createdAnyBetween(x: Executor, userId: string, start: Date, end: Date): Promise<boolean> {
    const rows = await x
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        and(
          eq(transactions.createdBy, userId),
          or(
            and(gte(transactions.createdAt, start), lt(transactions.createdAt, end)),
            and(gte(transactions.occurredAt, start), lt(transactions.occurredAt, end)),
          ),
        ),
      )
      .limit(1);
    return rows.length > 0;
  },

  async countTransactions(x: Executor, familyId: string): Promise<number> {
    const [row] = await x
      .select({ n: sql<string>`count(*)` })
      .from(transactions)
      .where(eq(transactions.familyId, familyId));
    return Number(row?.n ?? 0);
  },

  /** Families with at least one live transaction in `[start, end)` (staff metric; counts only). */
  async countActiveFamilies(x: Executor, start: Date, end: Date): Promise<number> {
    const [row] = await x
      .select({ n: sql<string>`count(distinct ${transactions.familyId})` })
      .from(transactions)
      .where(
        and(
          gte(transactions.occurredAt, start),
          lt(transactions.occurredAt, end),
          sql`${transactions.deletedAt} is null`,
        ),
      );
    return Number(row?.n ?? 0);
  },

  /** Alias with an explicit name for windows other than a month. */
  countActiveFamiliesBetween(x: Executor, start: Date, end: Date): Promise<number> {
    return queryRepo.countActiveFamilies(x, start, end);
  },

  /** Hard delete of everything the family owns in this module (FamilyDeleted). */
  async deleteFamilyRows(x: Executor, familyId: string): Promise<void> {
    await x.delete(transactions).where(eq(transactions.familyId, familyId));
    await x.delete(merchantRules).where(eq(merchantRules.familyId, familyId));
    await x.delete(categories).where(eq(categories.familyId, familyId));
    await x.delete(accounts).where(eq(accounts.familyId, familyId));
  },
};
