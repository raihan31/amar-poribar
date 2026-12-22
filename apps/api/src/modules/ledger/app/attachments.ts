import { randomBytes } from "node:crypto";
import type { Role } from "@amar-poribar/shared";
import { HttpError } from "../../../platform/errors.js";
import { transactionsRepo, type Transaction } from "../infra/transactions.repo.js";
import type { LedgerDeps } from "./deps.js";

export const MAX_ATTACHMENT_BYTES = 5_242_880;
const PUT_SECONDS = 600;
const GET_SECONDS = 300;
const TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;
const EXT_TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

type Actor = { familyId: string; txnId: string; userId: string; role: Role };

export const attachmentPrefix = (familyId: string, txnId: string) => `receipts/${familyId}/${txnId}/`;

/** Time-ordered uuid (version 7), so objects of one transaction sort by upload time. */
function uuidv7(now: number): string {
  const b = randomBytes(16);
  b.writeUIntBE(now, 0, 6);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The transaction must be visible to the caller, live, and editable by them (creator or admin). */
async function loadEditable(deps: LedgerDeps, a: Actor): Promise<Transaction> {
  const row = await transactionsRepo.findVisible(deps.db, a.familyId, a.userId, a.txnId);
  if (!row || row.deletedAt) throw new HttpError(404, "not_found", "Transaction not found");
  if (row.createdBy !== a.userId && !deps.families.canEditAll(a.role)) {
    throw new HttpError(403, "forbidden", "You can only change your own entries");
  }
  return row;
}

export async function presignAttachment(
  deps: LedgerDeps,
  a: Actor & { contentType: string; bytes: number },
): Promise<{ uploadUrl: string; headers: Record<string, string>; key: string; expiresAt: string }> {
  await loadEditable(deps, a);
  const ext = (TYPES as Record<string, string>)[a.contentType];
  if (!ext) throw new HttpError(415, "attachment_type", "Only JPEG, PNG or WebP images are accepted");
  if (a.bytes > MAX_ATTACHMENT_BYTES) throw new HttpError(413, "attachment_too_large", "Image is larger than 5 MB");
  const now = deps.clock();
  const key = `${attachmentPrefix(a.familyId, a.txnId)}${uuidv7(now.getTime())}.${ext}`;
  const put = await deps.storage.presignPut(key, {
    contentType: a.contentType,
    maxBytes: MAX_ATTACHMENT_BYTES,
    expiresSeconds: PUT_SECONDS,
    createOnly: true,
  });
  return {
    uploadUrl: put.url,
    headers: { "content-type": a.contentType },
    key,
    expiresAt: new Date(now.getTime() + PUT_SECONDS * 1000).toISOString(),
  };
}

export async function confirmAttachment(
  deps: LedgerDeps,
  a: Actor & { key: string },
): Promise<{ attachmentUrl: string }> {
  const row = await loadEditable(deps, a);
  const prefix = attachmentPrefix(a.familyId, a.txnId);
  const rest = a.key.slice(prefix.length);
  const ext = rest.split(".").pop() ?? "";
  const expected = EXT_TYPES[ext];
  const bad = () => new HttpError(422, "attachment_missing", "The image was not uploaded");
  if (!a.key.startsWith(prefix) || rest.includes("/") || rest.includes("..") || !expected || !rest.includes(".")) {
    throw bad();
  }
  const head = await deps.storage.head(a.key);
  if (!head || head.bytes > MAX_ATTACHMENT_BYTES || head.contentType !== expected) {
    if (head && (head.bytes > MAX_ATTACHMENT_BYTES || head.contentType !== expected)) {
      await deps.storage.delete(a.key);
    }
    throw bad();
  }
  const previous = row.attachmentKey;
  // Not stamped: attachments are not synced, so the row keeps its HLC and sync sequence.
  await transactionsRepo.setAttachmentKey(deps.db, a.txnId, a.key);
  if (previous && previous !== a.key) await deps.storage.delete(previous);
  return { attachmentUrl: await deps.storage.presignGet(a.key, { expiresSeconds: GET_SECONDS }) };
}

export async function removeAttachment(deps: LedgerDeps, a: Actor): Promise<void> {
  const row = await loadEditable(deps, a);
  if (!row.attachmentKey) return;
  await transactionsRepo.setAttachmentKey(deps.db, a.txnId, null);
  await deps.storage.delete(row.attachmentKey);
}

export async function attachmentUrl(deps: LedgerDeps, key: string | null): Promise<string | null> {
  return key ? deps.storage.presignGet(key, { expiresSeconds: GET_SECONDS }) : null;
}
