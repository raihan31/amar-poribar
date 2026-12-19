import { and, desc, eq, gte, lt, lte, sql, type SQL } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { auditLog } from "../schema.js";

export type AuditRow = typeof auditLog.$inferSelect;
export type NewAuditRow = typeof auditLog.$inferInsert;
/** A transaction handle; the advisory-locked append must run inside the transaction of the change it records. */
export type AuditTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface AuditFilter {
  staffId?: string | undefined;
  action?: string | undefined;
  familyId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
}

function whereOf(f: AuditFilter): SQL | undefined {
  return and(
    f.staffId ? eq(auditLog.staffId, f.staffId) : undefined,
    f.action ? eq(auditLog.action, f.action) : undefined,
    f.familyId ? eq(auditLog.familyId, f.familyId) : undefined,
    f.from ? gte(auditLog.at, f.from) : undefined,
    f.to ? lte(auditLog.at, f.to) : undefined,
  );
}

/** Persistence for the audit log (T-ADM-04). */
export const auditRepo = {
  /** Takes the chain lock, so concurrent appends queue behind each other until their transaction ends. */
  async lockAndReadLastHash(tx: AuditTx): Promise<string | null> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('admin.audit'))`);
    const [last] = await tx.select({ hash: auditLog.hash }).from(auditLog).orderBy(desc(auditLog.id)).limit(1);
    return last?.hash ?? null;
  },
  async insert(tx: AuditTx, v: NewAuditRow): Promise<AuditRow> {
    const [row] = await tx.insert(auditLog).values(v).returning();
    return row!;
  },
  async hashBefore(db: Db, id: number): Promise<string | null> {
    const [r] = await db
      .select({ hash: auditLog.hash })
      .from(auditLog)
      .where(lt(auditLog.id, id))
      .orderBy(desc(auditLog.id))
      .limit(1);
    return r?.hash ?? null;
  },
  rowsAfter(db: Db, after: number, to: number | undefined, limit: number): Promise<AuditRow[]> {
    return db
      .select()
      .from(auditLog)
      .where(and(sql`${auditLog.id} > ${after}`, to === undefined ? undefined : lte(auditLog.id, to)))
      .orderBy(auditLog.id)
      .limit(limit);
  },
  list(db: Db, f: AuditFilter, cursor: number | undefined, limit: number): Promise<AuditRow[]> {
    return db
      .select()
      .from(auditLog)
      .where(and(whereOf(f), cursor === undefined ? undefined : lt(auditLog.id, cursor)))
      .orderBy(desc(auditLog.id))
      .limit(limit);
  },
};
