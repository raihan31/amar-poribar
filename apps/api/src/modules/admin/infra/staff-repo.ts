import { and, eq, gt, isNull, lte, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { staffInvites, staffLoginChallenges, staffSessions, staffUsers } from "../schema.js";

export type StaffRow = typeof staffUsers.$inferSelect;
export type InviteRow = typeof staffInvites.$inferSelect;
export type SessionRow = typeof staffSessions.$inferSelect;

/** Persistence for staff authentication (T-ADM-02). Every method is a single statement unless noted. */
export function createStaffRepo(db: Db) {
  return {
    async findByEmail(email: string): Promise<StaffRow | null> {
      const [row] = await db.select().from(staffUsers).where(eq(staffUsers.email, email)).limit(1);
      return row ?? null;
    },
    async findById(id: string): Promise<StaffRow | null> {
      const [row] = await db.select().from(staffUsers).where(eq(staffUsers.id, id)).limit(1);
      return row ?? null;
    },
    async insertStaff(v: {
      email: string;
      name: string;
      role: string;
      passwordHash: string;
      createdBy: string | null;
      createdAt: Date;
    }): Promise<StaffRow> {
      const [row] = await db.insert(staffUsers).values(v).returning();
      return row!;
    },
    async setTotpSecret(staffId: string, sealed: Buffer): Promise<void> {
      await db.update(staffUsers).set({ totpSecretEnc: sealed }).where(eq(staffUsers.id, staffId));
    },
    /** Counts a failure; the `maxAttempts`-th sets the lock. */
    async recordFailure(staffId: string, lockUntil: Date, maxAttempts: number): Promise<void> {
      await db
        .update(staffUsers)
        .set({
          failedAttempts: sql`${staffUsers.failedAttempts} + 1`,
          lockedUntil: sql`case when ${staffUsers.failedAttempts} + 1 >= ${maxAttempts} then ${lockUntil.toISOString()}::timestamptz else ${staffUsers.lockedUntil} end`,
        })
        .where(eq(staffUsers.id, staffId));
    },
    async clearExpiredLock(staffId: string, now: Date): Promise<void> {
      await db
        .update(staffUsers)
        .set({ failedAttempts: 0, lockedUntil: null })
        .where(and(eq(staffUsers.id, staffId), lte(staffUsers.lockedUntil, now)));
    },
    /** Accepts a TOTP step only if it is newer than the last one; also resets the failure counter. */
    async advanceTotp(staffId: string, step: number, now: Date): Promise<boolean> {
      const rows = await db
        .update(staffUsers)
        .set({ lastTotpStep: step, totpEnabled: true, failedAttempts: 0, lockedUntil: null, lastLoginAt: now })
        .where(
          and(
            eq(staffUsers.id, staffId),
            sql`(${staffUsers.lastTotpStep} is null or ${staffUsers.lastTotpStep} < ${step})`,
          ),
        )
        .returning({ id: staffUsers.id });
      return rows.length > 0;
    },
    /** Clears the authenticator and ends the member's sessions (one transaction). False when no such member. */
    async resetTotp(staffId: string, now: Date): Promise<boolean> {
      return db.transaction(async (tx) => {
        const rows = await tx
          .update(staffUsers)
          .set({ totpSecretEnc: null, totpEnabled: false, lastTotpStep: null })
          .where(eq(staffUsers.id, staffId))
          .returning({ id: staffUsers.id });
        if (rows.length === 0) return false;
        await tx
          .update(staffSessions)
          .set({ revokedAt: now })
          .where(and(eq(staffSessions.staffId, staffId), isNull(staffSessions.revokedAt)));
        return true;
      });
    },
    async unlock(email: string): Promise<boolean> {
      const rows = await db
        .update(staffUsers)
        .set({ failedAttempts: 0, lockedUntil: null })
        .where(eq(staffUsers.email, email))
        .returning({ id: staffUsers.id });
      return rows.length > 0;
    },

    async insertChallenge(staffId: string, setup: boolean, expiresAt: Date): Promise<string> {
      const [row] = await db
        .insert(staffLoginChallenges)
        .values({ staffId, setup, expiresAt })
        .returning({ id: staffLoginChallenges.id });
      return row!.id;
    },
    async findOpenChallenge(id: string, now: Date): Promise<{ staffId: string } | null> {
      const [row] = await db
        .select({ staffId: staffLoginChallenges.staffId })
        .from(staffLoginChallenges)
        .where(
          and(
            eq(staffLoginChallenges.id, id),
            isNull(staffLoginChallenges.consumedAt),
            gt(staffLoginChallenges.expiresAt, now),
          ),
        )
        .limit(1);
      return row ?? null;
    },
    async consumeChallenge(id: string, now: Date): Promise<boolean> {
      const rows = await db
        .update(staffLoginChallenges)
        .set({ consumedAt: now })
        .where(and(eq(staffLoginChallenges.id, id), isNull(staffLoginChallenges.consumedAt)))
        .returning({ id: staffLoginChallenges.id });
      return rows.length > 0;
    },

    async insertSession(v: {
      id: string;
      staffId: string;
      now: Date;
      absoluteExpiresAt: Date;
      ip: string | null;
      userAgent: string | null;
    }): Promise<void> {
      await db.insert(staffSessions).values({
        id: v.id,
        staffId: v.staffId,
        createdAt: v.now,
        lastSeenAt: v.now,
        absoluteExpiresAt: v.absoluteExpiresAt,
        ip: v.ip,
        userAgent: v.userAgent,
      });
    },
    async findSession(id: string): Promise<{ session: SessionRow; staff: StaffRow } | null> {
      const [row] = await db
        .select({ session: staffSessions, staff: staffUsers })
        .from(staffSessions)
        .innerJoin(staffUsers, eq(staffUsers.id, staffSessions.staffId))
        .where(eq(staffSessions.id, id))
        .limit(1);
      return row ?? null;
    },
    async touchSession(id: string, now: Date): Promise<void> {
      await db.update(staffSessions).set({ lastSeenAt: now }).where(eq(staffSessions.id, id));
    },
    async revokeSession(id: string, now: Date): Promise<void> {
      await db
        .update(staffSessions)
        .set({ revokedAt: now })
        .where(and(eq(staffSessions.id, id), isNull(staffSessions.revokedAt)));
    },
    async revokeAllSessions(now: Date): Promise<number> {
      const rows = await db
        .update(staffSessions)
        .set({ revokedAt: now })
        .where(isNull(staffSessions.revokedAt))
        .returning({ id: staffSessions.id });
      return rows.length;
    },

    async insertInvite(v: {
      email: string;
      name: string;
      role: string;
      tokenHash: string;
      expiresAt: Date;
      createdBy: string | null;
    }): Promise<string> {
      const [row] = await db.insert(staffInvites).values(v).returning({ id: staffInvites.id });
      return row!.id;
    },
    async findOpenInvite(tokenHash: string, now: Date): Promise<InviteRow | null> {
      const [row] = await db
        .select()
        .from(staffInvites)
        .where(
          and(eq(staffInvites.tokenHash, tokenHash), isNull(staffInvites.acceptedAt), gt(staffInvites.expiresAt, now)),
        )
        .limit(1);
      return row ?? null;
    },
    async takeInvite(id: string, now: Date): Promise<boolean> {
      const rows = await db
        .update(staffInvites)
        .set({ acceptedAt: now })
        .where(and(eq(staffInvites.id, id), isNull(staffInvites.acceptedAt)))
        .returning({ id: staffInvites.id });
      return rows.length > 0;
    },
  };
}

export type StaffRepo = ReturnType<typeof createStaffRepo>;
