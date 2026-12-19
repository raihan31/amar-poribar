import type { Db } from "../../../platform/db.js";
import type { EventBus } from "../../../platform/events/bus.js";
import type { PrivacyHooks } from "../../../platform/privacy-hooks.js";
import { eraseFamilyRows } from "../infra/privacy-repo.js";
import type { IdentityFacade } from "../../identity/index.js";

/**
 * Erase hook of families (T-PRIV-04 table, row "families"). The phone is read from identity before it is
 * anonymised: `privacy` runs the identity hook only after every other module reported done.
 */
export function registerFamiliesEraseHook(
  deps: { db: Db; bus: EventBus; identity: Pick<IdentityFacade, "getUserWithPhone"> },
  hooks: PrivacyHooks,
): void {
  hooks.registerEraseHook("families", async (userId) => {
    const user = await deps.identity.getUserWithPhone(userId);
    const phone = user && !user.phone.startsWith("erased:") ? user.phone : null;
    return deps.db.transaction(async (tx) => {
      const res = await eraseFamilyRows(tx, userId, phone);
      for (const { familyId } of res.removed) {
        await deps.bus.publish(tx, "families.MemberRemoved.v1", { familyId, userId }, { familyId });
      }
      for (const familyId of res.deletedFamilyIds) {
        await deps.bus.publish(tx, "families.FamilyDeleted.v1", { familyId }, { familyId });
      }
      return res.report;
    });
  });
}
