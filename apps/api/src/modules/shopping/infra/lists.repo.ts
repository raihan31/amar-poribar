import type { ShoppingItem, ShoppingList } from "@amar-poribar/shared";
<<<<<<< ours
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
||||||| base
import { and, asc, eq, isNull, sql } from "drizzle-orm";
=======
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
>>>>>>> theirs
import type { Db } from "../../../platform/db.js";
import type { Tx } from "../../../platform/events/bus.js";
import { items, lists } from "../schema.js";

export type Executor = Db | Tx;

type ListRow = typeof lists.$inferSelect;
type ItemRow = typeof items.$inferSelect;

export const toList = (r: ListRow): ShoppingList => ({
  id: r.id,
  name: r.name,
  archivedAt: r.archivedAt?.toISOString() ?? null,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
});

export const toItem = (r: ItemRow): ShoppingItem => ({
  id: r.id,
  name: r.name,
  qtyText: r.qtyText,
  estPricePaisa: r.estPricePaisa,
  addedBy: r.addedBy,
  checkedBy: r.checkedBy,
  checkedAt: r.checkedAt?.toISOString() ?? null,
  position: r.position,
  updatedAt: r.updatedAt.toISOString(),
  ...(r.deletedAt ? { deletedAt: r.deletedAt.toISOString() } : {}),
});

export type ItemPatch = Partial<
  Pick<
    ItemRow,
    "name" | "qtyText" | "estPricePaisa" | "position" | "checkedBy" | "checkedAt" | "updatedAt" | "fieldUpdatedAt"
  >
>;

export const listsRepo = {
  /** Serialises list creation per family so the default list and the limit hold under concurrency. */
  async lockFamily(tx: Tx, familyId: string): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`shopping.lists:${familyId}`}))`);
  },
  async countAll(x: Executor, familyId: string): Promise<number> {
    const [row] = await x
      .select({ n: sql<number>`count(*)::int` })
      .from(lists)
      .where(eq(lists.familyId, familyId));
    return row?.n ?? 0;
  },
  async countActive(x: Executor, familyId: string): Promise<number> {
    const [row] = await x
      .select({ n: sql<number>`count(*)::int` })
      .from(lists)
      .where(and(eq(lists.familyId, familyId), isNull(lists.archivedAt)));
    return row?.n ?? 0;
  },
  async insert(x: Executor, v: { familyId: string; name: string; createdBy: string; createdAt: Date }) {
    const [row] = await x.insert(lists).values(v).returning();
    return row!;
  },
  async listActive(x: Executor, familyId: string): Promise<ListRow[]> {
    return x
      .select()
      .from(lists)
      .where(and(eq(lists.familyId, familyId), isNull(lists.archivedAt)))
      .orderBy(asc(lists.createdAt), asc(lists.id));
  },
  /** The list only when it belongs to the family. */
  async find(x: Executor, familyId: string, listId: string): Promise<ListRow | null> {
    const [row] = await x
      .select()
      .from(lists)
      .where(and(eq(lists.id, listId), eq(lists.familyId, familyId)));
    return row ?? null;
  },
  /** Items changed after `since`, deleted ones included as tombstones, oldest change first. */
  async listItemsSince(x: Executor, listId: string, since: Date): Promise<ItemRow[]> {
    return x
      .select()
      .from(items)
      .where(and(eq(items.listId, listId), gt(items.updatedAt, since)))
      .orderBy(asc(items.updatedAt), asc(items.id));
  },
  async listItems(x: Executor, listId: string): Promise<ItemRow[]> {
    return x
      .select()
      .from(items)
      .where(and(eq(items.listId, listId), isNull(items.deletedAt)))
      .orderBy(sql`(${items.checkedAt} is not null)`, asc(items.position), asc(items.id));
  },
  async findItem(x: Executor, listId: string, itemId: string): Promise<ItemRow | null> {
    const [row] = await x
      .select()
      .from(items)
      .where(and(eq(items.id, itemId), eq(items.listId, listId)));
    return row ?? null;
  },
  /** An item id in any list (an offline retry that reuses an id of another list must not leak it). */
  async itemExists(x: Executor, itemId: string): Promise<boolean> {
    const [row] = await x.select({ id: items.id }).from(items).where(eq(items.id, itemId));
    return row !== undefined;
  },
  async nextPosition(x: Executor, listId: string): Promise<number> {
    const [row] = await x
      .select({ max: sql<number | null>`max(${items.position})` })
      .from(items)
      .where(eq(items.listId, listId));
    return (row?.max ?? -1) + 1;
  },
  async insertItem(x: Executor, v: typeof items.$inferInsert): Promise<ItemRow> {
    const [row] = await x.insert(items).values(v).returning();
    return row!;
  },
  async updateItem(x: Executor, itemId: string, patch: ItemPatch): Promise<ItemRow> {
    const [row] = await x.update(items).set(patch).where(eq(items.id, itemId)).returning();
    return row!;
  },
  async softDeleteItem(x: Executor, itemId: string, at: Date): Promise<void> {
    await x.update(items).set({ deletedAt: at, updatedAt: at }).where(eq(items.id, itemId));
  },
  async listArchived(x: Executor, familyId: string): Promise<ListRow[]> {
    return x
      .select()
      .from(lists)
      .where(and(eq(lists.familyId, familyId), isNotNull(lists.archivedAt)))
      .orderBy(desc(lists.archivedAt), desc(lists.id));
  },
  async checkedItems(x: Executor, listId: string): Promise<ItemRow[]> {
    return x
      .select()
      .from(items)
      .where(and(eq(items.listId, listId), isNull(items.deletedAt), isNotNull(items.checkedAt)))
      .orderBy(asc(items.position), asc(items.id));
  },
  async archive(x: Executor, listId: string, at: Date): Promise<ListRow> {
    const [row] = await x.update(lists).set({ archivedAt: at }).where(eq(lists.id, listId)).returning();
    return row!;
  },
  async countActiveNamed(x: Executor, familyId: string, name: string): Promise<number> {
    const [row] = await x
      .select({ n: sql<number>`count(*)::int` })
      .from(lists)
      .where(and(eq(lists.familyId, familyId), eq(lists.name, name), isNull(lists.archivedAt)));
    return row?.n ?? 0;
  },
  /** Families that have more archived lists than `keep`. */
  async familiesOverArchiveLimit(x: Executor, keep: number): Promise<string[]> {
    const rows = await x
      .select({ familyId: lists.familyId })
      .from(lists)
      .where(isNotNull(lists.archivedAt))
      .groupBy(lists.familyId)
      .having(sql`count(*) > ${keep}`);
    return rows.map((r) => r.familyId);
  },
  /** Deletes archived lists beyond the newest `keep`, with their items. Returns the number of lists deleted. */
  async pruneArchived(tx: Tx, familyId: string, keep: number): Promise<number> {
    const old = await tx
      .select({ id: lists.id })
      .from(lists)
      .where(and(eq(lists.familyId, familyId), isNotNull(lists.archivedAt)))
      .orderBy(desc(lists.archivedAt), desc(lists.id))
      .offset(keep);
    if (old.length === 0) return 0;
    const ids = old.map((r) => r.id);
    await tx.delete(items).where(inArray(items.listId, ids));
    await tx.delete(lists).where(inArray(lists.id, ids));
    return ids.length;
  },
};
