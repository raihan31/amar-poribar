import type { Dhar, DharDirection } from "@amar-poribar/shared";
import { and, asc, desc, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import type { Tx } from "../../../platform/events/bus.js";
import { dhar } from "../schema.js";

export type Executor = Db | Tx;
export type DharRow = typeof dhar.$inferSelect;

/** Repayments land in T-LEND-02; until then nothing is paid. */
export function toDhar(r: DharRow, today: string): Dhar {
  const settled = r.settledAt !== null;
  const overdue = !settled && r.dueDate !== null && r.dueDate < today;
  return {
    id: r.id,
    direction: r.direction as DharDirection,
    personName: r.personName,
    personPhone: r.personPhone,
    amountPaisa: r.amountPaisa,
    paidPaisa: settled ? r.amountPaisa : 0,
    remainingPaisa: settled ? 0 : r.amountPaisa,
    status: settled ? "settled" : overdue ? "overdue" : "open",
    date: r.date,
    dueDate: r.dueDate,
    note: r.note,
    isPrivate: r.isPrivate,
    createdBy: r.createdBy,
    settledAt: r.settledAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

export type DharInsert = Omit<typeof dhar.$inferInsert, "createdAt" | "settledAt" | "deletedAt">;
export type DharPatch = Partial<
  Pick<DharRow, "direction" | "personName" | "personPhone" | "amountPaisa" | "date" | "dueDate" | "note" | "isPrivate">
>;

/** Rows `userId` may see: non-private ones, plus their own private ones. */
const visibleTo = (userId: string): SQL => or(eq(dhar.isPrivate, false), eq(dhar.createdBy, userId))!;

export const dharRepo = {
  async insert(x: Executor, v: DharInsert, createdAt: Date): Promise<DharRow> {
    const [row] = await x
      .insert(dhar)
      .values({ ...v, createdAt })
      .returning();
    return row!;
  },
  /** Any row with this id, in any family (for id collisions). */
  async idExists(x: Executor, id: string): Promise<boolean> {
    const [row] = await x.select({ id: dhar.id }).from(dhar).where(eq(dhar.id, id));
    return Boolean(row);
  },
  /** A live entry of the family, regardless of privacy. */
  async find(x: Executor, familyId: string, id: string): Promise<DharRow | null> {
    const [row] = await x
      .select()
      .from(dhar)
      .where(and(eq(dhar.id, id), eq(dhar.familyId, familyId), isNull(dhar.deletedAt)));
    return row ?? null;
  },
  async list(
    x: Executor,
    q: {
      familyId: string;
      userId: string;
      direction?: DharDirection;
      status?: "open" | "settled" | "overdue";
      today: string;
    },
  ): Promise<DharRow[]> {
    const where: SQL[] = [eq(dhar.familyId, q.familyId), isNull(dhar.deletedAt), visibleTo(q.userId)];
    if (q.direction) where.push(eq(dhar.direction, q.direction));
    if (q.status === "settled") where.push(sql`${dhar.settledAt} is not null`);
    if (q.status === "open") where.push(isNull(dhar.settledAt));
    if (q.status === "overdue") where.push(isNull(dhar.settledAt), sql`${dhar.dueDate} < ${q.today}::date`);
    return x
      .select()
      .from(dhar)
      .where(and(...where))
      .orderBy(sql`${dhar.dueDate} asc nulls last`, desc(dhar.createdAt), asc(dhar.id));
  },
  async update(x: Executor, id: string, patch: DharPatch): Promise<DharRow> {
    const [row] = await x.update(dhar).set(patch).where(eq(dhar.id, id)).returning();
    return row!;
  },
  async softDelete(x: Executor, id: string, at: Date): Promise<void> {
    await x.update(dhar).set({ deletedAt: at }).where(eq(dhar.id, id));
  },
};
