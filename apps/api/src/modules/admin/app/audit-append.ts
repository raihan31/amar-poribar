import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";

const ZERO = "0".repeat(64);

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

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
      .join(",")}}`;
  return JSON.stringify(v ?? null);
}

type Tx = Pick<Db, "execute">;

/**
 * Minimal hash-chained append (SRS FR-ADM-08): advisory lock, previous hash, sha256 over the canonical entry.
 * T-ADM-04 owns the full audit module (private-field guard, verification, routes); this keeps the same chain format.
 */
export async function appendAuditEntry(tx: Tx, entry: AuditEntry, at: Date): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('admin.audit'))`);
  const prev = (await tx.execute(sql`select hash from admin.audit_log order by id desc limit 1`)) as unknown as {
    hash: string;
  }[];
  const prevHash = prev[0]?.hash ?? ZERO;
  const body = {
    at: at.toISOString(),
    staff_id: entry.staffId,
    action: entry.action,
    target_type: entry.targetType,
    target_id: entry.targetId ?? null,
    family_id: entry.familyId ?? null,
    reason: entry.reason ?? null,
    request_id: entry.requestId ?? null,
    details: entry.details ?? {},
  };
  const hash = createHash("sha256")
    .update(prevHash + canonical(body))
    .digest("hex");
  await tx.execute(sql`
    insert into admin.audit_log (at, staff_id, action, target_type, target_id, family_id, reason, request_id, details, prev_hash, hash)
    values (${body.at}::timestamptz, ${body.staff_id}, ${body.action}, ${body.target_type}, ${body.target_id}, ${body.family_id},
      ${body.reason}, ${body.request_id}, ${JSON.stringify(body.details)}::jsonb, ${prevHash}, ${hash})`);
}
