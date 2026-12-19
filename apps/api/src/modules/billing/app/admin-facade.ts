import { HttpError } from "../../../platform/errors.js";
import type { Db } from "../../../platform/db.js";
import type { EventBus } from "../../../platform/events/bus.js";
import { getOverride } from "../infra/overrides-repo.js";
import { getPlanCatalogue } from "./catalogue.js";
import type { Entitlements } from "./entitlements.js";

/** Billing as staff see it (FR-ADM-04): plan, state, limits and the override reason. No payment references. */
export interface FamilyBillingSummary {
  familyId: string;
  planId: string;
  state: Entitlements["state"];
  periodEnd: string | null;
  membersMax: number;
  aiEntriesMonth: number;
  override: { aiEntriesMonth: number | null; membersMax: number | null; reason: string; setAt: Date } | null;
}

export interface PlanStats {
  plans: { planId: string; nameEn: string; priceMonthPaisa: number }[];
}

export interface AdminOk {
  ok: true;
}

export interface AdminBillingDeps {
  db: Db;
  bus: EventBus;
  entitlements(familyId: string): Promise<Entitlements>;
  invalidate(familyId: string): void;
  setOverride(
    familyId: string,
    input: { aiEntriesMonth?: number | null; membersMax?: number | null; reason: string; setBy: string },
  ): Promise<void>;
}

export function createBillingAdmin(deps: AdminBillingDeps) {
  return {
    async getFamilyBilling(familyId: string): Promise<FamilyBillingSummary> {
      const [e, o] = await Promise.all([deps.entitlements(familyId), getOverride(deps.db, familyId)]);
      return {
        familyId,
        planId: e.planId,
        state: e.state,
        periodEnd: e.periodEnd,
        membersMax: e.membersMax,
        aiEntriesMonth: e.aiEntriesMonth,
        override: o
          ? { aiEntriesMonth: o.aiEntriesMonth, membersMax: o.membersMax, reason: o.reason, setAt: o.setAt }
          : null,
      };
    },
    /** `interval` is accepted for the subscription table of T-BILL-05; staff plan changes are not billed. */
    async adminChangePlan(familyId: string, planId: string, interval?: "month" | "year"): Promise<AdminOk> {
      void interval;
      const plan = (await getPlanCatalogue(deps.db)).find((p) => p.id === planId);
      if (!plan) throw new HttpError(400, "unknown_plan", "Unknown plan");
      await deps.db.transaction(async (tx) => {
        await deps.bus.publish(
          tx,
          "billing.SubscriptionChanged.v1",
          {
            familyId,
            planKey: plan.id,
            memberLimit: plan.limits.membersMax ?? Number.MAX_SAFE_INTEGER,
            aiQuotaMonth: plan.limits.aiEntriesMonth ?? Number.MAX_SAFE_INTEGER,
            historyMonths: plan.limits.historyMonths ?? 0,
          },
          { familyId },
        );
      });
      deps.invalidate(familyId);
      return { ok: true };
    },
    async adminSetQuotaOverride(
      familyId: string,
      extraEntries: number,
      reason: string,
      staffId = "staff",
    ): Promise<AdminOk> {
      const base = (await deps.entitlements(familyId)).aiEntriesMonth;
      await deps.setOverride(familyId, { aiEntriesMonth: base + extraEntries, reason, setBy: staffId });
      return { ok: true };
    },
    /** Catalogue view; per-plan family counts arrive with the subscription table (T-BILL-05). */
    async getPlanStats(): Promise<PlanStats> {
      const plans = await getPlanCatalogue(deps.db);
      return { plans: plans.map((p) => ({ planId: p.id, nameEn: p.nameEn, priceMonthPaisa: p.priceMonthPaisa })) };
    },
  };
}
