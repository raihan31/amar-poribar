import type { CreateFestivalBudgetInput, UpdateFestivalBudgetInput } from "@amar-poribar/shared";
import { HttpError } from "../../../platform/errors.js";
import { dayRange } from "../../../platform/time/month.js";
import { budgetLevel, type BudgetLevel } from "../domain/level.js";
import { budgetsRepo, type FestivalBudget } from "../infra/budgets.repo.js";
import type { BudgetingDeps } from "./deps.js";
import { loadFestivalLines, validateLines, type FestivalLineView } from "./festival-lines.js";

export type FestivalBudgetWithSpend = FestivalBudget & {
  spentPaisa: number;
  level: BudgetLevel;
  lines: FestivalLineView[];
};

/** Adds spending over the date range, the level and per-category lines to festival rows (FR-BUD-04). */
async function withSpend(
  deps: BudgetingDeps,
  familyId: string,
  userId: string,
  rows: FestivalBudget[],
): Promise<FestivalBudgetWithSpend[]> {
  const totals = new Map(
    await Promise.all(
      rows.map(async (f) => {
        const { start, end } = dayRange(f.startsOn, f.endsOn);
        return [f.id, await deps.ledger.getRangeTotals(familyId, { userId }, start, end)] as const;
      }),
    ),
  );
  const lines = await loadFestivalLines(
    deps,
    familyId,
    rows.map((r) => r.id),
    async (id) =>
      new Map(
        (totals.get(id)?.byCategory ?? []).flatMap((c) =>
          c.categoryId ? [[c.categoryId, c.totalPaisa] as const] : [],
        ),
      ),
  );
  return rows.map((f) => {
    const spentPaisa = totals.get(f.id)?.expensePaisa ?? 0;
    return { ...f, spentPaisa, level: budgetLevel(spentPaisa, f.limitPaisa), lines: lines.get(f.id) ?? [] };
  });
}

export async function listFestivalBudgets(
  deps: BudgetingDeps,
  familyId: string,
  userId: string,
): Promise<FestivalBudgetWithSpend[]> {
  const rows = await budgetsRepo.listFestivals(deps.db, familyId);
  return withSpend(
    deps,
    familyId,
    userId,
    rows.sort((a, b) => a.startsOn.localeCompare(b.startsOn)),
  );
}

export async function createFestivalBudget(
  deps: BudgetingDeps,
  familyId: string,
  userId: string,
  body: CreateFestivalBudgetInput,
): Promise<FestivalBudgetWithSpend> {
  const { lines = [], ...values } = body;
  await validateLines(deps, familyId, values.limitPaisa, lines);
  const row = await deps.db.transaction(async (tx) => {
    const created = await budgetsRepo.insertFestival(tx, { ...values, familyId });
    await budgetsRepo.replaceFestivalLines(tx, created.id, lines);
    return created;
  });
  return (await withSpend(deps, familyId, userId, [row]))[0]!;
}

export async function updateFestivalBudget(
  deps: BudgetingDeps,
  familyId: string,
  userId: string,
  festivalId: string,
  body: UpdateFestivalBudgetInput,
): Promise<FestivalBudgetWithSpend> {
  const current = await budgetsRepo.getFestival(deps.db, familyId, festivalId);
  if (!current) throw new HttpError(404, "not_found", "Festival budget not found");
  // The range must still be valid after a partial update.
  const startsOn = body.startsOn ?? current.startsOn;
  const endsOn = body.endsOn ?? current.endsOn;
  if (endsOn < startsOn) throw new HttpError(400, "invalid_request", "endsOn must not be before startsOn");
  const { lines, ...values } = body;
  const limitPaisa = values.limitPaisa ?? current.limitPaisa;
  // Lines sent now are checked; otherwise the stored ones must still fit a lowered limit.
  const checked = lines ?? (await budgetsRepo.listFestivalLines(deps.db, [festivalId])).map((l) => ({ ...l }));
  await validateLines(deps, familyId, limitPaisa, checked);
  const row = await deps.db.transaction(async (tx) => {
    const updated =
      Object.keys(values).length > 0 ? await budgetsRepo.updateFestival(tx, familyId, festivalId, values) : current;
    if (!updated) throw new HttpError(404, "not_found", "Festival budget not found");
    if (lines) await budgetsRepo.replaceFestivalLines(tx, festivalId, lines);
    return updated;
  });
  return (await withSpend(deps, familyId, userId, [row]))[0]!;
}

export async function deleteFestivalBudget(deps: BudgetingDeps, familyId: string, festivalId: string): Promise<void> {
  if (!(await budgetsRepo.deleteFestival(deps.db, familyId, festivalId))) {
    throw new HttpError(404, "not_found", "Festival budget not found");
  }
}
