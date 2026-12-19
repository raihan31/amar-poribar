import { DELETED_USER_ID } from "@amar-poribar/shared";
import { eq, or } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import type { Tx } from "../../../platform/events/bus.js";
import { items, lists } from "../schema.js";

/** Lists the user created and items the user added or ticked (FR-PRIV-03). */
export async function listForExport(db: Db, userId: string) {
  const ownLists = await db.select().from(lists).where(eq(lists.createdBy, userId));
  const ownItems = await db
    .select()
    .from(items)
    .where(or(eq(items.addedBy, userId), eq(items.checkedBy, userId)));
  return { lists: ownLists, items: ownItems };
}

/** Shared family lists stay; the person is replaced by the deleted-user placeholder (FR-PRIV-04). */
export async function anonymiseUser(tx: Tx, userId: string) {
  const l = await tx
    .update(lists)
    .set({ createdBy: DELETED_USER_ID })
    .where(eq(lists.createdBy, userId))
    .returning({ id: lists.id });
  const added = await tx
    .update(items)
    .set({ addedBy: DELETED_USER_ID })
    .where(eq(items.addedBy, userId))
    .returning({ id: items.id });
  const checked = await tx
    .update(items)
    .set({ checkedBy: DELETED_USER_ID })
    .where(eq(items.checkedBy, userId))
    .returning({ id: items.id });
  return { lists: l.length, items: new Set([...added, ...checked].map((r) => r.id)).size };
}
