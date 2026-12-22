// Staff view of families (FR-ADM-03, FR-ADM-04 read part). Only aggregates from @staff-safe facades are used (DEC-18).
import { HttpError } from "../../../platform/errors.js";
import type { Db } from "../../../platform/db.js";
import { familyAuditRepo } from "../infra/family-audit-repo.js";
import { appendAuditEntry } from "./audit-append.js";
import type {
  AdminFamilyDetail,
  AdminFamilyRow,
  AdminFamilyStatus,
  CommsCounts,
  FamilyBillingSummary,
  LedgerCounts,
  LendingCounts,
  ShoppingCounts,
  UsageSummary,
} from "./facade-contract.js";

export type FamilySort = "lastActive" | "name" | "members";

export interface FamiliesListQuery {
  q?: string | undefined;
  plan?: string | undefined;
  status?: AdminFamilyStatus | undefined;
  quotaOver?: number | undefined;
  sort?: FamilySort | undefined;
  order?: "asc" | "desc" | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}

/** The facades this service needs, bound by the composition (the admin module sees no other module). */
export interface FamiliesAdminDeps {
  db: Db;
  clock: () => Date;
  families: {
    listFamiliesForAdmin(f: {
      q?: string | undefined;
      ownerUserIds?: string[] | undefined;
      plan?: string | undefined;
      status?: AdminFamilyStatus | undefined;
      cursor?: string | undefined;
      limit: number;
    }): Promise<{ items: AdminFamilyRow[]; nextCursor: string | null }>;
    getFamilyForAdmin(familyId: string): Promise<AdminFamilyDetail | null>;
  };
  identity: { findUserIdsByPhoneSuffix(digits: string): Promise<string[]> };
  ai: { getFamilyAiUsage(familyId: string, month: string): Promise<{ used: number; limit: number }> };
  billing: { getFamilyBilling(familyId: string): Promise<FamilyBillingSummary> };
  ledger: { getLedgerCounts(familyId: string): Promise<LedgerCounts> };
  comms: { getCommsCounts(familyId: string): Promise<CommsCounts> };
  lending: { getLendingCounts(familyId: string): Promise<LendingCounts> };
  shopping: { getShoppingCounts(familyId: string): Promise<ShoppingCounts> };
}

export interface AdminFamilyDetailView extends AdminFamilyRow {
  createdAt: Date;
  members: AdminFamilyDetail["members"];
  pendingInviteCount: number;
  plan: { planId: string; state: string; periodEnd: string | null; membersMax: number };
  quota: { month: string; used: number; limit: number; extraEntries: number | null; overrideReason: string | null };
  counts: { ledger: LedgerCounts; comms: CommsCounts; lending: LendingCounts; shopping: ShoppingCounts };
  recentActions: { at: Date; action: string; staffName: string | null; reason: string | null }[];
}

export type { UsageSummary };

const VIEW_THROTTLE_MS = 10 * 60 * 1_000;
const MAX_LIMIT = 100;

export const dhakaMonth = (d: Date) => new Date(d.getTime() + 6 * 3_600_000).toISOString().slice(0, 7);

function encodeOffset(n: number) {
  return Buffer.from(`o:${n}`).toString("base64url");
}
function decodeOffset(c: string | undefined): number {
  if (!c) return 0;
  const m = /^o:(\d{1,9})$/.exec(Buffer.from(c, "base64url").toString());
  if (!m) throw new HttpError(400, "invalid_cursor", "Invalid cursor");
  return Number(m[1]);
}

/** Splits `q` into a name term and an optional phone-suffix term. A whole number (7+ digits) is rejected. */
function parseQuery(q: string | undefined): { name: string | undefined; digits: string | undefined } {
  const t = q?.trim();
  if (!t) return { name: undefined, digits: undefined };
  const compact = t.replace(/[\s-]/g, "").replace(/^\+/, "");
  if (/^\d+$/.test(compact)) {
    if (compact.length >= 7)
      throw new HttpError(
        400,
        "invalid_query",
        "Search by the last 3 to 6 digits of a phone number, not the whole number",
      );
    if (compact.length >= 3) return { name: t, digits: compact };
  }
  return { name: t, digits: undefined };
}

export function createFamiliesAdmin(deps: FamiliesAdminDeps) {
  const month = () => dhakaMonth(deps.clock());

  async function withUsage(r: AdminFamilyRow): Promise<AdminFamilyRow> {
    const u = await deps.ai.getFamilyAiUsage(r.familyId, month());
    return { ...r, aiUsed: u.used, aiQuota: u.limit };
  }

  /** Every family matching the cheap filters, newest first, with AI usage filled in. */
  async function matching(query: FamiliesListQuery): Promise<AdminFamilyRow[]> {
    const { name, digits } = parseQuery(query.q);
    const ownerUserIds = digits ? await deps.identity.findUserIdsByPhoneSuffix(digits) : undefined;
    const all: AdminFamilyRow[] = [];
    let cursor: string | undefined;
    do {
      const page = await deps.families.listFamiliesForAdmin({
        q: name,
        ownerUserIds,
        plan: query.plan,
        status: query.status,
        cursor,
        limit: MAX_LIMIT,
      });
      all.push(...page.items);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    const withUse = await Promise.all(all.map(withUsage));
    const over = query.quotaOver;
    return over === undefined ? withUse : withUse.filter((r) => r.aiQuota > 0 && (r.aiUsed / r.aiQuota) * 100 >= over);
  }

  function sorted(rows: AdminFamilyRow[], sort: FamilySort | undefined, order: "asc" | "desc" | undefined) {
    if (!sort) return rows;
    const dir = (order ?? (sort === "name" ? "asc" : "desc")) === "asc" ? 1 : -1;
    const key = (r: AdminFamilyRow): number | string =>
      sort === "name" ? r.name.toLowerCase() : sort === "members" ? r.memberCount : (r.lastActiveAt?.getTime() ?? -1);
    return [...rows].sort((a, b) => {
      const x = key(a);
      const y = key(b);
      return (x < y ? -1 : x > y ? 1 : a.familyId < b.familyId ? -1 : 1) * dir;
    });
  }

  return {
    async list(query: FamiliesListQuery): Promise<{ items: AdminFamilyRow[]; nextCursor: string | null }> {
      const limit = Math.min(Math.max(query.limit ?? 25, 1), MAX_LIMIT);
      const rows = sorted(await matching(query), query.sort, query.order);
      const offset = decodeOffset(query.cursor);
      const items = rows.slice(offset, offset + limit);
      return { items, nextCursor: offset + limit < rows.length ? encodeOffset(offset + limit) : null };
    },

    /** Same filters as `list`, no paging; aggregates only (FR-ADM-03). */
    async csv(query: FamiliesListQuery): Promise<string> {
      const rows = sorted(await matching(query), query.sort, query.order);
      const head = "familyId,name,memberCount,planId,aiUsed,aiQuota,status,lastActiveAt";
      const cell = (v: string | number | Date | null) => {
        let s = v === null ? "" : v instanceof Date ? v.toISOString() : String(v);
        if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      return `${[
        head,
        ...rows.map((r) =>
          [r.familyId, r.name, r.memberCount, r.planId, r.aiUsed, r.aiQuota, r.status, r.lastActiveAt]
            .map(cell)
            .join(","),
        ),
      ].join("\n")}\n`;
    },

    async detail(familyId: string): Promise<AdminFamilyDetailView> {
      const base = await deps.families.getFamilyForAdmin(familyId);
      if (!base) throw new HttpError(404, "not_found", "Family not found");
      const m = month();
      const [row, usage, billing, ledger, comms, lending, shopping, recent] = await Promise.all([
        withUsage(base),
        deps.ai.getFamilyAiUsage(familyId, m),
        deps.billing.getFamilyBilling(familyId),
        deps.ledger.getLedgerCounts(familyId),
        deps.comms.getCommsCounts(familyId),
        deps.lending.getLendingCounts(familyId),
        deps.shopping.getShoppingCounts(familyId),
        familyAuditRepo.recentActions(deps.db, familyId, 5),
      ]);
      return {
        ...row,
        createdAt: base.createdAt,
        members: base.members,
        pendingInviteCount: base.pendingInviteCount,
        plan: {
          planId: billing.planId,
          state: billing.state,
          periodEnd: billing.periodEnd,
          membersMax: billing.membersMax,
        },
        quota: {
          month: m,
          used: usage.used,
          limit: usage.limit,
          extraEntries: billing.override?.aiEntriesMonth ?? null,
          overrideReason: billing.override?.reason ?? null,
        },
        counts: { ledger, comms, lending, shopping },
        recentActions: recent,
      };
    },

    /** Appends `family.viewed` unless this staff member viewed this family in the last 10 minutes. */
    async recordView(staffId: string, familyId: string, requestId?: string): Promise<boolean> {
      const now = deps.clock();
      return deps.db.transaction(async (tx) => {
        await familyAuditRepo.lockView(tx, staffId, familyId);
        if (await familyAuditRepo.viewedSince(tx, staffId, familyId, new Date(now.getTime() - VIEW_THROTTLE_MS)))
          return false;
        await appendAuditEntry(
          tx,
          { staffId, action: "family.viewed", targetType: "family", targetId: familyId, familyId, requestId },
          now,
        );
        return true;
      });
    },
  };
}

export type FamiliesAdmin = ReturnType<typeof createFamiliesAdmin>;
