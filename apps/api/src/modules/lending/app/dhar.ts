import type { CreateDhar, Dhar, DharListQuery, UpdateDhar } from "@amar-poribar/shared";
import type { Db } from "../../../platform/db.js";
import { conflict, forbidden, notFound } from "../../../platform/errors.js";
import type { FamiliesFacade } from "../../families/index.js";
import type { LedgerFacade } from "../../ledger/index.js";
import { dharRepo, toDhar, type DharPatch, type DharRow } from "../infra/dhar.repo.js";

export interface DharDeps {
  db: Db;
  families: Pick<FamiliesFacade, "requireRole">;
  ledger: Pick<LedgerFacade, "transactionExists">;
  clock: () => Date;
}

const DHAKA_OFFSET_MS = 6 * 3600 * 1000;
/** Today's date in Dhaka (UTC+6, no DST) as YYYY-MM-DD. */
export const dhakaToday = (now: Date): string => new Date(now.getTime() + DHAKA_OFFSET_MS).toISOString().slice(0, 10);

/**
 * Dhar has no ledger detail for viewers, so every route needs member (403 for viewers).
 * A suspended family answers 423 on writes (FR-FAM-09).
 */
const access = (d: DharDeps, familyId: string, userId: string, write: boolean) =>
  d.families.requireRole(familyId, userId, "member", write ? { write: true } : undefined);

/** Entries with their repayment totals and derived status. */
export async function present(d: DharDeps, rows: DharRow[]): Promise<Dhar[]> {
  const today = dhakaToday(d.clock());
  const paid = await dharRepo.paidTotals(
    d.db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toDhar(r, today, paid.get(r.id) ?? 0));
}

/** Private entries exist only for their creator; to everyone else they are 404. */
async function visible(d: DharDeps, familyId: string, userId: string, id: string): Promise<DharRow> {
  const row = await dharRepo.find(d.db, familyId, id);
  if (!row || (row.isPrivate && row.createdBy !== userId)) throw notFound("Dhar entry not found");
  return row;
}

export async function listDhar(
  deps: DharDeps,
  familyId: string,
  userId: string,
  query: DharListQuery,
): Promise<Dhar[]> {
  await access(deps, familyId, userId, false);
  const today = dhakaToday(deps.clock());
  const rows = await dharRepo.list(deps.db, {
    familyId,
    userId,
    today,
    ...(query.direction ? { direction: query.direction } : {}),
    ...(query.status ? { status: query.status } : {}),
  });
  return present(deps, rows);
}

export async function getDhar(deps: DharDeps, familyId: string, userId: string, id: string): Promise<Dhar> {
  await access(deps, familyId, userId, false);
  return (await present(deps, [await visible(deps, familyId, userId, id)]))[0]!;
}

/** Idempotent by `id`: a retry by the same user with the same id returns the stored entry and `created: false`. */
export async function createDhar(
  deps: DharDeps,
  familyId: string,
  userId: string,
  input: CreateDhar,
): Promise<{ dhar: Dhar; created: boolean }> {
  await access(deps, familyId, userId, true);
  const today = dhakaToday(deps.clock());
  return deps.db.transaction(async (tx) => {
    if (input.id) {
      const existing = await dharRepo.find(tx, familyId, input.id);
      if (existing && existing.createdBy === userId) {
        const paid = (await dharRepo.paidTotals(tx, [existing.id])).get(existing.id) ?? 0;
        return { dhar: toDhar(existing, today, paid), created: false };
      }
      if (existing || (await dharRepo.idExists(tx, input.id))) throw conflict("id_in_use", "Dhar id already used");
    }
    const row = await dharRepo.insert(
      tx,
      {
        ...(input.id ? { id: input.id } : {}),
        familyId,
        direction: input.direction,
        personName: input.personName,
        personPhone: input.personPhone ?? null,
        amountPaisa: input.amountPaisa,
        date: input.date,
        dueDate: input.dueDate ?? null,
        note: input.note ?? null,
        isPrivate: input.isPrivate ?? false,
        createdBy: userId,
      },
      deps.clock(),
    );
    return { dhar: toDhar(row, today), created: true };
  });
}

/** Members change their own entries; Admin+ change any non-private one (never someone's private entry). */
export async function editable(deps: DharDeps, familyId: string, userId: string, id: string): Promise<DharRow> {
  const { role } = await access(deps, familyId, userId, true);
  const row = await visible(deps, familyId, userId, id);
  const isAdmin = role === "admin" || role === "owner";
  if (row.createdBy !== userId && !(isAdmin && !row.isPrivate))
    throw forbidden("Only the creator can change this entry");
  return row;
}

export async function updateDhar(
  deps: DharDeps,
  familyId: string,
  userId: string,
  id: string,
  input: UpdateDhar,
): Promise<Dhar> {
  const current = await editable(deps, familyId, userId, id);
  const patch: DharPatch = {};
  if (input.amountPaisa !== undefined) {
    const paid = (await dharRepo.paidTotals(deps.db, [id])).get(id) ?? 0;
    if (input.amountPaisa < paid) throw conflict("amount_below_paid", "Amount is less than what is already repaid");
  }
  if (input.direction !== undefined) patch.direction = input.direction;
  if (input.personName !== undefined) patch.personName = input.personName;
  if (input.personPhone !== undefined) patch.personPhone = input.personPhone;
  if (input.amountPaisa !== undefined) patch.amountPaisa = input.amountPaisa;
  if (input.date !== undefined) patch.date = input.date;
  if (input.dueDate !== undefined) patch.dueDate = input.dueDate;
  if (input.note !== undefined) patch.note = input.note;
  // Only the creator can change privacy; an admin cannot flip someone else's entry.
  if (input.isPrivate !== undefined) {
    if (current.createdBy !== userId) throw forbidden("Only the creator can change privacy");
    patch.isPrivate = input.isPrivate;
  }
  const row = await dharRepo.update(deps.db, id, patch);
  return (await present(deps, [row]))[0]!;
}

/** Soft delete; deleting an already deleted entry is a 404. */
export async function deleteDhar(deps: DharDeps, familyId: string, userId: string, id: string): Promise<void> {
  await editable(deps, familyId, userId, id);
  await dharRepo.softDelete(deps.db, id, deps.clock());
}
