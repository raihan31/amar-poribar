import type { Role } from "@amar-poribar/shared";
import { HttpError } from "../../../platform/errors.js";
import { familiesRepo } from "../infra/families.repo.js";
import type { Aggregates, FamilySummaryRow, ListFamilySummariesInput } from "./aggregates.js";
import type { FamiliesDeps } from "./deps.js";
import { suspendFamily, unsuspendFamily } from "./suspension.js";
import { transferOwnership } from "./transfer-ownership.js";

export type AdminFamilyStatus = "active" | "no_owner" | "dormant" | "suspended";

/** One row of the C2 family list (FR-ADM-02): counts, masked phone, plan and status only (DEC-18). */
export interface AdminFamilyRow {
  familyId: string;
  name: string;
  ownerPhoneMasked: string | null;
  memberCount: number;
  planId: string;
  /** Filled by the admin composition from `ai.getUsageSummary`; families does not import ai. */
  aiUsed: number;
  aiQuota: number;
  lastActiveAt: Date | null;
  status: AdminFamilyStatus;
}

export interface AdminFamilyDetail extends AdminFamilyRow {
  createdAt: Date;
  /** `initials` is masked: never the display name (DEC-18). */
  members: { userId: string; initials: string; role: Role; phoneMasked: string | null }[];
  pendingInviteCount: number;
}

export interface AdminFamilyFilter {
  q?: string | undefined;
  /** Users whose phone ends with the digits typed in `q`; resolved by the admin app from identity. */
  ownerUserIds?: string[] | undefined;
  plan?: string | undefined;
  status?: AdminFamilyStatus | undefined;
  /** Percentage of the AI quota used; applied by the admin composition (usage lives in ai). */
  quotaOver?: number | undefined;
  cursor?: string | undefined;
  limit: number;
}

export interface AdminOk {
  ok: true;
}

const DORMANT_AFTER_MS = 30 * 24 * 60 * 60 * 1_000;

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const out = parts.slice(0, 2).map((p) => [...p][0]!.toUpperCase());
  return out.join("") || "?";
}

export function createAdminFacade(deps: FamiliesDeps, aggregates: Aggregates) {
  const statusOf = (r: { status: string; noOwner: boolean; lastActiveAt: Date | null }): AdminFamilyStatus => {
    if (r.status === "suspended") return "suspended";
    if (r.noOwner) return "no_owner";
    const last = r.lastActiveAt?.getTime();
    return last === undefined || deps.clock().getTime() - last > DORMANT_AFTER_MS ? "dormant" : "active";
  };
  const toRow = async (r: FamilySummaryRow): Promise<AdminFamilyRow> => {
    const quota = await familiesRepo.aiQuota(deps.db, r.familyId);
    return {
      familyId: r.familyId,
      name: r.name,
      ownerPhoneMasked: r.ownerPhoneMasked,
      memberCount: r.memberCount,
      planId: r.plan,
      aiUsed: 0,
      aiQuota: quota?.quotaMonth ?? 0,
      lastActiveAt: r.lastActiveAt,
      status: statusOf(r),
    };
  };
  const ok = async (familyId: string): Promise<AdminOk> => {
    if (!(await familiesRepo.familyById(deps.db, familyId))) throw new HttpError(404, "not_found", "Family not found");
    return { ok: true };
  };

  return {
    async listFamiliesForAdmin(
      filter: AdminFamilyFilter,
    ): Promise<{ items: AdminFamilyRow[]; nextCursor: string | null }> {
      const input: ListFamilySummariesInput = {
        query: filter.q,
        ownerUserIds: filter.ownerUserIds,
        plan: filter.plan,
        status: filter.status === "suspended" ? "suspended" : undefined,
        cursor: filter.cursor,
        limit: filter.limit,
      };
      const page = await aggregates.listFamilySummaries(input);
      const items = (await Promise.all(page.rows.map(toRow))).filter(
        (r) => !filter.status || filter.status === "suspended" || r.status === filter.status,
      );
      return { items, nextCursor: page.nextCursor };
    },
    async getFamilyForAdmin(familyId: string): Promise<AdminFamilyDetail | null> {
      const [agg, summary] = await Promise.all([
        aggregates.getFamilyAggregate(familyId),
        aggregates.getFamilySummary(familyId),
      ]);
      if (!agg || !summary) return null;
      return {
        ...(await toRow(summary)),
        createdAt: agg.createdAt,
        members: agg.members.map((m) => ({
          userId: m.userId,
          initials: initialsOf(m.displayName),
          role: m.role,
          phoneMasked: m.phoneMasked,
        })),
        pendingInviteCount: (await familiesRepo.listPendingInvites(deps.db, familyId, deps.clock())).length,
      };
    },
    async adminSuspend(familyId: string, reason: string, staffId: string): Promise<AdminOk> {
      await suspendFamily(deps, familyId, reason, { kind: "staff", id: staffId });
      return { ok: true };
    },
    async adminUnsuspend(familyId: string, staffId: string): Promise<AdminOk> {
      await unsuspendFamily(deps, familyId, { kind: "staff", id: staffId });
      return { ok: true };
    },
    async adminTransferOwnership(familyId: string, toUserId: string, staffId: string): Promise<AdminOk> {
      await transferOwnership(deps, { familyId, toUserId, actor: { kind: "staff", id: staffId } });
      return { ok: true };
    },
    /** Stub: the 30 day deletion timer arrives with the erasure flow (T-PRIV); today it only checks the family exists. */
    adminScheduleDeletion: ok,
  };
}
