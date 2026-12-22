import type { Db } from "../../../platform/db.js";
import type { PrivacyHooks } from "../../../platform/privacy-hooks.js";
import { anonymiseUser, listForExport } from "../infra/privacy.repo.js";

/** Export and erase hooks of shopping (FR-PRIV-03/04). */
export function registerShoppingPrivacyHooks(deps: { db: Db }, hooks: PrivacyHooks): void {
  hooks.registerExportHook("shopping", async (userId) => {
    const { lists, items } = await listForExport(deps.db, userId);
    const body = {
      lists: lists.map((l) => ({ id: l.id, name: l.name, createdAt: l.createdAt.toISOString() })),
      items: items.map((i) => ({
        id: i.id,
        listId: i.listId,
        name: i.name,
        qtyText: i.qtyText,
        estPricePaisa: i.estPricePaisa,
        checkedAt: i.checkedAt?.toISOString() ?? null,
        updatedAt: i.updatedAt.toISOString(),
      })),
    };
    return {
      name: "shopping",
      files: [{ path: "shopping/lists.json", contentType: "application/json", body: JSON.stringify(body, null, 2) }],
    };
  });
  hooks.registerEraseHook("shopping", async (userId) => {
    const counts = await deps.db.transaction((tx) => anonymiseUser(tx, userId));
    return { anonymised: counts };
  });
}
