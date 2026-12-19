import { randomUUID } from "node:crypto";
import type { CreateSplitInput, Role, TransactionListItem } from "@amar-poribar/shared";
import { HttpError } from "../../../platform/errors.js";
import { stampChange } from "../infra/stamp-change.js";
import { transactionsRepo, type Transaction } from "../infra/transactions.repo.js";
import type { Actor } from "./create-transaction.js";
import type { LedgerDeps } from "./deps.js";
import { toListItems } from "./list-transactions.js";
import { publishCreated, publishDeleted } from "./publish.js";
import { assertRefs } from "./queries.js";

export interface SplitGroup {
  groupId: string;
  totalPaisa: number;
  children: TransactionListItem[];
}

/**
 * FR-TXN-08. Only child rows exist, each a normal expense sharing one `split_group_id`; the group total is the sum
 * of its children. All children commit together or not at all. The first child carries the attachment, if any.
 */
export async function createSplit(
  deps: LedgerDeps,
  input: { familyId: string; actor: Actor; data: CreateSplitInput },
): Promise<SplitGroup> {
  const { familyId, actor, data } = input;
  if (data.attachmentKey && !data.attachmentKey.startsWith(`receipts/${familyId}/`)) {
    throw new HttpError(422, "attachment_missing", "The image was not uploaded");
  }
  if (data.attachmentKey?.includes("..")) throw new HttpError(422, "attachment_missing", "The image was not uploaded");
  await assertRefs(deps.db, familyId, { accountId: data.accountId });
  for (const categoryId of new Set(data.lines.map((l) => l.categoryId))) {
    await assertRefs(deps.db, familyId, { categoryId });
  }
  const groupId = randomUUID();
  const rows = await deps.db.transaction(async (tx) => {
    const out: Transaction[] = [];
    for (const [i, line] of data.lines.entries()) {
      const row = await transactionsRepo.insert(tx, {
        familyId,
        splitGroupId: groupId,
        type: "expense",
        amountPaisa: line.amountPaisa,
        occurredAt: new Date(data.occurredAt),
        categoryId: line.categoryId,
        accountId: data.accountId,
        note: line.note ?? data.note,
        source: data.source,
        attachmentKey: i === 0 ? (data.attachmentKey ?? null) : null,
        paidByUserId: actor.userId,
        createdBy: actor.userId,
        ...stampChange(),
      });
      await publishCreated(deps.bus, tx, row);
      out.push(row);
    }
    return out;
  });
  return toGroup(deps, groupId, rows, actor.userId);
}

async function toGroup(deps: LedgerDeps, groupId: string, rows: Transaction[], userId: string): Promise<SplitGroup> {
  return {
    groupId,
    totalPaisa: rows.reduce((sum, r) => sum + r.amountPaisa, 0),
    children: await toListItems(deps, rows, userId),
  };
}

export async function getSplit(
  deps: LedgerDeps,
  input: { familyId: string; groupId: string; userId: string },
): Promise<SplitGroup> {
  const rows = await transactionsRepo.findGroup(deps.db, input.familyId, input.userId, input.groupId);
  if (rows.length === 0) throw new HttpError(404, "not_found", "Split not found");
  return toGroup(deps, input.groupId, rows, input.userId);
}

export async function deleteSplit(
  deps: LedgerDeps,
  input: { familyId: string; groupId: string; actorId: string; role: Role },
): Promise<void> {
  const { familyId, groupId, actorId, role } = input;
  const rows = await transactionsRepo.findGroup(deps.db, familyId, actorId, groupId);
  if (rows.length === 0) throw new HttpError(404, "not_found", "Split not found");
  if (rows.some((r) => r.createdBy !== actorId) && !deps.families.canEditAll(role)) {
    throw new HttpError(403, "forbidden", "You can only delete your own entries");
  }
  await deps.db.transaction(async (tx) => {
    for (const r of rows) {
      const row = await transactionsRepo.softDelete(tx, r.id, r.hlc);
      await publishDeleted(deps.bus, tx, row);
    }
  });
}
