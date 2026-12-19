import { createHmac } from "node:crypto";
import type { Db } from "../../../platform/db.js";
import type { EventBus } from "../../../platform/events/bus.js";
import type { PrivacyHooks } from "../../../platform/privacy-hooks.js";
import { eraseIdentityRows } from "../infra/privacy-repo.js";

/** Erase hook of identity (T-PRIV-04 table, row "identity"). Idempotent; publishes `identity.UserErased.v1` once. */
export function registerIdentityEraseHook(deps: { db: Db; bus: EventBus; pepper: string }, hooks: PrivacyHooks): void {
  const phoneHash = (phone: string) => createHmac("sha256", deps.pepper).update(`p:${phone}`).digest("hex");
  hooks.registerEraseHook("identity", (userId, ctx) =>
    deps.db.transaction(async (tx) => {
      const { report, newlyErased } = await eraseIdentityRows(tx, userId, ctx.now, phoneHash);
      if (newlyErased) {
        await deps.bus.publish(tx, "identity.UserErased.v1", { userId, erasedAt: ctx.now.toISOString() });
      }
      return report;
    }),
  );
}
