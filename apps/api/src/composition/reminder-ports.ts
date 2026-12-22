import type { ModuleContext } from "../platform/module.js";

/**
 * Hands `ledger.hasLoggedToday` and `recurring.listDueReminders` to the notifications reminder jobs (T-NOTIF-08,
 * FR-NOT-02, FR-NOT-03). Notifications may depend only on identity and families (SRS §3.3), so the join lives here.
 */
export function bindReminderPorts(ctx: ModuleContext) {
  const { notifications, ledger, recurring } = ctx.facades;
  if (!notifications) return;
  notifications.bindReminderPorts({
    ...(ledger ? { hasLoggedToday: (userId: string, date: string) => ledger.hasLoggedToday(userId, date) } : {}),
    ...(recurring ? { listDueReminders: (date: string) => recurring.listDueReminders(date) } : {}),
  });
}

/** Hands `notifications.purgeInbox` to the privacy retention job (T-PRIV-05); privacy may not depend on notifications. */
export function bindRetentionPorts(ctx: ModuleContext) {
  const { privacy, notifications } = ctx.facades;
  if (!privacy || !notifications) return;
  privacy.bindInboxPurge((before) => notifications.purgeInbox(before));
}
