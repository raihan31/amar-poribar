"use client";

import { useFormat } from "@/lib/i18n/format";
import { useT, type TKey } from "@/lib/i18n/useT";
import type { Plan } from "@/lib/api/hooks/useBilling";

export type Tier = "free" | "plus" | "probashi";

export function tierOf(p: Plan): Tier {
  if (p.priceMonthPaisa === 0) return "free";
  return p.limits.remittancePlanner ? "probashi" : "plus";
}

const FEATURES: Record<Tier, TKey[]> = {
  free: ["plans.free.f1", "plans.free.f2", "plans.free.f3"],
  plus: ["plans.plus.f1", "plans.plus.f2", "plans.plus.f3"],
  probashi: ["plans.probashi.f1", "plans.probashi.f2"],
};

/** One plan card; the current plan has a 3 px green border and the word "✓ এখন আছে" (FR-BILL-01). */
export function PlanCard({ plan, current, children }: { plan: Plan; current: boolean; children?: React.ReactNode }) {
  const t = useT();
  const { money, num } = useFormat();
  const tier = tierOf(plan);
  const vars = {
    members: num(plan.limits.membersMax ?? 0),
    ai: num(plan.limits.aiEntriesMonth ?? 0),
    months: num(plan.limits.historyMonths ?? 0),
  };
  return (
    <section
      className={`plan-card${current ? " plan-current" : ""}`}
      data-current={current ? "true" : "false"}
      aria-label={plan.nameBn}
    >
      <div className="plan-head">
        <h2 className="plan-name">{plan.nameBn}</h2>
        {current ? (
          <span className="plan-badge">{t("plans.current")}</span>
        ) : plan.priceMonthPaisa > 0 ? (
          <div className="plan-price">
            {money(plan.priceMonthPaisa)} <span className="plan-per">{t("plans.perMonth")}</span>
          </div>
        ) : null}
      </div>
      <ul className="plan-list">
        {FEATURES[tier].map((k) => (
          <li key={k}>{t(k, vars)}</li>
        ))}
      </ul>
      {children}
    </section>
  );
}
