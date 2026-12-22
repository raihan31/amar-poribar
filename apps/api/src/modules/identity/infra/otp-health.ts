import { and, gte, lt, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { otpChallenges } from "../schema.js";

export interface OtpHealth {
  issued: number;
  verified: number;
  /** `1 - verified / issued`; null when nothing was issued in the range. */
  failureRate: number | null;
}

/** @staff-safe Counts of sign-in codes issued and verified in `[from, to)`. No phones, hashes or codes. */
export async function getOtpHealth(db: Db, range: { from: Date; to: Date }): Promise<OtpHealth> {
  const [r] = await db
    .select({
      issued: sql<number>`count(*)::int`,
      verified: sql<number>`count(${otpChallenges.consumedAt})::int`,
    })
    .from(otpChallenges)
    .where(and(gte(otpChallenges.createdAt, range.from), lt(otpChallenges.createdAt, range.to)));
  const issued = Number(r?.issued ?? 0);
  const verified = Number(r?.verified ?? 0);
  return { issued, verified, failureRate: issued > 0 ? 1 - verified / issued : null };
}
