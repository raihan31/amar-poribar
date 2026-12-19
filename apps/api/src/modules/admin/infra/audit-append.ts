import { createHash } from "node:crypto";
import { desc, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { auditLog } from "../schema.js";

export interface AuditEntry {
  staffId: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  familyId?: string | null;
  reason?: string | null;
  requestId?: string | null;
  details?: Record<string, unknown>;
}

const ZERO = "0".repeat(64);

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/**
 * Appends one hash-chained audit row (FR-ADM-08): `hash = sha256(prev_hash + canonicalJson(entry))`, under an advisory
 * lock so parallel appends keep a single chain. T-ADM-04 owns the verifier and the audit routes; this is the same
 * format, kept small here so privacy handling is audited before that task is merged.
 */
export async function appendAudit(db: Db, now: Date, e: AuditEntry): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('admin.audit'))`);
    const [last] = await tx.select({ hash: auditLog.hash }).from(auditLog).orderBy(desc(auditLog.id)).limit(1);
    const prevHash = last?.hash ?? ZERO;
    const row = {
      at: now.toISOString(),
      staff_id: e.staffId,
      action: e.action,
      target_type: e.targetType,
      target_id: e.targetId ?? null,
      family_id: e.familyId ?? null,
      reason: e.reason ?? null,
      request_id: e.requestId ?? null,
      details: e.details ?? {},
    };
    const hash = createHash("sha256")
      .update(prevHash + canonical(row))
      .digest("hex");
    await tx.insert(auditLog).values({
      at: now,
      staffId: e.staffId,
      action: e.action,
      targetType: e.targetType,
      targetId: e.targetId ?? null,
      familyId: e.familyId ?? null,
      reason: e.reason ?? null,
      requestId: e.requestId ?? null,
      details: e.details ?? {},
      prevHash,
      hash,
    });
  });
}
