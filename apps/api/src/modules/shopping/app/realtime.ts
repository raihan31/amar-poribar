import type { ShoppingItem, ShoppingItemOp } from "@amar-poribar/shared";
import type { Hub } from "../../../platform/realtime/hub.js";

/** Sends one `shopping.item` frame to every online member of the family except the writer (FR-SHOP-02). */
export type ItemPublisher = (
  familyId: string,
  actorId: string,
  frame: { listId: string; item: ShoppingItem; op: ShoppingItemOp },
) => Promise<unknown>;

/**
 * The hub keeps one socket set per family, so `sendToFamily` reaches exactly the online members (viewers included)
 * on every instance. The writer is skipped: the REST response already carries the result.
 */
export function createItemPublisher(hub: Pick<Hub, "sendToFamily">, onError: (err: unknown) => void): ItemPublisher {
  return async (familyId, actorId, frame) => {
    try {
      return await hub.sendToFamily(familyId, { t: "shopping.item", ...frame }, { exceptUserId: actorId });
    } catch (err) {
      onError(err);
      return undefined;
    }
  };
}

/** Called after the write committed; a failed push never fails the request. */
export function publishItem(
  publish: ItemPublisher | undefined,
  familyId: string,
  actorId: string,
  listId: string,
  item: ShoppingItem,
  op: ShoppingItemOp,
): void {
  if (publish) void publish(familyId, actorId, { listId, item, op });
}
