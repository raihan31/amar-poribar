import { and, asc, eq, gt, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type { PgInsertValue, PgUpdateSetSource } from "drizzle-orm/pg-core";
import { purgeMarks, transactions } from "../schema.js";
import type { Executor } from "./catalog.repo.js";
import { stampChange } from "./stamp-change.js";
import { notPrivateToOthers, visibleTo } from "../infra/visibility.js";

export type Transaction = typeof transactions.$inferSelect;
export type NewTransaction = PgInsertValue<typeof transactions>;
export type TransactionChanges = PgUpdateSetSource<typeof transactions>;

export const transactionsRepo = {
  async findVisible(x: Executor, familyId: string, userId: string, txnId: string): Promise<Transaction | null> {
    const [row] = await x
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, txnId), visibleTo(familyId, { userId })));
    return row ?? null;
  },

  /** Row lock for the sync merge. */
  async lockById(x: Executor, txnId: string): Promise<Transaction | null> {
    const [row] = await x.select().from(transactions).where(eq(transactions.id, txnId)).for("update");
    return row ?? null;
  },

  /** Any family, deleted or not: the caller decides what the row's owner may learn. */
  async findById(x: Executor, txnId: string): Promise<Transaction | null> {
    const [row] = await x.select().from(transactions).where(eq(transactions.id, txnId));
    return row ?? null;
  },

  async findVisibleByTrxId(x: Executor, familyId: string, userId: string, trxId: string): Promise<Transaction | null> {
    const [row] = await x
      .select()
      .from(transactions)
      .where(and(eq(transactions.trxId, trxId), visibleTo(familyId, { userId })));
    return row ?? null;
  },

  /** Plain insert: a duplicate id or TrxID surfaces as a unique violation for the caller to translate. */
  async insert(x: Executor, values: NewTransaction): Promise<Transaction> {
    const [row] = await x.insert(transactions).values(values).returning();
    return row!;
  },

  async update(x: Executor, txnId: string, set: TransactionChanges): Promise<Transaction> {
    const [row] = await x.update(transactions).set(set).where(eq(transactions.id, txnId)).returning();
    return row!;
  },

  /** Live children of a split group, in creation order, as visible to the user (T-LED-10). */
  findGroup(x: Executor, familyId: string, userId: string, groupId: string): Promise<Transaction[]> {
    return x
      .select()
      .from(transactions)
      .where(and(eq(transactions.splitGroupId, groupId), visibleTo(familyId, { userId })))
      .orderBy(asc(transactions.syncSeq));
  },

  /** Receipt photos are not synced: no HLC or sync sequence change (T-LED-09). */
  async setAttachmentKey(x: Executor, txnId: string, key: string | null): Promise<void> {
    await x.update(transactions).set({ attachmentKey: key }).where(eq(transactions.id, txnId));
  },

  /** Everything after `seq` in delivery order, tombstones included, minus other members' private entries. */
  changesAfter(x: Executor, familyId: string, userId: string, seq: number, limit: number): Promise<Transaction[]> {
    return x
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.familyId, familyId),
          seq > 0 ? gt(transactions.syncSeq, seq) : undefined,
          notPrivateToOthers(userId),
        ),
      )
      .orderBy(asc(transactions.syncSeq))
      .limit(limit);
  },

  /** Tombstone: the row stays so that devices learn about the delete (FR-SYNC-05). */
  async softDelete(x: Executor, txnId: string, prevHlc: string): Promise<Transaction> {
    return transactionsRepo.update(x, txnId, { deletedAt: new Date(), ...stampChange(prevHlc) });
  },

  /** Tombstones deleted before `cutoff` (purge job). */
  async staleTombstones(
    x: Executor,
    cutoff: Date,
    limit: number,
  ): Promise<{ id: string; familyId: string; syncSeq: number }[]> {
    return x
      .select({ id: transactions.id, familyId: transactions.familyId, syncSeq: transactions.syncSeq })
      .from(transactions)
      .where(and(isNotNull(transactions.deletedAt), lt(transactions.deletedAt, cutoff)))
      .limit(limit);
  },

  /** Hard delete; only rows still deleted before `cutoff` (a concurrent restore wins). */
  async purgeTombstones(x: Executor, ids: string[], cutoff: Date): Promise<void> {
    await x
      .delete(transactions)
      .where(and(inArray(transactions.id, ids), isNotNull(transactions.deletedAt), lt(transactions.deletedAt, cutoff)));
  },

  /** Raises the family's purge mark to at least `seq` (never lowers it). */
  async markPurged(x: Executor, familyId: string, seq: number, at: Date): Promise<void> {
    await x
      .insert(purgeMarks)
      .values({ familyId, purgedThroughSeq: seq, at })
      .onConflictDoUpdate({
        target: purgeMarks.familyId,
        set: { purgedThroughSeq: sql`greatest(${purgeMarks.purgedThroughSeq}, excluded.purged_through_seq)`, at },
      });
  },

  async purgedThroughSeq(x: Executor, familyId: string): Promise<number> {
    const [row] = await x
      .select({ seq: purgeMarks.purgedThroughSeq })
      .from(purgeMarks)
      .where(eq(purgeMarks.familyId, familyId));
    return row?.seq ?? 0;
  },
};
