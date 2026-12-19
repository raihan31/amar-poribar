import { createHash } from "node:crypto";
import { desc, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { auditLog } from "../schema.js";

export interface AuditEntryInput {
  staffId: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  familyId?: string | null;
  reason: string;
  requestId?: string | null;
  details?: Record<string, unknown>;
}

const GENESIS = "0".repeat(64);
/** Constant key for `pg_advisory_xact_lock`: appends to the chain are serialised. */
const CHAIN_LOCK = 7_420_001;

/** Appends one hash-chained row (FR-ADM-08): `hash = sha256(prevHash | canonical fields)`. */
export async function appendAudit(db: Db, input: AuditEntryInput, at: Date): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${CHAIN_LOCK})`);
    const [last] = await tx.select({ hash: auditLog.hash }).from(auditLog).orderBy(desc(auditLog.id)).limit(1);
    const prevHash = last?.hash ?? GENESIS;
    const row = {
      at,
      staffId: input.staffId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId ?? null,
      familyId: input.familyId ?? null,
      reason: input.reason,
      requestId: input.requestId ?? null,
      details: input.details ?? {},
    };
    const hash = createHash("sha256")
      .update(prevHash)
      .update(
        JSON.stringify([
          at.toISOString(),
          row.staffId,
          row.action,
          row.targetType,
          row.targetId,
          row.reason,
          row.details,
        ]),
      )
      .digest("hex");
    await tx.insert(auditLog).values({ ...row, prevHash, hash });
  });
}
