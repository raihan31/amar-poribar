import { HttpError } from "../../../platform/errors.js";
import { currentDhakaMonth, monthsBetween, previousMonth } from "../../../platform/time/month.js";
import type { TrendResponse } from "@amar-poribar/shared";
import type { ReportingDeps } from "./deps.js";

const TOP_CATEGORIES = 5;

/** FR-REP-03: income/expense per month plus per-category expense series, from one `getMonthlySeries` call. */
export async function trend(
  deps: Pick<ReportingDeps, "ledger">,
  familyId: string,
  userId: string,
  query: { months: number; categoryId?: string | undefined; to?: string | undefined },
): Promise<TrendResponse> {
  const to = query.to ?? currentDhakaMonth();
  let from = to;
  for (let i = 1; i < query.months; i++) from = previousMonth(from);

  const [series, categories] = await Promise.all([
    deps.ledger.getMonthlySeries(familyId, { userId }, from, to),
    deps.ledger.listCategories(familyId, { includeHidden: true }),
  ]);
  const monthList = monthsBetween(from, to);
  const expenseOf = (key: string, month: string) =>
    series.find((p) => p.month === month)?.byCategoryKey[key]?.expensePaisa ?? 0;

  let chosen = categories.filter((c) => c.kind === "expense");
  if (query.categoryId) {
    const one = categories.find((c) => c.id === query.categoryId);
    if (!one) throw new HttpError(400, "invalid_category", "Unknown category");
    chosen = [one];
  } else {
    const totals = new Map(chosen.map((c) => [c.id, monthList.reduce((a, m) => a + expenseOf(c.key, m), 0)]));
    chosen = chosen
      .filter((c) => (totals.get(c.id) ?? 0) > 0)
      .sort((a, b) => (totals.get(b.id) ?? 0) - (totals.get(a.id) ?? 0) || a.key.localeCompare(b.key))
      .slice(0, TOP_CATEGORIES);
  }

  return {
    from,
    to,
    months: monthList.map((month) => {
      const p = series.find((s) => s.month === month);
      return { month, incomePaisa: p?.incomePaisa ?? 0, expensePaisa: p?.expensePaisa ?? 0 };
    }),
    categories: chosen.map((c) => ({
      categoryId: c.id,
      nameBn: c.nameBn,
      nameEn: c.nameEn,
      series: monthList.map((month) => ({ month, expensePaisa: expenseOf(c.key, month) })),
    })),
  };
}
