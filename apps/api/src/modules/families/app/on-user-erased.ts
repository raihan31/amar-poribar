import type { Db } from "../../../platform/db.js";
import type { EventBus } from "../../../platform/events/bus.js";
import { familiesRepo } from "../infra/families.repo.js";
import { memberRepo } from "../infra/member-repo.js";

const DELETION_GRACE_DAYS = 30;

/**
 * FR-FAM-08: remove the erased user from every family. If they owned it, the oldest admin (by joined_at), else the
 * oldest member, becomes owner; viewers never do. With nobody left the family is scheduled for deletion in 30 days.
 * Idempotent: a second delivery finds no memberships and does nothing.
 */
export async function onUserErased(deps: { db: Db; bus: EventBus; clock: () => Date }, userId: string): Promise<void> {
  const familyIds = await memberRepo.familyIdsForUser(deps.db, userId);
  for (const familyId of familyIds) {
    await deps.db.transaction(async (tx) => {
      if (!(await familiesRepo.lock(tx, familyId))) return;
      const members = await memberRepo.listByJoined(tx, familyId);
      const me = members.find((m) => m.userId === userId);
      if (!me) return;
      await memberRepo.deleteMember(tx, familyId, userId);
      await deps.bus.publish(tx, "families.MemberRemoved.v1", { familyId, userId }, { familyId });
      const rest = members.filter((m) => m.userId !== userId);
      if (rest.length === 0) {
        const at = new Date(deps.clock().getTime() + DELETION_GRACE_DAYS * 86_400_000);
        await familiesRepo.setScheduledDeletion(tx, familyId, at);
        await deps.bus.publish(
          tx,
          "families.FamilyScheduledForDeletion.v1",
          { familyId, scheduledDeletionAt: at.toISOString() },
          { familyId },
        );
        return;
      }
      if (me.role !== "owner" || rest.some((m) => m.role === "owner")) return;
      const heir = rest.find((m) => m.role === "admin") ?? rest.find((m) => m.role === "member");
      if (heir) await memberRepo.setRole(tx, familyId, heir.userId, "owner");
    });
  }
}

/** Publishes `families.FamilyDeleted.v1` and removes the row for every memberless family past its date. */
export async function deleteScheduledFamilies(deps: { db: Db; bus: EventBus; clock: () => Date }): Promise<void> {
  for (const familyId of await familiesRepo.dueForDeletion(deps.db, deps.clock())) {
    await deps.db.transaction(async (tx) => {
      if (!(await familiesRepo.lock(tx, familyId))) return;
      await deps.bus.publish(tx, "families.FamilyDeleted.v1", { familyId }, { familyId });
      await familiesRepo.deleteFamily(tx, familyId);
    });
  }
}
