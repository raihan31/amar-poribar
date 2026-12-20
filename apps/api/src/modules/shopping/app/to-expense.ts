import { SHOPPING_DRAFT_NOTE_MAX, type ShoppingToExpenseResponse } from "@amar-poribar/shared";
import { notFound } from "../../../platform/errors.js";
import type { LedgerFacade } from "../../ledger/index.js";
import { listsRepo } from "../infra/lists.repo.js";
import type { ListsDeps } from "./lists.js";

export interface ToExpenseDeps extends ListsDeps {
  ledger: Pick<LedgerFacade, "getCategoriesByKeys">;
}

const NOTE_PREFIX = "বাজার: ";

/** "বাজার: চাল, ডাল, ইলিশ": first five checked names, capped at 120 characters. */
export function expenseNote(names: readonly string[]): string {
  return Array.from(NOTE_PREFIX + names.slice(0, 5).join(", "))
    .slice(0, SHOPPING_DRAFT_NOTE_MAX)
    .join("");
}

/** Turns the ticked items into an expense draft. Never writes to the ledger (FR-SHOP-03). */
export async function shoppingToExpense(
  deps: ToExpenseDeps,
  familyId: string,
  userId: string,
  listId: string,
): Promise<ShoppingToExpenseResponse> {
  await deps.families.requireRole(familyId, userId, "member");
  const list = await listsRepo.find(deps.db, familyId, listId);
  if (!list) throw notFound("List not found");
  const checked = await listsRepo.checkedItems(deps.db, listId);
  const [bazaar] = await deps.ledger.getCategoriesByKeys(familyId, ["bazaar"]);
  return {
    draft: {
      type: "expense",
      amountPaisa: checked.reduce((sum, i) => sum + (i.estPricePaisa ?? 0), 0),
      feePaisa: 0,
      occurredAt: deps.clock().toISOString(),
      categoryKey: bazaar ? "bazaar" : null,
      categoryId: bazaar?.id ?? null,
      accountType: null,
      note: expenseNote(checked.map((i) => i.name)),
      counterparty: null,
      trxId: null,
      source: "manual",
      confidence: 1,
    },
    itemIds: checked.map((i) => i.id),
  };
}
