import { isNull } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { sessions } from "../schema.js";

/** Breach response (T-ADM-02): revokes every active family session. Returns the number revoked. */
export async function revokeAllSessions(db: Db, now: Date): Promise<number> {
  const rows = await db
    .update(sessions)
    .set({ revokedAt: now, revokedReason: "breach_response" })
    .where(isNull(sessions.revokedAt))
    .returning({ id: sessions.id });
  return rows.length;
}
