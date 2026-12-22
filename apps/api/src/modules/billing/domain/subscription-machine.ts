/** Pure subscription state machine (FR-BILL-04, FR-BILL-07). No I/O; the sweep job applies the results. */
const DHAKA_OFFSET_MS = 6 * 3600_000;
const DAY_MS = 86_400_000;
export const GRACE_DAYS = 3;
export const RENEW_REMINDER_DAYS = 3;

export type Interval = "month" | "year";
export type MachineState = "active" | "past_due" | "canceled_at_period_end" | "expired";

export interface MachineSubscription {
  planId: string;
  interval: Interval;
  state: MachineState;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  graceUntil: Date | null;
  canceledAt: Date | null;
}

export type ChangeReason = "past_due" | "expired" | "canceled";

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

/**
 * Starts or renews a paid period. A renewal while the current period is still running (`active`,
 * `past_due`, or canceled-at-period-end re-subscribed) extends from the later of `now` and the current end.
 */
export function activate(
  now: Date,
  plan: string,
  interval: Interval,
  current?: Pick<MachineSubscription, "currentPeriodEnd" | "planId" | "state"> | null,
): MachineSubscription {
  const live = current && current.state !== "expired" && current.planId === plan;
  const start = live && current.currentPeriodEnd > now ? current.currentPeriodEnd : now;
  return {
    planId: plan,
    interval,
    state: "active",
    currentPeriodStart: start,
    currentPeriodEnd: addDhakaMonths(start, interval === "month" ? 1 : 12),
    graceUntil: null,
    canceledAt: null,
  };
}

/** When the "renewal due soon" notification becomes due. */
export function renewReminderAt(sub: Pick<MachineSubscription, "currentPeriodEnd">): Date {
  return new Date(sub.currentPeriodEnd.getTime() - RENEW_REMINDER_DAYS * DAY_MS);
}

export function renewReminderDue(sub: MachineSubscription, now: Date): boolean {
  return sub.state === "active" && now >= renewReminderAt(sub) && now < sub.currentPeriodEnd;
}

/** Cancels at period end: access continues to the end, then expiry with no grace. Idempotent. */
export function cancel(sub: MachineSubscription, now: Date): MachineSubscription {
  if (sub.state !== "active" && sub.state !== "past_due") return sub;
  return { ...sub, state: "canceled_at_period_end", canceledAt: now, graceUntil: null };
}

/** One time-driven step, or null when nothing is due. */
export function step(sub: MachineSubscription, now: Date): { next: MachineSubscription; reason: ChangeReason } | null {
  switch (sub.state) {
    case "active":
      if (now < sub.currentPeriodEnd) return null;
      return {
        reason: "past_due",
        next: { ...sub, state: "past_due", graceUntil: new Date(sub.currentPeriodEnd.getTime() + GRACE_DAYS * DAY_MS) },
      };
    case "past_due":
      if (!sub.graceUntil || now < sub.graceUntil) return null;
      return { reason: "expired", next: { ...sub, state: "expired" } };
    case "canceled_at_period_end":
      if (now < sub.currentPeriodEnd) return null;
      return { reason: "canceled", next: { ...sub, state: "expired", graceUntil: null } };
    case "expired":
      return null;
  }
}

/** All steps due at `now` in order (a sweep that ran late may cross both the period end and the grace end). */
export function advance(
  sub: MachineSubscription,
  now: Date,
): { final: MachineSubscription; changes: { reason: ChangeReason; sub: MachineSubscription }[] } {
  const changes: { reason: ChangeReason; sub: MachineSubscription }[] = [];
  let cur = sub;
  for (let s = step(cur, now); s; s = step(cur, now)) {
    cur = s.next;
    changes.push({ reason: s.reason, sub: cur });
  }
  return { final: cur, changes };
}
