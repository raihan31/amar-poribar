import { publishSystemMessage, type CardDeps } from "./cards.js";

/** A threshold from budgeting becomes one group card. It uses the same no-push path as other system cards. */
export function registerBudgetCardHandler(deps: Pick<CardDeps, "db" | "bus" | "clock">): void {
  deps.bus.on("budgeting.BudgetThresholdCrossed.v1", "comms.budget-card", async ({ payload: p, occurredAt }) => {
    const budgetKey = p.budgetId ?? p.budgetKey;
    const percent = new Intl.NumberFormat("bn-BD").format(p.threshold);
    const title = p.categoryNameBn ? p.categoryNameBn + " বাজেট" : "বাজেট";
    await publishSystemMessage(
      deps,
      p.familyId,
      "group",
      {
        card: "budget",
        dedupeKey: `budget:${budgetKey}:${p.month}:${p.threshold}`,
        text: `${title} ${percent}% শেষ`,
        meta: {
          categoryName: p.categoryNameBn,
          categoryNameEn: p.categoryNameEn,
          threshold: p.threshold,
          month: p.month,
          ...(p.budgetId ? { budgetId: p.budgetId } : {}),
        },
      },
      occurredAt,
    );
  });
}
