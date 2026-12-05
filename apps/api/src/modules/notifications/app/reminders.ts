import type { Role } from "@amar-poribar/shared";
import { z } from "zod";
import type { Db } from "../../../platform/db.js";
import type { SendOptions } from "../../../platform/jobs/jobs.js";
import type { NotifyInput, NotifyResult } from "./notify-types.js";

/** A bill whose reminder window has started, as `recurring.listDueReminders` returns it. */
export interface DueBillReminder {
  familyId: string;
  /** Recurring template id. */
  id: string;
  name: string;
  amountPaisa: number;
  /** YYYY-MM-DD. */
  dueOn: string;
  /** Negative when overdue. */
  daysUntil: number;
}

/**
 * Calls into `ledger` and `recurring`, which notifications may not depend on (SRS §3.3). The composition layer
 * binds them after every module registered; until then nobody counts as "logged today" and no bill is due.
 */
export interface ReminderPorts {
  /** True when the user created a transaction in any family on this Asia/Dhaka date. */
  hasLoggedToday(userId: string, dhakaDate: string): Promise<boolean>;
  listDueReminders(dhakaDate: string): Promise<DueBillReminder[]>;
}

export const UNBOUND_REMINDER_PORTS: ReminderPorts = {
  hasLoggedToday: () => Promise.resolve(false),
  listDueReminders: () => Promise.resolve([]),
};

export const DELIVER_REMINDER = "notifications.deliver-reminder";

/** One reminder for one user, queued by a sweep and sent by the `notifications.deliver-reminder` job. */
export const reminderDeliverySchema = z.object({
  userId: z.string(),
  familyId: z.string().optional(),
  kind: z.enum(["daily_reminder", "bill_due"]),
  params: z.record(z.string(), z.union([z.string(), z.number()])),
  data: z.record(z.string(), z.unknown()),
  dedupeKey: z.string(),
});
export type ReminderDelivery = z.infer<typeof reminderDeliverySchema>;

/** What both sweeps need; wired in `index.ts`. */
export interface ReminderDeps {
  db: Db;
  clock: () => Date;
  ports(): ReminderPorts;
  /** `families.listMemberUserIds`: everyone who belongs to a family, by id, one page at a time. */
  listMemberUserIds(after: string | null, limit: number): Promise<string[]>;
  /** `families.getMemberRoles`. */
  getMemberRoles(familyId: string): Promise<Map<string, Role>>;
  /** `jobs.send`; the singleton key is the dedupe key, so overlapping runs are harmless. */
  enqueue(name: string, data: ReminderDelivery, opts: SendOptions): Promise<unknown>;
  warn?(msg: string, details?: Record<string, unknown>): void;
}

/** Handler of `notifications.deliver-reminder`. The inbox dedupe key makes a repeat delivery a no-op. */
export function deliverReminder(
  notify: (input: NotifyInput) => Promise<NotifyResult>,
  d: ReminderDelivery,
): Promise<NotifyResult> {
  return notify({
    userIds: [d.userId],
    ...(d.familyId ? { familyId: d.familyId } : {}),
    kind: d.kind,
    params: d.params,
    data: d.data,
    dedupeKey: d.dedupeKey,
    push: { priority: "normal", channel: "reminders" },
  });
}

/** YYYY-MM-DD of `d` in Asia/Dhaka. */
export const dhakaDate = (d: Date): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(d);

/** "HH:MM" of `d` in Asia/Dhaka. */
export const dhakaTime = (d: Date): string =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
