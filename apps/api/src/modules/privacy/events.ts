/** Published when a user asks for account erasure (T-PRIV-05). `graceUntil` is ISO-8601; erasure runs after it. */
export interface ErasureRequestedV1 {
  userId: string;
  requestId: string;
  graceUntil: string;
}

/** Published when an export archive is ready (FR-PRIV-03); `notifications` sends push and inbox (T-NOTIF-07). */
export interface ExportReadyV1 {
  userId: string;
  requestId: string;
  /** ISO-8601: when the archive is deleted (generated + 7 days). */
  downloadAvailableUntil: string;
}

declare module "../../platform/events/types.js" {
  interface EventMap {
    "privacy.ErasureRequested.v1": ErasureRequestedV1;
    "privacy.ExportReady.v1": ExportReadyV1;
  }
}
