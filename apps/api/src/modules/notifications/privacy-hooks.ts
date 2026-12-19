import type { Db } from "../../platform/db.js";
import type { PrivacyHooks } from "../../platform/privacy-hooks.js";
import { eraseNotificationRows } from "./infra/privacy-repo.js";

/** Erase hook of notifications (T-PRIV-04 table, row "notifications"). */
export function registerNotificationsEraseHook(deps: { db: Db }, hooks: PrivacyHooks): void {
  hooks.registerEraseHook("notifications", (userId) => deps.db.transaction((tx) => eraseNotificationRows(tx, userId)));
}
