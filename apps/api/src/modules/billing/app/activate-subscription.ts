const DHAKA_OFFSET_MS = 6 * 3600_000;

/** Adds calendar months in Asia/Dhaka (UTC+6, no DST), clamping the day: 31 Jan + 1 month = 28/29 Feb. */
export function addDhakaMonths(from: Date, months: number): Date {
  const d = new Date(from.getTime() + DHAKA_OFFSET_MS);
  const total = d.getUTCMonth() + months;
  const year = d.getUTCFullYear() + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(d.getUTCDate(), lastDay);
  return new Date(
    Date.UTC(year, month, day, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()) -
      DHAKA_OFFSET_MS,
  );
}

export interface ActivationInput {
  now: Date;
  interval: "month" | "year";
  /** Current period end of an existing live subscription; a renewal extends from the later of now and this. */
  currentPeriodEnd?: Date | null;
}

/** Period for a paid activation or renewal (T-BILL-07 later moves the full state machine around this). */
export function activationPeriod(i: ActivationInput): { start: Date; end: Date } {
  const start = i.currentPeriodEnd && i.currentPeriodEnd > i.now ? i.currentPeriodEnd : i.now;
  return { start, end: addDhakaMonths(start, i.interval === "month" ? 1 : 12) };
}
