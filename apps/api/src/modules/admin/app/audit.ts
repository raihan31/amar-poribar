import { PRIVATE_FIELDS } from "@amar-poribar/shared";
import type { Db } from "../../../platform/db.js";
import { HttpError } from "../../../platform/errors.js";
import { computeAuditHash, GENESIS_HASH } from "../domain/audit-hash.js";
import { auditRepo, type AuditFilter, type AuditRow, type AuditTx } from "../infra/audit-repo.js";

export type { AuditFilter, AuditRow, AuditTx };

export interface AuditEntry {
  at?: Date;
  staffId?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  familyId?: string | null;
  reason?: string | null;
  requestId?: string | null;
  details?: Record<string, unknown>;
}

const PRIVATE = new Set<string>(PRIVATE_FIELDS);

/** Throws when `value` has a family-private property name at any depth (FR-ADM-08, DEC-18). */
export function assertNoPrivateFields(value: unknown, path = "details"): void {
  if (Array.isArray(value)) return value.forEach((v, i) => assertNoPrivateFields(v, `${path}[${i}]`));
  if (value === null || typeof value !== "object" || value instanceof Date) return;
  for (const [k, v] of Object.entries(value)) {
    if (PRIVATE.has(k)) throw new Error(`audit ${path}.${k} is a family-private field`);
    assertNoPrivateFields(v, `${path}.${k}`);
  }
}

/** Appends one hash-chained entry. Serialised by a transaction-scoped advisory lock so the chain stays linear. */
export async function appendAudit(tx: AuditTx, entry: AuditEntry): Promise<AuditRow> {
  const details = entry.details ?? {};
  assertNoPrivateFields(details);
  const prevHash = (await auditRepo.lockAndReadLastHash(tx)) ?? GENESIS_HASH;
  const v = {
    at: entry.at ?? new Date(),
    staffId: entry.staffId ?? null,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ?? null,
    familyId: entry.familyId ?? null,
    reason: entry.reason ?? null,
    requestId: entry.requestId ?? null,
    details,
  };
  const hash = computeAuditHash(prevHash, v);
  return auditRepo.insert(tx, { ...v, prevHash, hash });
}

/** Appends in its own transaction (denials and logins, which have no change to share one with). */
export const appendAuditStandalone = (db: Db, entry: AuditEntry) => db.transaction((tx) => appendAudit(tx, entry));

export interface VerifyResult {
  ok: boolean;
  checked: number;
  firstBadId?: number;
}

/** Recomputes hashes in id order. The first row of a range must also link to the row before it. */
export async function verifyAuditChain(db: Db, range: { from?: number; to?: number } = {}): Promise<VerifyResult> {
  const BATCH = 1000;
  let expectedPrev = GENESIS_HASH;
  if (range.from !== undefined) expectedPrev = (await auditRepo.hashBefore(db, range.from)) ?? GENESIS_HASH;
  let after = (range.from ?? 1) - 1;
  let checked = 0;
  for (;;) {
    const rows = await auditRepo.rowsAfter(db, after, range.to, BATCH);
    if (rows.length === 0) return { ok: true, checked };
    for (const r of rows) {
      checked++;
      const ok = r.prevHash === expectedPrev && r.hash === computeAuditHash(r.prevHash, r);
      if (!ok) return { ok: false, checked, firstBadId: r.id };
      expectedPrev = r.hash;
    }
    after = rows[rows.length - 1]!.id;
  }
}

/** Newest first; `cursor` is the id of the last row of the previous page. */
export async function listAudit(
  db: Db,
  f: AuditFilter & { cursor?: number | undefined; limit: number },
): Promise<{ items: AuditRow[]; nextCursor: number | null }> {
  const rows = await auditRepo.list(db, f, f.cursor, f.limit + 1);
  const items = rows.slice(0, f.limit);
  return { items, nextCursor: rows.length > f.limit ? items[items.length - 1]!.id : null };
}

const CSV_COLUMNS = [
  "id",
  "at",
  "staff_id",
  "action",
  "target_type",
  "target_id",
  "family_id",
  "reason",
  "request_id",
  "prev_hash",
  "hash",
] as const;
const CSV_LIMIT = 50_000;

function cell(v: string | number | Date | null | undefined): string {
  if (v === null || v === undefined) return "";
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** CSV of the filtered entries; the `details` column is deliberately absent. */
export async function exportAuditCsv(db: Db, f: AuditFilter): Promise<string> {
  const rows = await auditRepo.list(db, f, undefined, CSV_LIMIT);
  const lines = rows.map((r) =>
    [r.id, r.at, r.staffId, r.action, r.targetType, r.targetId, r.familyId, r.reason, r.requestId, r.prevHash, r.hash]
      .map(cell)
      .join(","),
  );
  return [CSV_COLUMNS.join(","), ...lines].join("\n") + "\n";
}

export function auditRowToJson(r: AuditRow) {
  return { ...r, at: r.at.toISOString() };
}

export const forbidden = () => new HttpError(403, "forbidden", "Not allowed");
