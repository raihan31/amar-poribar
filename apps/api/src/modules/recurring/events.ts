/**
 * A bill is due soon or today (emitted by the reminder job, T-REC-02). Carries the amount because events are internal.
 * `dueDate` repeats `dueOn`; the notifications handler still reads it.
 */
export interface BillDuePayload {
  familyId: string;
  templateId: string;
  name: string;
  amountPaisa: number;
  dueDate: string;
  /** Set by the reminder job; optional so older publishers and tests keep compiling. */
  dueOn?: string;
  daysUntil?: number;
  kind?: "before" | "due";
}
export type BillDueV1 = BillDuePayload;

declare module "../../platform/events/types.js" {
  interface EventMap {
    "recurring.BillDue.v1": BillDuePayload;
  }
}
