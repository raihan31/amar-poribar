import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { staffInvites, staffSessions, staffUsers } from "../schema.js";

export type StaffAdminRow = typeof staffUsers.$inferSelect;

/** Persistence for staff management (T-ADM-11). */
export function createStaffAdminRepo(db: Db) {
  return {
    listStaff: () => db.select().from(staffUsers).orderBy(asc(staffUsers.createdAt), asc(staffUsers.email)),
    listOpenInvites: (now: Date) =>
      db
        .select()
        .from(staffInvites)
        .where(and(isNull(staffInvites.acceptedAt), gt(staffInvites.expiresAt, now)))
        .orderBy(asc(staffInvites.expiresAt)),
    async findById(id: string): Promise<StaffAdminRow | null> {
      const [row] = await db.select().from(staffUsers).where(eq(staffUsers.id, id)).limit(1);
      return row ?? null;
    },
    async unlock(id: string): Promise<boolean> {
      const rows = await db
        .update(staffUsers)
        .set({ failedAttempts: 0, lockedUntil: null })
        .where(eq(staffUsers.id, id))
        .returning({ id: staffUsers.id });
      return rows.length > 0;
    },
    /**
     * Changes role and/or disabled state in one transaction. Serialised by an advisory lock so two owners cannot
     * remove each other at the same time; fails with `last_owner` when no other active owner would remain.
     * Disabling revokes the member's sessions.
     */
    async update(
      id: string,
      change: { role?: string; disabled?: boolean },
      now: Date,
    ): Promise<
      { ok: true; before: StaffAdminRow; after: StaffAdminRow } | { ok: false; reason: "not_found" | "last_owner" }
    > {
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('admin.staff-owners'))`);
        const [before] = await tx.select().from(staffUsers).where(eq(staffUsers.id, id)).limit(1);
        if (!before) return { ok: false, reason: "not_found" } as const;
        const loses =
          before.role === "staff_owner" &&
          !before.disabledAt &&
          ((change.role !== undefined && change.role !== "staff_owner") || change.disabled === true);
        if (loses) {
          const [{ n } = { n: 0 }] = await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(staffUsers)
            .where(and(eq(staffUsers.role, "staff_owner"), isNull(staffUsers.disabledAt)));
          if (n <= 1) return { ok: false, reason: "last_owner" } as const;
        }
        const set: Partial<typeof staffUsers.$inferInsert> = {};
        if (change.role !== undefined) set.role = change.role;
        if (change.disabled !== undefined) set.disabledAt = change.disabled ? (before.disabledAt ?? now) : null;
        const [after] = Object.keys(set).length
          ? await tx.update(staffUsers).set(set).where(eq(staffUsers.id, id)).returning()
          : [before];
        if (change.disabled === true)
          await tx
            .update(staffSessions)
            .set({ revokedAt: now })
            .where(and(eq(staffSessions.staffId, id), isNull(staffSessions.revokedAt)));
        return { ok: true, before, after: after! } as const;
      });
    },
  };
}

export type StaffAdminRepo = ReturnType<typeof createStaffAdminRepo>;
