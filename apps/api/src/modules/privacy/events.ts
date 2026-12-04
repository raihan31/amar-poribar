/** Published when an export archive is ready (FR-PRIV-03); `notifications` sends push and inbox (T-NOTIF-07). */
export interface ExportReadyV1 {
  userId: string;
  requestId: string;
  /** ISO-8601: when the archive is deleted (generated + 7 days). */
  downloadAvailableUntil: string;
}

declare module "../../platform/events/types.js" {
  interface EventMap {
    "privacy.ExportReady.v1": ExportReadyV1;
  }
}
