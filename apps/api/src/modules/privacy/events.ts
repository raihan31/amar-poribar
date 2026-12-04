/** Published when a user asks for account erasure (T-PRIV-05). `graceUntil` is ISO-8601; erasure runs after it. */
export interface ErasureRequestedV1 {
  userId: string;
  requestId: string;
  graceUntil: string;
}

/** Published when a data export ZIP is stored (T-PRIV-04). `downloadAvailableUntil` is ISO-8601 (7 days). */
export interface ExportReadyV1 {
  userId: string;
  requestId: string;
  downloadAvailableUntil: string;
}

declare module "../../platform/events/types.js" {
  interface EventMap {
    "privacy.ErasureRequested.v1": ErasureRequestedV1;
    "privacy.ExportReady.v1": ExportReadyV1;
  }
}
