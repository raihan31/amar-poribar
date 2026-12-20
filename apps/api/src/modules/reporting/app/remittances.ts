import type { RemittanceReport } from "@amar-poribar/shared";
import { HttpError } from "../../../platform/errors.js";
import { currentDhakaMonth, monthsBetween, previousMonth } from "../../../platform/time/month.js";
import type { ReportingDeps } from "./deps.js";

/**
 * FR-REP-05 / BR-13: remittance received vs. spending by month, with running balance. Built only from aggregates, so no
 * entry-level field can leak to a viewer. The default window is the six months ending at `to`.
 */
export async function remittances(
  deps: Pick<ReportingDeps, "ledger">,
  familyId: string,
  userId: string,
  query: { from?: string | undefined; to?: string | undefined },
): Promise<RemittanceReport> {
  const to = query.to ?? currentDhakaMonth();
  let defaultFrom = to;
  for (let i = 0; i < 5; i++) defaultFrom = previousMonth(defaultFrom);
  const from = query.from ?? defaultFrom;
  if (to < from) throw new HttpError(400, "invalid_request", "`to` must not be before `from`");
  if (monthsBetween(from, to).length > 24) throw new HttpError(400, "invalid_request", "Range is limited to 24 months");

  const [series, categories] = await Promise.all([
    deps.ledger.getMonthlySeries(familyId, { userId }, from, to),
    deps.ledger.listCategories(familyId, { includeHidden: true }),
  ]);
  let running = 0;
  const months = series.map((m) => {
    const remittancePaisa = m.byCategoryKey["remittance"]?.incomePaisa ?? 0;
    const netPaisa = remittancePaisa - m.expensePaisa;
    running += netPaisa;
    return { month: m.month, remittancePaisa, expensePaisa: m.expensePaisa, netPaisa, runningBalancePaisa: running };
  });
  const latest = series.find((m) => m.month === to);
  const latestMonthByCategory = categories
    .filter((c) => c.kind === "expense")
    .map((c) => ({
      categoryId: c.id,
      nameBn: c.nameBn,
      nameEn: c.nameEn,
      totalPaisa: latest?.byCategoryKey[c.key]?.expensePaisa ?? 0,
    }))
    .filter((c) => c.totalPaisa > 0)
    .sort((a, b) => b.totalPaisa - a.totalPaisa || a.categoryId.localeCompare(b.categoryId));
  return { from, to, months, latestMonthByCategory };
}
