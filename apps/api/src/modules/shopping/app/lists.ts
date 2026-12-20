import {
  DEFAULT_SHOPPING_LIST_NAME,
  SHOPPING_MAX_ACTIVE_LISTS,
  type CreateShoppingItem,
  type ShoppingItem,
  type ShoppingList,
  type ShoppingListWithItems,
  type UpdateShoppingItem,
} from "@amar-poribar/shared";
import type { Db } from "../../../platform/db.js";
import { conflict, notFound } from "../../../platform/errors.js";
import type { FamiliesFacade } from "../../families/index.js";
import { publishItem, type ItemPublisher } from "./realtime.js";
import { listsRepo, toItem, toList, type ItemPatch } from "../infra/lists.repo.js";

export interface ListsDeps {
  db: Db;
  families: Pick<FamiliesFacade, "requireRole">;
  clock: () => Date;
  /** Pushes `shopping.item` frames to the family's other online members (T-SHOP-02); absent without a hub. */
  publish?: ItemPublisher;
}

/** Viewers read; members and above write; a suspended family answers 423 on writes (FR-FAM-09). */
const read = (d: ListsDeps, familyId: string, userId: string) => d.families.requireRole(familyId, userId, "viewer");
const write = (d: ListsDeps, familyId: string, userId: string) =>
  d.families.requireRole(familyId, userId, "member", { write: true });

/** Active lists; the default `বাজার` list is created on the family's first call (FR-SHOP-01). */
export async function listShoppingLists(deps: ListsDeps, familyId: string, userId: string): Promise<ShoppingList[]> {
  await read(deps, familyId, userId);
  const existing = await listsRepo.listActive(deps.db, familyId);
  if (existing.length > 0) return existing.map(toList);
  return deps.db.transaction(async (tx) => {
    await listsRepo.lockFamily(tx, familyId);
    if ((await listsRepo.countAll(tx, familyId)) === 0) {
      await listsRepo.insert(tx, {
        familyId,
        name: DEFAULT_SHOPPING_LIST_NAME,
        createdBy: userId,
        createdAt: deps.clock(),
      });
    }
    return (await listsRepo.listActive(tx, familyId)).map(toList);
  });
}

export async function createShoppingList(
  deps: ListsDeps,
  familyId: string,
  userId: string,
  input: { name: string },
): Promise<ShoppingList> {
  await write(deps, familyId, userId);
  return deps.db.transaction(async (tx) => {
    await listsRepo.lockFamily(tx, familyId);
    if ((await listsRepo.countActive(tx, familyId)) >= SHOPPING_MAX_ACTIVE_LISTS) {
      throw conflict("list_limit", "Too many shopping lists");
    }
    const row = await listsRepo.insert(tx, { familyId, name: input.name, createdBy: userId, createdAt: deps.clock() });
    return toList(row);
  });
}

export async function getShoppingList(
  deps: ListsDeps,
  familyId: string,
  userId: string,
  listId: string,
  since?: string,
): Promise<ShoppingListWithItems> {
  await read(deps, familyId, userId);
  const list = await listsRepo.find(deps.db, familyId, listId);
  if (!list) throw notFound("List not found");
  const rows = since
    ? await listsRepo.listItemsSince(deps.db, listId, new Date(since))
    : await listsRepo.listItems(deps.db, listId);
  return { ...toList(list), items: rows.map(toItem) };
}

async function writableList(deps: ListsDeps, familyId: string, userId: string, listId: string) {
  await write(deps, familyId, userId);
  const list = await listsRepo.find(deps.db, familyId, listId);
  if (!list) throw notFound("List not found");
  if (list.archivedAt) throw conflict("list_archived", "This list is archived");
}

/** Idempotent by `id`: a retry with the same id returns the stored item and `created: false`. */
export async function addShoppingItem(
  deps: ListsDeps,
  familyId: string,
  userId: string,
  listId: string,
  input: CreateShoppingItem,
): Promise<{ item: ShoppingItem; created: boolean }> {
  await writableList(deps, familyId, userId, listId);
  const result = await deps.db.transaction(async (tx) => {
    if (input.id) {
      const existing = await listsRepo.findItem(tx, listId, input.id);
      if (existing) return { item: toItem(existing), created: false };
      if (await listsRepo.itemExists(tx, input.id)) throw conflict("id_in_use", "Item id already used");
    }
    const row = await listsRepo.insertItem(tx, {
      ...(input.id ? { id: input.id } : {}),
      listId,
      name: input.name,
      qtyText: input.qtyText ?? null,
      estPricePaisa: input.estPricePaisa ?? null,
      addedBy: userId,
      position: await listsRepo.nextPosition(tx, listId),
      updatedAt: deps.clock(),
    });
    return { item: toItem(row), created: true };
  });
  if (result.created) publishItem(deps.publish, familyId, userId, listId, result.item, "upsert");
  return result;
}

export async function updateShoppingItem(
  deps: ListsDeps,
  familyId: string,
  userId: string,
  listId: string,
  itemId: string,
  input: UpdateShoppingItem,
): Promise<ShoppingItem> {
  await writableList(deps, familyId, userId, listId);
  const current = await listsRepo.findItem(deps.db, listId, itemId);
  if (!current || current.deletedAt) throw notFound("Item not found");
  const now = deps.clock();
  const nowIso = now.toISOString();
  // Last write wins per field (DEC-14). The cutoff is the offline edit time, else the time the client last saw.
  const cutoff = input.clientUpdatedAt ?? input.ifUpdatedAt;
  const stamps = { ...current.fieldUpdatedAt };
  const newer = (field: string) => {
    const at = stamps[field];
    return cutoff !== undefined && at !== undefined && at > cutoff;
  };
  const editedAt = input.clientUpdatedAt && input.clientUpdatedAt < nowIso ? input.clientUpdatedAt : nowIso;
  const patch: ItemPatch = { updatedAt: now };
  let changed = false;
  const accept = (field: string) => {
    if (newer(field)) return false;
    stamps[field] = editedAt;
    changed = true;
    return true;
  };
  if (input.name !== undefined && accept("name")) patch.name = input.name;
  if (input.qtyText !== undefined && accept("qtyText")) patch.qtyText = input.qtyText;
  if (input.estPricePaisa !== undefined && accept("estPricePaisa")) patch.estPricePaisa = input.estPricePaisa;
  if (input.position !== undefined && accept("position")) patch.position = input.position;
  if (input.checked !== undefined && accept("checked")) {
    if (input.checked && !current.checkedAt) {
      patch.checkedBy = userId;
      patch.checkedAt = now;
    } else if (!input.checked) {
      patch.checkedBy = null;
      patch.checkedAt = null;
    }
  }
  // Every field lost the conflict: return the stored item unchanged, never 409.
  if (!changed) return toItem(current);
  patch.fieldUpdatedAt = stamps;
  const item = toItem(await listsRepo.updateItem(deps.db, itemId, patch));
  publishItem(deps.publish, familyId, userId, listId, item, "upsert");
  return item;
}

/** Soft delete; deleting an already deleted item succeeds. */
export async function deleteShoppingItem(
  deps: ListsDeps,
  familyId: string,
  userId: string,
  listId: string,
  itemId: string,
): Promise<void> {
  await writableList(deps, familyId, userId, listId);
  const current = await listsRepo.findItem(deps.db, listId, itemId);
  if (!current) throw notFound("Item not found");
  if (current.deletedAt) return;
  await listsRepo.softDeleteItem(deps.db, itemId, deps.clock());
  const gone = await listsRepo.findItem(deps.db, listId, itemId);
  if (gone) publishItem(deps.publish, familyId, userId, listId, toItem(gone), "delete");
}
