import type { Db } from "../../../platform/db.js";
import { appendAudit } from "../infra/audit-writer.js";
import type { AdminPlanView, PlanUpdateInput, UsageSummary } from "./facade-contract.js";

/** FR-ADM-07 goal: AI cost per active family, in paisa (৳15). */
export const AI_COST_GOAL_PAISA = 1500;

/** The slices of other modules' staff-safe facades this service reads (wired in `admin/index.ts`). */
export interface PlansPorts {
  billing: {
    adminListPlans(): Promise<AdminPlanView[]>;
    adminUpdatePlan(planId: string, input: PlanUpdateInput): Promise<{ before: AdminPlanView; after: AdminPlanView }>;
  };
  ai: {
    listFamiliesNearQuota(opts: { threshold?: number; limit: number; cursor?: string | null }): Promise<{
      items: { familyId: string; used: number; limit: number }[];
      nextCursor: string | null;
    }>;
    getCostPerActiveFamily(
      month: string,
    ): Promise<{ activeFamilies: number; totalCostBdt: number; perFamilyBdt: number }>;
    getCostSummary(month: string): Promise<UsageSummary>;
  };
  families: {
    getFamilyForAdmin(familyId: string): Promise<{
      familyId: string;
      name: string;
      ownerPhoneMasked: string | null;
      memberCount: number;
      planId: string;
      status: string;
    } | null>;
  };
}

export interface NearQuotaRow {
  familyId: string;
  name: string;
  ownerPhoneMasked: string | null;
  memberCount: number;
  planId: string;
  status: string;
  used: number;
  limit: number;
  pct: number;
}

export interface CostPoint {
  month: string;
  requests: number;
  costPaisa: number;
  activeFamilies: number;
  perActiveFamilyPaisa: number;
}

/** "YYYY-MM" of the Dhaka calendar month (UTC+6, no DST) containing `now`. */
function dhakaMonth(now: Date): string {
  return new Date(now.getTime() + 6 * 3_600_000).toISOString().slice(0, 7);
}

function addMonths(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

export function createPlansAdmin(deps: { db: Db; clock: () => Date; ports: PlansPorts }) {
  const { ports } = deps;

  async function nearRows(
    threshold: number,
    limit: number,
    cursor: string | null,
  ): Promise<{ items: NearQuotaRow[]; nextCursor: string | null }> {
    const page = await ports.ai.listFamiliesNearQuota({ threshold, limit, cursor });
    const items: NearQuotaRow[] = [];
    for (const n of page.items) {
      const f = await ports.families.getFamilyForAdmin(n.familyId);
      if (!f) continue;
      items.push({
        familyId: n.familyId,
        name: f.name,
        ownerPhoneMasked: f.ownerPhoneMasked,
        memberCount: f.memberCount,
        planId: f.planId,
        status: f.status,
        used: n.used,
        limit: n.limit,
        pct: n.limit > 0 ? Math.round((n.used / n.limit) * 100) : 0,
      });
    }
    return { items, nextCursor: page.nextCursor };
  }

  return {
    /** G1 catalogue: plans with `familyCount` and `nearQuotaCount`, plus the cost per family against the goal. */
    async listPlans() {
      const month = dhakaMonth(deps.clock());
      const [plans, cost] = await Promise.all([ports.billing.adminListPlans(), ports.ai.getCostPerActiveFamily(month)]);
      const nearByPlan = new Map<string, number>();
      let nearQuotaCount = 0;
      let cursor: string | null = null;
      do {
        const page = await nearRows(0.9, 200, cursor);
        for (const r of page.items) {
          nearQuotaCount += 1;
          nearByPlan.set(r.planId, (nearByPlan.get(r.planId) ?? 0) + 1);
        }
        cursor = page.nextCursor;
      } while (cursor);
      return {
        plans: plans.map((p) => ({ ...p, nearQuotaCount: nearByPlan.get(p.planId) ?? 0 })),
        aiCostPerFamilyPaisa: Math.round(cost.perFamilyBdt * 100),
        goalPaisa: AI_COST_GOAL_PAISA,
        nearQuotaCount,
        month,
      };
    },

    async updatePlan(staffId: string, planId: string, input: PlanUpdateInput & { reason: string }, requestId?: string) {
      const { reason, ...change } = input;
      const { before, after } = await ports.billing.adminUpdatePlan(planId, change);
      await appendAudit(
        deps.db,
        {
          staffId,
          action: "plans.edit",
          targetType: "plan",
          targetId: planId,
          reason,
          requestId: requestId ?? null,
          details: { before, after },
        },
        deps.clock(),
      );
      return after;
    },

    nearQuota(threshold: number, limit: number, cursor: string | null) {
      return nearRows(threshold / 100, limit, cursor);
    },

    /** Oldest first, ending with the current Dhaka month. */
    async costSeries(months: number) {
      const current = dhakaMonth(deps.clock());
      const series: CostPoint[] = [];
      for (let i = months - 1; i >= 0; i--) {
        const month = addMonths(current, -i);
        const [summary, per] = await Promise.all([
          ports.ai.getCostSummary(month),
          ports.ai.getCostPerActiveFamily(month),
        ]);
        series.push({
          month,
          requests: summary.requests,
          costPaisa: Math.round(per.totalCostBdt * 100),
          activeFamilies: per.activeFamilies,
          perActiveFamilyPaisa: Math.round(per.perFamilyBdt * 100),
        });
      }
      return { goalPaisa: AI_COST_GOAL_PAISA, series };
    },
  };
}

export type PlansAdmin = ReturnType<typeof createPlansAdmin>;
