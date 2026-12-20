import type { CreateDharRepayment, Dhar, DharRepayment, DharRepaymentResult } from "@amar-poribar/shared";
import { conflict, HttpError, notFound } from "../../../platform/errors.js";
import { dharRepo, type Executor, type RepaymentRow } from "../infra/dhar.repo.js";
import { dhakaToday, editable, present, type DharDeps } from "./dhar.js";

const toRepayment = (r: RepaymentRow): DharRepayment => ({
  id: r.id,
  dharId: r.dharId,
  amountPaisa: r.amountPaisa,
  paidOn: r.paidOn,
  note: r.note,
  linkedTransactionId: r.linkedTransactionId,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
});

/** Adds a repayment inside the caller's transaction; the entry row is already locked. */
async function addRepayment(
  tx: Executor,
  d: DharDeps,
  dharId: string,
  userId: string,
  input: CreateDharRepayment,
  remaining: number,
): Promise<RepaymentRow> {
  if (input.amountPaisa > remaining) throw conflict("over_repayment", "Repayment is more than the remaining amount");
  return dharRepo.insertRepayment(
    tx,
    {
      ...(input.id ? { id: input.id } : {}),
      dharId,
      amountPaisa: input.amountPaisa,
      paidOn: input.paidOn,
      note: input.note ?? null,
      linkedTransactionId: input.linkedTransactionId ?? null,
      createdBy: userId,
    },
    d.clock(),
  );
}

/**
 * Records a repayment (FR-LEND-02). More than the remaining amount is 409 `over_repayment`;
 * reaching zero settles the entry. A retry with the same `id` returns the stored repayment and `created: false`.
 */
export async function createRepayment(
  deps: DharDeps,
  familyId: string,
  userId: string,
  dharId: string,
  input: CreateDharRepayment,
): Promise<{ result: DharRepaymentResult; created: boolean }> {
  await editable(deps, familyId, userId, dharId);
  if (input.linkedTransactionId && !(await deps.ledger.transactionExists(familyId, input.linkedTransactionId))) {
    throw new HttpError(400, "invalid_transaction", "Linked transaction not found");
  }
  return deps.db.transaction(async (tx) => {
    const entry = await dharRepo.lock(tx, dharId);
    if (entry.deletedAt) throw notFound("Dhar entry not found");
    if (input.id) {
      const prior = await dharRepo.findRepayment(tx, input.id);
      if (prior) {
        if (prior.dharId !== dharId || prior.createdBy !== userId) throw conflict("id_in_use", "Repayment id in use");
        const [dhar] = await presentIn(deps, tx, entry);
        return { result: { repayment: toRepayment(prior), dhar: dhar! }, created: false };
      }
    }
    const paid = (await dharRepo.paidTotals(tx, [dharId])).get(dharId) ?? 0;
    const remaining = entry.settledAt ? 0 : entry.amountPaisa - paid;
    const row = await addRepayment(tx, deps, dharId, userId, input, remaining);
    const current = input.amountPaisa === remaining ? await dharRepo.setSettled(tx, dharId, deps.clock()) : entry;
    const [dhar] = await presentIn(deps, tx, current);
    return { result: { repayment: toRepayment(row), dhar: dhar! }, created: true };
  });
}

/** "ফেরত পেয়েছি": closes the entry with a repayment for whatever remains. Settling a settled entry changes nothing. */
export async function settleDhar(deps: DharDeps, familyId: string, userId: string, dharId: string): Promise<Dhar> {
  await editable(deps, familyId, userId, dharId);
  return deps.db.transaction(async (tx) => {
    const entry = await dharRepo.lock(tx, dharId);
    const paid = (await dharRepo.paidTotals(tx, [dharId])).get(dharId) ?? 0;
    const remaining = entry.settledAt ? 0 : entry.amountPaisa - paid;
    if (remaining === 0) {
      const settled = entry.settledAt ? entry : await dharRepo.setSettled(tx, dharId, deps.clock());
      const [dhar] = await presentIn(deps, tx, settled);
      return dhar!;
    }
    await addRepayment(
      tx,
      deps,
      dharId,
      userId,
      { amountPaisa: remaining, paidOn: dhakaToday(deps.clock()), note: null },
      remaining,
    );
    const settled = await dharRepo.setSettled(tx, dharId, deps.clock());
    const [dhar] = await presentIn(deps, tx, settled);
    return dhar!;
  });
}

function presentIn(deps: DharDeps, tx: Executor, row: Parameters<typeof present>[1][number]) {
  return present({ ...deps, db: tx as DharDeps["db"] }, [row]);
}
