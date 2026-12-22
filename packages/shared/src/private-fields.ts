// Property names that carry family-private data. A facade function tagged `@staff-safe`
// must not return any of them at any depth (SRS 11.3, DEC-18). Enforced by
// tools/eslint-rules/staff-safe.mjs. Keep this a plain array: the ESLint rule imports it directly.
export const PRIVATE_FIELDS = [
  "amountPaisa",
  "feePaisa",
  "note",
  "counterparty",
  "trxId",
  "body",
  "mediaId",
  "storageKey",
  "phone",
  "token",
  "fcmToken",
  "email",
  "personName",
  "personPhone",
  "transcript",
  "receiptUrl",
  "ciphertext",
  "otp",
] as const;

export type PrivateField = (typeof PRIVATE_FIELDS)[number];

/**
 * Prefixes of the sentinel strings the staff data boundary crawler plants in every private field of a
 * fixture family (AC-31, T-ADM-13). No `/admin/v1` response, header, CSV export or audit entry may contain
 * a string that starts with one of them.
 */
export const SENTINEL_PREFIXES = [
  "SENTINEL_NOTE_",
  "SENTINEL_CPTY_",
  "SENTINEL_TRX_",
  "SENTINEL_MSG_",
  "SENTINEL_MEDIA_",
  "SENTINEL_DHAR_",
  "SENTINEL_SHOP_",
  "SENTINEL_NAME_",
  "SENTINEL_FCM_",
  "SENTINEL_KEY_",
] as const;
