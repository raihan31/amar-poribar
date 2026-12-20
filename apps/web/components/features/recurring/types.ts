/** Recurring template as returned by `GET …/recurring` (FR-TXN-06). */
export interface RecurringTemplate {
  id: string;
  name: string;
  amountPaisa: number;
  categoryId: string | null;
  accountId: string | null;
  dayOfMonth: number;
  startsOn: string;
  endsOn: string | null;
  remindDaysBefore: number;
  active?: boolean;
}

/** A template that is due this month and not yet confirmed or skipped. */
export type RecurringDraft = RecurringTemplate & { dueOn: string };
