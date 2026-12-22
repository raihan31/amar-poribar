import type { PayloadOf } from "../../platform/events/types.js";

/*
 * Events this module consumes (T-NOTIF-07). Each payload type is owned by the publisher's `events.ts`, which
 * merges it into the platform `EventMap`; we read it from there so notifications imports no other module (R1/R2).
 * Preference changes also send a process-local signal for connected clients.
 */

export type BudgetThresholdCrossedEvent = PayloadOf<"budgeting.BudgetThresholdCrossed.v1">;
/**
 * `recurring.BillDue.v1` as declared today (`dueDate`), tolerating the fields the recurring task text adds
 * (`dueOn`, `daysUntil`/`daysBefore`) so the handler keeps working when T-REC-02 lands.
 */
export type BillDueEvent = PayloadOf<"recurring.BillDue.v1"> & {
  dueOn?: string;
  daysUntil?: number;
  daysBefore?: number;
};
export type SubscriptionChangedEvent = PayloadOf<"billing.SubscriptionChanged.v1">;
export type ErasureRequestedEvent = PayloadOf<"privacy.ErasureRequested.v1">;
export type ExportReadyEvent = PayloadOf<"privacy.ExportReady.v1">;
export type DharDueEvent = PayloadOf<"lending.DharDue.v1">;

declare module "../../platform/events/types.js" {
  interface EventMap {
    "notifications.PresencePreferenceChanged.v1": { userId: string };
  }
}

/** Durable handler ids (unique per event name in the outbox deliveries table). */
export const NOTIFICATION_HANDLERS = {
  budget: "notif.budget",
  bill: "notif.bill",
  plan: "notif.plan",
  privacy: "notif.privacy",
  dhar: "notif.dhar",
} as const;
