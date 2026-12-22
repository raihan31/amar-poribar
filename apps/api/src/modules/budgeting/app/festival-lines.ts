import type { FestivalLineInput } from "@amar-poribar/shared";
import { HttpError } from "../../../platform/errors.js";
import { budgetLevel, type BudgetLevel } from "../domain/level.js";
import { statusWords, type StatusWords } from "../domain/words.js";
import { budgetsRepo } from "../infra/budgets.repo.js";
import type { BudgetingDeps } from "./deps.js";

export interface FestivalLineView {
  categoryId: string;
  nameBn: string;
  nameEn: string;
  limitPaisa: number;
  spentPaisa: number;
  level: BudgetLevel;
  status: StatusWords;
}

/** Rejects lines that point at foreign categories or add up to more than the festival limit. */
export async function validateLines(
  deps: BudgetingDeps,
  familyId: string,
  limitPaisa: number,
  lines: readonly FestivalLineInput[],
): Promise<void> {
  const sum = lines.reduce((a, l) => a + l.limitPaisa, 0);
  if (sum > limitPaisa) {
    throw new HttpError(400, "lines_exceed_limit", "Category lines add up to more than the festival limit");
  }
  for (const l of lines) await deps.ledger.assertRefs(familyId, { categoryId: l.categoryId });
}

/** Stored lines of the given festivals with spending (from `byCategory`) and status words. */
export async function loadFestivalLines(
  deps: BudgetingDeps,
  familyId: string,
  festivalIds: string[],
  spentFor: (festivalId: string) => Promise<ReadonlyMap<string, number>>,
): Promise<Map<string, FestivalLineView[]>> {
  const rows = await budgetsRepo.listFestivalLines(deps.db, festivalIds);
  const cats = new Map((await deps.ledger.listCategories(familyId, { includeHidden: true })).map((c) => [c.id, c]));
  const out = new Map<string, FestivalLineView[]>(festivalIds.map((id) => [id, []]));
  for (const id of festivalIds) {
    const mine = rows.filter((r) => r.festivalId === id);
    if (mine.length === 0) continue;
    const spent = await spentFor(id);
    out.set(
      id,
      mine.map((r) => {
        const c = cats.get(r.categoryId);
        const spentPaisa = spent.get(r.categoryId) ?? 0;
        const level = budgetLevel(spentPaisa, r.limitPaisa);
        const nameBn = c?.nameBn ?? "";
        return {
          categoryId: r.categoryId,
          nameBn,
          nameEn: c?.nameEn ?? "",
          limitPaisa: r.limitPaisa,
          spentPaisa,
          level,
          status: statusWords(level, { categoryNameBn: nameBn, overPaisa: Math.max(0, spentPaisa - r.limitPaisa) }),
        };
      }),
    );
  }
  return out;
}
