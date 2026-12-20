import type { FestivalSuggestQuery } from "@amar-poribar/shared";
import { PRESET_WEIGHTS, splitByLargestRemainder, type FestivalPreset } from "../domain/festival-presets.js";
import type { BudgetingDeps } from "./deps.js";

export interface SuggestedLine {
  categoryId: string;
  nameBn: string;
  nameEn: string;
  weightPercent: number;
  suggestedPaisa: number;
}

export interface SuggestedSplit {
  preset: FestivalPreset;
  lines: SuggestedLine[];
}

/**
 * Proposes how to split a festival limit across categories (E4). Categories the family lacks or has
 * hidden are skipped; their weight is shared among the rest so the lines still add up to the limit.
 */
export async function suggestSplit(
  deps: Pick<BudgetingDeps, "ledger">,
  familyId: string,
  query: FestivalSuggestQuery,
): Promise<SuggestedSplit> {
  const weights = PRESET_WEIGHTS[query.preset];
  const cats = await deps.ledger.getCategoriesByKeys(
    familyId,
    weights.map((w) => w.key),
  );
  const byKey = new Map(cats.filter((c) => !c.isHidden).map((c) => [c.key, c]));
  const present = weights.flatMap((w) => {
    const c = byKey.get(w.key);
    return c ? [{ c, w: w.weightPercent }] : [];
  });
  const total = present.reduce((a, p) => a + p.w, 0);
  const amounts = splitByLargestRemainder(
    query.limitPaisa,
    present.map((p) => p.w),
  );
  return {
    preset: query.preset,
    lines: present.map((p, i) => ({
      categoryId: p.c.id,
      nameBn: p.c.nameBn,
      nameEn: p.c.nameEn,
      // Shown weight is the redistributed share, rounded for display.
      weightPercent: total === 100 ? p.w : Math.round((p.w * 100) / total),
      suggestedPaisa: amounts[i]!,
    })),
  };
}
