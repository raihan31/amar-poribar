import { and, desc, eq, gt, ne, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { auditLog, staffUsers } from "../schema.js";

type Executor = Pick<Db, "select" | "execute">;

export const familyAuditRepo = {
  /** Last `n` staff actions on a family, newest first; `family.viewed` is left out (it would drown real actions). */
  recentActions(x: Executor, familyId: string, n: number) {
    return x
      .select({ at: auditLog.at, action: auditLog.action, reason: auditLog.reason, staffName: staffUsers.name })
      .from(auditLog)
      .leftJoin(staffUsers, eq(staffUsers.id, auditLog.staffId))
      .where(and(eq(auditLog.familyId, familyId), ne(auditLog.action, "family.viewed")))
      .orderBy(desc(auditLog.id))
      .limit(n);
  },

  /** Serialises view audits of one staff member and family (the throttle check and the insert). */
  async lockView(x: Executor, staffId: string, familyId: string): Promise<void> {
    await x.execute(sql`select pg_advisory_xact_lock(hashtext(${`admin.view:${staffId}:${familyId}`}))`);
  },

  async viewedSince(x: Executor, staffId: string, familyId: string, since: Date): Promise<boolean> {
    const [row] = await x
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.staffId, staffId),
          eq(auditLog.familyId, familyId),
          eq(auditLog.action, "family.viewed"),
          gt(auditLog.at, since),
        ),
      )
      .limit(1);
    return row !== undefined;
  },
};
