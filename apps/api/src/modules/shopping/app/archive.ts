import { DEFAULT_SHOPPING_LIST_NAME, SHOPPING_KEEP_ARCHIVED, type ShoppingList } from "@amar-poribar/shared";
import { conflict, notFound } from "../../../platform/errors.js";
import { listsRepo, toList } from "../infra/lists.repo.js";
import type { ListsDeps } from "./lists.js";

/** Archives a list that has at least one ticked item; archiving the default list creates a fresh one (FR-SHOP-04). */
export async function archiveShoppingList(
  deps: ListsDeps,
  familyId: string,
  userId: string,
  listId: string,
): Promise<ShoppingList> {
  await deps.families.requireRole(familyId, userId, "member", { write: true });
  return deps.db.transaction(async (tx) => {
    await listsRepo.lockFamily(tx, familyId);
    const list = await listsRepo.find(tx, familyId, listId);
    if (!list) throw notFound("List not found");
    if (list.archivedAt) throw conflict("list_archived", "This list is archived");
    if ((await listsRepo.checkedItems(tx, listId)).length === 0) {
      throw conflict("nothing_checked", "Tick at least one item before archiving");
    }
    const archived = await listsRepo.archive(tx, listId, deps.clock());
    if (list.name === DEFAULT_SHOPPING_LIST_NAME && (await listsRepo.countActiveNamed(tx, familyId, list.name)) === 0) {
      await listsRepo.insert(tx, {
        familyId,
        name: DEFAULT_SHOPPING_LIST_NAME,
        createdBy: userId,
        createdAt: deps.clock(),
      });
    }
    return toList(archived);
  });
}

export async function listArchivedShoppingLists(
  deps: ListsDeps,
  familyId: string,
  userId: string,
): Promise<ShoppingList[]> {
  await deps.families.requireRole(familyId, userId, "viewer");
  return (await listsRepo.listArchived(deps.db, familyId)).map(toList);
}

/** Keeps the newest `SHOPPING_KEEP_ARCHIVED` archived lists per family. Idempotent. Returns lists deleted. */
export async function pruneArchives(deps: Pick<ListsDeps, "db">, keep = SHOPPING_KEEP_ARCHIVED): Promise<number> {
  let deleted = 0;
  for (const familyId of await listsRepo.familiesOverArchiveLimit(deps.db, keep)) {
    deleted += await deps.db.transaction(async (tx) => {
      await listsRepo.lockFamily(tx, familyId);
      return listsRepo.pruneArchived(tx, familyId, keep);
    });
  }
  return deleted;
}
