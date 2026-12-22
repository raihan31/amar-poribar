import { and, isNull, like } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { users } from "../schema.js";

/** User ids whose phone ends with `digits` (3 to 6 digits). Ids only; the number never leaves identity (FR-ADM-03). */
export async function findUserIdsByPhoneSuffix(db: Db, digits: string, limit = 500): Promise<string[]> {
  if (!/^\d{3,6}$/.test(digits)) return [];
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(like(users.phone, `%${digits}`), isNull(users.erasedAt)))
    .limit(limit);
  return rows.map((r) => r.id);
}
