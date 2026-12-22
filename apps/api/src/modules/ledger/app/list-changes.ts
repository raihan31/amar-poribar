import type { SyncTransaction } from "@amar-poribar/shared";
import { transactionsRepo, type Transaction } from "../infra/transactions.repo.js";
import type { LedgerDeps } from "./deps.js";

export const SYNC_PAGE = 500;

export function toWire(r: Transaction): SyncTransaction {
  return {
    id: r.id,
    type: r.type,
    amountPaisa: r.amountPaisa,
    feePaisa: r.feePaisa,
    occurredAt: r.occurredAt.toISOString(),
    categoryId: r.categoryId,
    accountId: r.accountId,
    toAccountId: r.toAccountId,
    splitGroupId: r.splitGroupId,
    note: r.note,
    counterparty: r.counterparty,
    trxId: r.trxId,
    source: r.source,
    isPrivate: r.isPrivate,
    deletedAt: r.deletedAt ? r.deletedAt.toISOString() : null,
    hlc: r.hlc,
  };
}

export interface ChangesPage {
  rows: SyncTransaction[];
  /** Highest `syncSeq` in `rows`, or the cursor that was passed when there are none. */
  lastSeq: number;
  more: boolean;
}

/**
 * Everything the device has not downloaded yet, by delivery order (not HLC), tombstones included.
 * Other members' private entries are never sent (FR-TXN-05). Role gating is the caller's job.
 */
export async function listChangesSince(
  deps: LedgerDeps,
  familyId: string,
  viewerUserId: string,
  cursorSeq: number,
  limit: number = SYNC_PAGE,
): Promise<ChangesPage> {
  const rows = await transactionsRepo.changesAfter(deps.db, familyId, viewerUserId, cursorSeq, limit + 1);
  const page = rows.slice(0, limit);
  return { rows: page.map(toWire), lastSeq: page.at(-1)?.syncSeq ?? cursorSeq, more: rows.length > limit };
}
