import { and, asc, eq, or } from "drizzle-orm";
import { DELETED_USER_ID } from "@amar-poribar/shared";
import type { Tx } from "../../../platform/events/bus.js";
import type { EraseReport } from "../../../platform/privacy-hooks.js";
import { familyInvites, familyMembers, families } from "../schema.js";

export interface FamilyEraseResult {
  report: EraseReport;
  removed: { familyId: string }[];
  deletedFamilyIds: string[];
}

const RANK = { owner: 0, admin: 1, member: 2, viewer: 3 } as const;

/**
 * Erase contract, families row (T-PRIV-04): deletes the user's memberships and the invites they created or were
 * sent; applies the orphan rules (FR-FAM-08): the oldest admin, else the oldest member, becomes owner; a family
 * left with no member is deleted. Families and the other members stay.
 */
export async function eraseFamilyRows(tx: Tx, userId: string, phone: string | null): Promise<FamilyEraseResult> {
  const mine = await tx
    .select({ familyId: familyMembers.familyId, role: familyMembers.role })
    .from(familyMembers)
    .where(eq(familyMembers.userId, userId));
  let promoted = 0;
  const deletedFamilyIds: string[] = [];
  for (const m of mine) {
    await tx.delete(familyMembers).where(and(eq(familyMembers.familyId, m.familyId), eq(familyMembers.userId, userId)));
    const rest = await tx
      .select({ userId: familyMembers.userId, role: familyMembers.role, joinedAt: familyMembers.joinedAt })
      .from(familyMembers)
      .where(eq(familyMembers.familyId, m.familyId))
      .orderBy(asc(familyMembers.joinedAt), asc(familyMembers.userId));
    if (rest.length === 0) {
      await tx.delete(families).where(eq(families.id, m.familyId));
      deletedFamilyIds.push(m.familyId);
      continue;
    }
    if (m.role === "owner" && !rest.some((r) => r.role === "owner")) {
      const next = [...rest].sort((a, b) => RANK[a.role] - RANK[b.role])[0]!;
      await tx
        .update(familyMembers)
        .set({ role: "owner" })
        .where(and(eq(familyMembers.familyId, m.familyId), eq(familyMembers.userId, next.userId)));
      promoted++;
    }
  }
  const survivingFamilies = mine.map((m) => m.familyId).filter((id) => !deletedFamilyIds.includes(id));
  // Invites of deleted families went with them (cascade); the rest created by or sent to the user are removed.
  const invitesWhere = phone
    ? or(eq(familyInvites.createdBy, userId), eq(familyInvites.phone, phone))
    : eq(familyInvites.createdBy, userId);
  const invites = await tx.delete(familyInvites).where(invitesWhere).returning({ id: familyInvites.id });
  const accepted = await tx
    .update(familyInvites)
    .set({ acceptedBy: DELETED_USER_ID })
    .where(eq(familyInvites.acceptedBy, userId))
    .returning({ id: familyInvites.id });
  return {
    removed: survivingFamilies.map((familyId) => ({ familyId })),
    deletedFamilyIds,
    report: {
      deleted: { memberships: mine.length, invites: invites.length, families: deletedFamilyIds.length },
      anonymised: { owner_promotions: promoted, accepted_invites: accepted.length },
      kept: { families: survivingFamilies.length },
    },
  };
}
