export type DharDerivedStatus = "open" | "partly_paid" | "settled" | "overdue";

export interface DeriveStatusInput {
  amount: number;
  paid: number;
  /** YYYY-MM-DD or null. */
  dueDate: string | null;
  settledAt: Date | null;
  /** Today in Asia/Dhaka, YYYY-MM-DD. */
  today: string;
}

/** Status is computed, never stored (FR-LEND-02). Due today is not overdue. */
export function deriveStatus(i: DeriveStatusInput): DharDerivedStatus {
  if (i.settledAt !== null) return "settled";
  const remaining = i.amount - i.paid;
  if (i.dueDate !== null && i.dueDate < i.today && remaining > 0) return "overdue";
  if (i.paid > 0 && i.paid < i.amount) return "partly_paid";
  return "open";
}
