import type { Db } from "../../../platform/db.js";
import type { FamiliesFacade } from "../../families/index.js";
import { membershipRepo } from "../infra/membership.repo.js";

/** Job name, also the key of its `comms.job_state` row once it has finished. */
export const BACKFILL_JOB = "comms.backfill-conversations";

const PAGE = 200;

export interface BackfillDeps {
  db: Db;
  families: Pick<FamiliesFacade, "listMemberIds" | "listMemberUserIds" | "listMemberships">;
  clock: () => Date;
}

/**
 * Creates missing groups and fills gaps in membership if a new member's event created the group before
 * backfill reached it. Existing memberships are kept so a removal recorded by the event handlers is preserved.
 */
export async function backfillConversations(deps: BackfillDeps): Promise<{ created: number }> {
  const seen = new Set<string>();
  let created = 0;
  let after: string | null = null;
  for (;;) {
    const userIds = await deps.families.listMemberUserIds(after, PAGE);
    if (userIds.length === 0) break;
    for (const userId of userIds) {
      for (const { id: familyId } of await deps.families.listMemberships(userId)) {
        if (seen.has(familyId)) continue;
        seen.add(familyId);
        const memberIds = await deps.families.listMemberIds(familyId);
        const now = deps.clock();
        const inserted = await deps.db.transaction(async (tx) => {
          const createdId = await membershipRepo.createGroup(tx, familyId);
          const groupId = createdId ?? (await membershipRepo.findGroupId(tx, familyId));
          if (!groupId) throw new Error(`comms: group conversation of family ${familyId} not found during backfill`);
          await membershipRepo.addMissingMembers(tx, groupId, memberIds, now);
          return createdId !== null;
        });
        if (inserted) created++;
      }
    }
    if (userIds.length < PAGE) break;
    after = userIds[userIds.length - 1] ?? null;
  }
  return { created };
}

/** The job body: runs the backfill once, then writes the flag row so later starts skip it. */
export async function runBackfillOnce(deps: BackfillDeps): Promise<{ created: number } | null> {
  if (await membershipRepo.isJobDone(deps.db, BACKFILL_JOB)) return null;
  const result = await backfillConversations(deps);
  await membershipRepo.markJobDone(deps.db, BACKFILL_JOB, deps.clock());
  return result;
}

/** True when the flag row is missing, i.e. the startup hook should enqueue the job. */
export async function backfillPending(db: Db): Promise<boolean> {
  return !(await membershipRepo.isJobDone(db, BACKFILL_JOB));
}
