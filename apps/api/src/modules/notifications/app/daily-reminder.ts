import { reminderRepo } from "../infra/reminder-repo.js";
import { DELIVER_REMINDER, dhakaDate, dhakaTime, type ReminderDeps } from "./reminders.js";

export const DAILY_REMINDER_SWEEP = "notifications.daily-reminder-sweep";

/** The default `daily_reminder_time` (preferences without a row use it). */
const DEFAULT_TIME = "21:00";
const MINUTE = 60_000;
/** The sweep runs every 5 minutes; a first run (no state yet) looks back one interval. */
const INTERVAL_MS = 5 * MINUTE;
/** After downtime, reminders whose time passed more than 2 hours ago are not sent late. */
const MAX_CATCH_UP_MS = 2 * 60 * MINUTE;
const PAGE = 500;

/**
 * Every Asia/Dhaka wall-clock minute ("HH:MM", with its date) in `(from, to]`. The window is at most two hours,
 * so each "HH:MM" occurs at most once.
 */
export function minutesInWindow(from: Date, to: Date): Map<string, string> {
  const out = new Map<string, string>();
  const floor = (t: number) => t - (((t % MINUTE) + MINUTE) % MINUTE);
  for (let t = floor(from.getTime()) + MINUTE; t <= to.getTime(); t += MINUTE) {
    const at = new Date(t);
    out.set(dhakaTime(at), dhakaDate(at));
  }
  return out;
}

/**
 * `notifications.daily-reminder-sweep` (FR-NOT-02): queues one `daily_reminder` for every user whose reminder time
 * fell in `(lastRun, now]` (Asia/Dhaka), unless the reminder or its kind is switched off or the user already
 * logged something that day. Quiet hours never drop it: the time is the user's own choice and the notifier sends
 * it silently inside quiet hours (FR-NOTIF-05). Safe to run twice: the dedupe key is per user and day.
 */
export async function runDailyReminderSweep(deps: ReminderDeps): Promise<{ queued: string[] }> {
  const now = deps.clock();
  const last = await reminderRepo.lastRunAt(deps.db, DAILY_REMINDER_SWEEP);
  const floor = now.getTime() - MAX_CATCH_UP_MS;
  const from = new Date(Math.max(last?.getTime() ?? now.getTime() - INTERVAL_MS, floor));
  const window = minutesInWindow(from, now);
  const ports = deps.ports();
  const queued: string[] = [];

  const consider = async (userId: string, kinds: Record<string, unknown>, date: string) => {
    if (kinds.daily_reminder === false) return;
    if (await ports.hasLoggedToday(userId, date)) return;
    const dedupeKey = `daily:${userId}:${date}`;
    await deps.enqueue(
      DELIVER_REMINDER,
      { userId, kind: "daily_reminder", params: {}, data: { date }, dedupeKey },
      { singletonKey: dedupeKey },
    );
    queued.push(userId);
  };

  // Users who saved preferences: their own time and switches.
  for (const row of await reminderRepo.enabledAt(deps.db, [...window.keys()])) {
    const date = window.get(row.time);
    if (date) await consider(row.userId, row.kinds, date);
  }

  // Everyone else has the defaults (on, 21:00): every family member without a preferences row.
  const defaultDate = window.get(DEFAULT_TIME);
  if (defaultDate) {
    let after: string | null = null;
    for (;;) {
      const page = await deps.listMemberUserIds(after, PAGE);
      if (page.length === 0) break;
      const custom = await reminderRepo.withPreferences(deps.db, page);
      for (const userId of page) if (!custom.has(userId)) await consider(userId, {}, defaultDate);
      if (page.length < PAGE) break;
      after = page[page.length - 1] ?? null;
    }
  }

  await reminderRepo.setLastRunAt(deps.db, DAILY_REMINDER_SWEEP, now);
  return { queued };
}
