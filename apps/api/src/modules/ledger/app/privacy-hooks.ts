import type { Db } from "../../../platform/db.js";
import type { PrivacyHooks } from "../../../platform/privacy-hooks.js";
import { storageKeys } from "../../../platform/storage/keys.js";
import type { ObjectStorage } from "../../../platform/storage/storage.js";
import { attachmentPrefix } from "./attachments.js";
import { eraseLedgerRows } from "../infra/privacy-repo.js";

/** Erase hook of ledger (T-PRIV-04 table, row "ledger"). Receipt images of deleted private rows go too. */
export function registerLedgerEraseHook(deps: { db: Db; storage: ObjectStorage }, hooks: PrivacyHooks): void {
  hooks.registerEraseHook("ledger", async (userId, ctx) => {
    const { report, receiptKeys } = await deps.db.transaction((tx) => eraseLedgerRows(tx, userId, ctx.now));
    for (const k of receiptKeys) {
      await deps.storage.delete(storageKeys.receipt(k.familyId, k.txnId));
      await deps.storage.deleteMany(attachmentPrefix(k.familyId, k.txnId));
    }
    return { ...report, deleted: { ...report.deleted, attachments: receiptKeys.length } };
  });
}
