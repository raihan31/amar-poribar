import { HttpError } from "../../../platform/errors.js";
import type { Db } from "../../../platform/db.js";
import type { EventBus } from "../../../platform/events/bus.js";
import { getOverride } from "../infra/overrides-repo.js";
import { getPlanCatalogue, toLimits, type PlanLimits } from "./catalogue.js";
import { listAllPlans, listPlanLimits, updatePlanRow, upsertPlanLimit } from "../infra/catalogue-repo.js";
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

/** One row of the staff plan catalogue (FR-ADM-07, screen G1). Prices in integer paisa. */
export interface AdminPlanView {
  planId: string;
  nameBn: string;
  nameEn: string;
  priceMonthPaisa: number;
  priceYearPaisa: number | null;
  active: boolean;
  limits: PlanLimits;
  familyCount: number;
}

export type LimitValue = number | boolean | null;

export interface PlanUpdateInput {
  priceMonthPaisa?: number | undefined;
  priceYearPaisa?: number | null | undefined;
  limits?: Record<string, LimitValue> | undefined;
}

/** Numeric limit keys (null = unlimited) and flag keys, as stored in `billing.plan_limits`. */
export const INT_LIMIT_KEYS = ["members_max", "ai_entries_month", "history_months"] as const;
export const BOOL_LIMIT_KEYS = [
  "receipt_vision",
  "ask",
  "export_beyond_csv",
  "multi_currency",
  "remittance_planner",
] as const;

export interface AdminOk {
  ok: true;
}

export interface AdminBillingDeps {
  db: Db;
  bus: EventBus;
  entitlements(familyId: string): Promise<Entitlements>;
  invalidate(familyId: string): void;
  invalidateAll(): void;
  /** Total families, for the Free plan count until subscriptions exist (T-BILL-05). */
  countFamilies(): Promise<number>;
  /** Families per paid plan id; empty until `billing.subscriptions` exists (T-BILL-05). */
  paidFamilyCounts?(): Promise<Record<string, number>>;
  setOverride(
    familyId: string,
    input: { aiEntriesMonth?: number | null; membersMax?: number | null; reason: string; setBy: string },
  ): Promise<void>;
}

export function createBillingAdmin(deps: AdminBillingDeps) {
  const self = {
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
    /** FR-ADM-07: every plan (also inactive) with limits and how many families are on it. */
    async adminListPlans(): Promise<AdminPlanView[]> {
      const [plans, limits, total, paid] = await Promise.all([
        listAllPlans(deps.db),
        listPlanLimits(deps.db),
        deps.countFamilies(),
        deps.paidFamilyCounts ? deps.paidFamilyCounts() : Promise.resolve({} as Record<string, number>),
      ]);
      const paidTotal = Object.values(paid).reduce((a, n) => a + n, 0);
      return plans.map((p) => ({
        planId: p.id,
        nameBn: p.nameBn,
        nameEn: p.nameEn,
        priceMonthPaisa: p.priceMonthPaisa,
        priceYearPaisa: p.priceYearPaisa,
        active: p.active,
        limits: toLimits(limits.filter((l) => l.planId === p.id)),
        familyCount: p.id === "free" ? Math.max(0, total - paidTotal) : (paid[p.id] ?? 0),
      }));
    },
    /**
     * Edits prices and limits. Existing subscriptions keep their period; entitlements read the live limits, so the
     * cache is cleared. Returns the before and after views for the audit entry.
     */
    async adminUpdatePlan(
      planId: string,
      input: PlanUpdateInput,
    ): Promise<{ before: AdminPlanView; after: AdminPlanView }> {
      const find = async () => {
        const v = (await self.adminListPlans()).find((p) => p.planId === planId);
        if (!v) throw new HttpError(404, "not_found", "Unknown plan");
        return v;
      };
      const before = await find();
      const limits = input.limits ?? {};
      const entries = Object.entries(limits);
      for (const [key, value] of entries) {
        if ((INT_LIMIT_KEYS as readonly string[]).includes(key)) {
          if (value !== null && (typeof value !== "number" || !Number.isInteger(value) || value < 0))
            throw new HttpError(400, "invalid_limit", `Limit ${key} must be an integer of 0 or more`, { key });
        } else if ((BOOL_LIMIT_KEYS as readonly string[]).includes(key)) {
          if (typeof value !== "boolean")
            throw new HttpError(400, "invalid_limit", `Limit ${key} must be true or false`, { key });
        } else {
          throw new HttpError(400, "unknown_limit", `Unknown limit key ${key}`, { key });
        }
      }
      for (const [k, v] of [
        ["priceMonthPaisa", input.priceMonthPaisa],
        ["priceYearPaisa", input.priceYearPaisa],
      ] as const) {
        if (v !== undefined && v !== null && (!Number.isInteger(v) || v < 0))
          throw new HttpError(400, "invalid_price", `${k} must be an integer of 0 or more`, { key: k });
      }
      await deps.db.transaction(async (tx) => {
        const prices: { priceMonthPaisa?: number; priceYearPaisa?: number | null } = {};
        if (input.priceMonthPaisa !== undefined) prices.priceMonthPaisa = input.priceMonthPaisa;
        if (input.priceYearPaisa !== undefined) prices.priceYearPaisa = input.priceYearPaisa;
        if (Object.keys(prices).length > 0) await updatePlanRow(tx, planId, prices);
        for (const [key, value] of entries) {
          await upsertPlanLimit(
            tx,
            planId,
            key,
            typeof value === "boolean" ? { intValue: null, boolValue: value } : { intValue: value, boolValue: null },
          );
        }
      });
      deps.invalidateAll();
      return { before, after: await find() };
    },
  };
  return self;
}
