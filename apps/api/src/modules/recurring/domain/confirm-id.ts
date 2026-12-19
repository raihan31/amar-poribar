import { createHash } from "node:crypto";

/** Fixed namespace for ids derived from a recurring template and month (never change: ids already issued depend on it). */
export const NAMESPACE_RECURRING = "6f1d7a3e-5b0c-5c2a-9e4d-2a8b7c1f0d34";

/** RFC 4122 version 5 UUID (SHA-1 of namespace bytes followed by the name). */
export function uuidv5(name: string, namespace: string): string {
  const ns = Buffer.from(namespace.replace(/-/g, ""), "hex");
  const h = createHash("sha1").update(ns).update(name, "utf8").digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const hex = h.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The transaction id for a template's draft in a month: a retry of the same confirmation reuses it (T-REC-03). */
export const confirmTransactionId = (templateId: string, month: string): string =>
  uuidv5(`recurring:${templateId}:${month}`, NAMESPACE_RECURRING);
