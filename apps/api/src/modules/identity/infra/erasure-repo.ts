import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import type { ErasureRepo } from "../app/ports.js";
import { consents, devices, sessions, users } from "../schema.js";

export function createErasureRepo(db: Db): ErasureRepo {
  return {
    async markRequested(userId, at) {
      const rows = await db
        .update(users)
        .set({ erasureRequestedAt: at })
        .where(and(eq(users.id, userId), isNull(users.erasedAt)))
        .returning({ id: users.id });
      return rows.length > 0;
    },
    async cancel(userId) {
      const rows = await db
        .update(users)
        .set({ erasureRequestedAt: null })
        .where(and(eq(users.id, userId), isNull(users.erasedAt)))
        .returning({ id: users.id });
      return rows.length > 0;
    },
    async eraseInTx(userId, now, publish) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(users)
          .set({ phone: sql`'erased:' || ${users.id}::text`, name: null, erasedAt: now, updatedAt: now })
          .where(and(eq(users.id, userId), isNull(users.erasedAt)))
          .returning({ id: users.id });
        if (!row) return false;
        await tx
          .update(sessions)
          .set({ revokedAt: now, revokedReason: "erased" })
          .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
        await tx.delete(devices).where(eq(devices.userId, userId));
        await tx.delete(consents).where(eq(consents.userId, userId));
        await publish(tx);
        return true;
      });
    },
  };
}
