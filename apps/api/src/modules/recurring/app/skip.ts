import { HttpError } from "../../../platform/errors.js";
import { templatesRepo } from "../infra/templates.repo.js";
import type { RecurringDeps } from "./deps.js";

/** Skips a month (idempotent). A month that is already confirmed cannot be skipped. */
export async function skipMonth(
  deps: RecurringDeps,
  input: { familyId: string; templateId: string; userId: string; month: string },
): Promise<{ skipped: true; month: string }> {
  const { familyId, templateId, userId, month } = input;
  await deps.db.transaction(async (tx) => {
    const t = await templatesRepo.getForUpdate(tx, familyId, templateId);
    if (!t) throw new HttpError(404, "not_found", "Recurring entry not found");
    if (t.lastConfirmedMonth === month)
      throw new HttpError(409, "already_confirmed", "This month is already confirmed");
    await templatesRepo.addSkip(tx, t.id, month, userId);
  });
  return { skipped: true, month };
}

/** Undoes a skip (idempotent). */
export async function unskipMonth(
  deps: RecurringDeps,
  input: { familyId: string; templateId: string; month: string },
): Promise<{ skipped: false; month: string }> {
  const { familyId, templateId, month } = input;
  await deps.db.transaction(async (tx) => {
    const t = await templatesRepo.getForUpdate(tx, familyId, templateId);
    if (!t) throw new HttpError(404, "not_found", "Recurring entry not found");
    await templatesRepo.removeSkip(tx, t.id, month);
  });
  return { skipped: false, month };
}
