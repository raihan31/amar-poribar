import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";

export interface DeniedEntry {
  at: Date;
  staffId: string;
  requestId: string;
  details: { permission: string; role: string; method: string; route: string };
}

const ZERO_HASH = "0".repeat(64);

function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/**
 * Appends an `auth.denied` row to the hash chain (same lock and hash formula as T-ADM-04: sha256 of the previous
 * hash plus canonical JSON of the entry). T-ADM-04's `appendAudit` is the general writer; this stays minimal so
 * the guards do not depend on it.
 */
export async function auditDenied(db: Db, e: DeniedEntry): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('admin.audit'))`);
    const last = await tx.execute<{ hash: string }>(sql`select hash from admin.audit_log order by id desc limit 1`);
    const prev = last[0]?.hash ?? ZERO_HASH;
    const body = {
      at: e.at.toISOString(),
      staff_id: e.staffId,
      action: "auth.denied",
      target_type: "route",
      target_id: e.details.route,
      family_id: null,
      reason: null,
      request_id: e.requestId,
      details: e.details,
    };
    const hash = createHash("sha256")
      .update(prev + canonicalJson(body))
      .digest("hex");
    await tx.execute(sql`
      insert into admin.audit_log (at, staff_id, action, target_type, target_id, request_id, details, prev_hash, hash)
      values (${e.at.toISOString()}::timestamptz, ${e.staffId}, 'auth.denied', 'route', ${e.details.route},
              ${e.requestId}, ${JSON.stringify(e.details)}::jsonb, ${prev}, ${hash})`);
  });
}
