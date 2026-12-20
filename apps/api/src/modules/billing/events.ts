/** Published when a family's subscription changes (T-BILL-05 emits it). Entitlement caches listen for it. */
export interface SubscriptionChangedPayload {
  familyId: string;
  planKey: string;
  memberLimit: number;
  aiQuotaMonth: number;
  historyMonths: number;
  /** Added by T-BILL-06 (optional so staff plan changes keep their shape). */
  planId?: string;
  state?: string;
  periodEnd?: string | null;
  reason?: "payment" | "past_due" | "expired" | "canceled" | "staff";
}

declare module "../../platform/events/types.js" {
  interface EventMap {
    "billing.SubscriptionChanged.v1": SubscriptionChangedPayload;
  }
}
