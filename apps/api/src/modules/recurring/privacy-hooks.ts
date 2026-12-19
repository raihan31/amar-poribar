import type { Db } from "../../platform/db.js";
import type { PrivacyHooks } from "../../platform/privacy-hooks.js";
import { eraseRecurringRows } from "./infra/privacy-repo.js";

/** Erase hook of recurring (T-PRIV-04 table, row "budgeting / recurring"). */
export function registerRecurringEraseHook(deps: { db: Db }, hooks: PrivacyHooks): void {
  hooks.registerEraseHook("recurring", (userId) => eraseRecurringRows(deps.db, userId));
}
