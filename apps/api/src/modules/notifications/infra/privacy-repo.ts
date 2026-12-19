import { eq } from "drizzle-orm";
import type { Tx } from "../../../platform/events/bus.js";
import type { EraseReport } from "../../../platform/privacy-hooks.js";
import { inboxItems, preferences } from "../schema.js";

/** Erase contract, notifications row (T-PRIV-04): inbox and preferences go; `delivery_stats` are aggregates. */
export async function eraseNotificationRows(tx: Tx, userId: string): Promise<EraseReport> {
  const inbox = await tx.delete(inboxItems).where(eq(inboxItems.userId, userId)).returning({ id: inboxItems.id });
  const prefs = await tx
    .delete(preferences)
    .where(eq(preferences.userId, userId))
    .returning({ id: preferences.userId });
  return { deleted: { inbox_items: inbox.length, preferences: prefs.length } };
}
