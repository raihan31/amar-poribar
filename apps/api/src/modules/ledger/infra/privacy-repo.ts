import { and, eq, or } from "drizzle-orm";
import { DELETED_USER_ID } from "@amar-poribar/shared";
import type { Tx } from "../../../platform/events/bus.js";
import type { EraseReport } from "../../../platform/privacy-hooks.js";
import { accounts, merchantRules, transactions } from "../schema.js";
import { stampChange } from "./stamp-change.js";
import { transactionsRepo } from "./transactions.repo.js";

/**
 * Erase contract, ledger row (T-PRIV-04): hard-deletes private transactions the user created; for the kept
 * non-private transactions and accounts the user's id is replaced by the "deleted user" id. Anonymised rows get a
 * new sync sequence so devices download the change. Merchant rules the user created are deleted.
 */
export async function eraseLedgerRows(
  tx: Tx,
  userId: string,
  now: Date,
): Promise<{ report: EraseReport; receiptKeys: { familyId: string; txnId: string }[] }> {
  const gone = await tx
    .delete(transactions)
    .where(and(eq(transactions.createdBy, userId), eq(transactions.isPrivate, true)))
    .returning({ id: transactions.id, familyId: transactions.familyId });
  // One write per row so each gets its own HLC and sync sequence (FR-TXN-11).
  const touched = await tx
    .select({
      id: transactions.id,
      hlc: transactions.hlc,
      createdBy: transactions.createdBy,
      paidBy: transactions.paidByUserId,
    })
    .from(transactions)
    .where(or(eq(transactions.createdBy, userId), eq(transactions.paidByUserId, userId)));
  for (const row of touched) {
    await transactionsRepo.update(tx, row.id, {
      ...(row.createdBy === userId ? { createdBy: DELETED_USER_ID } : {}),
      ...(row.paidBy === userId ? { paidByUserId: DELETED_USER_ID } : {}),
      ...stampChange(row.hlc),
    });
  }
  const owned = await tx
    .update(accounts)
    .set({ ownerUserId: DELETED_USER_ID, updatedAt: now })
    .where(eq(accounts.ownerUserId, userId))
    .returning({ id: accounts.id });
  const rules = await tx
    .delete(merchantRules)
    .where(eq(merchantRules.createdBy, userId))
    .returning({ id: merchantRules.id });
  return {
    receiptKeys: gone.map((g) => ({ familyId: g.familyId, txnId: g.id })),
    report: {
      deleted: { private_transactions: gone.length, merchant_rules: rules.length },
      anonymised: { transactions: touched.length, accounts: owned.length },
      kept: { transactions: touched.length },
    },
  };
}
