import { createHash } from "node:crypto";

/** `prev_hash` of the first audit entry. */
export const GENESIS_HASH = "0".repeat(64);

export interface AuditHashInput {
  at: Date;
  staffId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  familyId: string | null;
  reason: string | null;
  requestId: string | null;
  details: unknown;
}

/** JSON with object keys sorted at every depth and no whitespace, so equal values always serialize equally. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? "null" : canonicalJson(v))).join(",")}]`;
  const o = value as Record<string, unknown>;
  const parts = Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`);
  return `{${parts.join(",")}}`;
}

/** `sha256(prev_hash + canonicalJson({at, staff_id, action, target_type, target_id, family_id, reason, request_id, details}))`. */
export function computeAuditHash(prevHash: string, e: AuditHashInput): string {
  const body = canonicalJson({
    at: e.at.toISOString(),
    staff_id: e.staffId,
    action: e.action,
    target_type: e.targetType,
    target_id: e.targetId,
    family_id: e.familyId,
    reason: e.reason,
    request_id: e.requestId,
    details: e.details,
  });
  return createHash("sha256")
    .update(prevHash + body)
    .digest("hex");
}
