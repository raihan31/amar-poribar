import { registerNotificationsEraseHook } from "./privacy-hooks.js";
import { registerProcessing, RETENTION_TEXT } from "../../platform/processing-registry.js";
import type { InboxKind } from "@amar-poribar/shared";
import type { ModuleContext, ModuleDefinition } from "../../platform/module.js";
import { deliverInvite, registerNotificationHandlers, type HandlerDeps } from "./app/handlers.js";
import { createNotifier, type Notifier, type NotifierIdentity } from "./app/notifier.js";
import type { NotifyInput, NotifyResult, Preferences } from "./app/notify-types.js";
import { isQuietNowFor, readPreferences, updatePreferences } from "./app/preferences.js";
import { UNBOUND_REMINDER_PORTS, type ReminderPorts } from "./app/reminders.js";
import { inboxRoutes } from "./http/inbox-routes.js";
import { preferencesRoutes } from "./http/preferences-routes.js";
import { notificationsRoutes } from "./http/routes.js";
import { testSinkRoutes } from "./http/test-sink-routes.js";
import { createFcmSender } from "./infra/fcm-sender.js";
import { FakePushSender } from "./infra/fake-sender.js";
import type { PushSender } from "./infra/push-sender.js";
import { reminderJobs } from "./jobs.js";
import { getDeliveryHealth, type DeliveryHealth } from "./infra/delivery-health.js";
import { purgeInboxBefore } from "./infra/inbox-repo.js";
export * from "./events.js";

export type { InboxKind };

/** Thrown by facade functions that a later task implements. */
export class NotImplemented extends Error {
  constructor(what: string) {
    super(`not implemented: ${what}`);
    this.name = "NotImplemented";
  }
}

export type { DeliveryChannel, InboxItemDto, NotifyInput, NotifyResult, Preferences } from "./app/notify-types.js";
export type { DueBillReminder, ReminderPorts } from "./app/reminders.js";

/** One notifier per database handle, set in `register`. */
const notifiers = new WeakMap<object, Notifier>();

/**
 * Delivers a notification: socket if the user is connected, else push, and always an inbox row
 * (FR-NOTIF-07). Every module calls this one function so delivery behaves the same everywhere.
 */
export function notify(ctx: ModuleContext, input: NotifyInput): Promise<NotifyResult> {
  const notifier = notifiers.get(ctx.db);
  if (!notifier) return Promise.reject(new NotImplemented("notify (notifications module is not registered)"));
  return notifier.notify(input);
}

/** Reads a user's preferences, with defaults when no row exists. */
export function getPreferences(ctx: ModuleContext, userId: string): Promise<Preferences> {
  return readPreferences(ctx.db, userId);
}

/** True when the user is inside quiet hours now (injected clock, Asia/Dhaka). */
export function isQuietNow(ctx: ModuleContext, userId: string): Promise<boolean> {
  return isQuietNowFor(ctx.db, userId, ctx.clock());
}

/** Sets the user's "hide my presence" switch (FR-PRES-02); used by comms' `presence.hide` frame (T-COMM-12). */
export async function setHidePresence(ctx: ModuleContext, userId: string, hide: boolean): Promise<void> {
  await updatePreferences(ctx.db, userId, { hidePresence: hide });
}

/** Public surface of the notifications module. Other modules may import only this file (SRS R1). */
export type { DeliveryHealth };

export interface NotificationsFacade {
  readonly name: "notifications";
  /** Deletes inbox items created before `before`; returns the count (FR-PRIV-06). */
  purgeInbox(before: Date): Promise<number>;
  /** Per-channel delivery counters for a day range (FR-ADM-10). @staff-safe */
  getDeliveryHealth(range: { from: string; to: string }): Promise<DeliveryHealth>;
  notify: typeof notify;
  getPreferences: typeof getPreferences;
  isQuietNow: typeof isQuietNow;
  setHidePresence: typeof setHidePresence;
  /**
   * Supplies `ledger.hasLoggedToday` and `recurring.listDueReminders` to the reminder jobs (T-NOTIF-08). Called by
   * the composition layer, since notifications may not depend on those modules (SRS §3.3).
   */
  bindReminderPorts(ports: Partial<ReminderPorts>): void;
}

declare module "../../platform/module.js" {
  interface Facades {
    notifications: NotificationsFacade;
  }
}

export const notificationsModule: ModuleDefinition<NotificationsFacade> = {
  name: "notifications",
  dependsOn: ["identity", "families"],
  async register(app, ctx) {
    registerNotificationsEraseHook({ db: ctx.db }, ctx.privacyHooks);
    notificationsRoutes(app);
    preferencesRoutes(app, { db: ctx.db, bus: ctx.bus });
    inboxRoutes(app, { db: ctx.db, clock: ctx.clock });
    // Chosen by PUSH_DRIVER; handed to app/notifier.ts below.
    const cfg = (ctx.config ?? {}) as { pushDriver?: "fcm" | "fake"; fcmCredentialsJson?: string };
    let sender: PushSender;
    if (cfg.pushDriver === "fcm") {
      if (cfg.fcmCredentialsJson) {
        sender = await createFcmSender(cfg.fcmCredentialsJson);
      } else {
        // An explicit PUSH_DRIVER=fcm without credentials is rejected by loadConfig; this is the production default.
        ctx.logger.error("notifications: FCM_CREDENTIALS_JSON is not set; push sending is unavailable");
        sender = { send: () => Promise.reject(new Error("push sender is not configured")) };
      }
    } else {
      const fake = new FakePushSender(ctx.clock);
      testSinkRoutes(app, fake);
      sender = fake;
    }
    const identity = notifierIdentity(ctx);
    const notifier = createNotifier({
      db: ctx.db,
      identity,
      sender,
      getPreferences: (userId) => readPreferences(ctx.db, userId),
      hub: ctx.realtime,
      jobs: ctx.jobs,
      clock: ctx.clock,
      onError: (err, what) => ctx.logger.warn({ err }, `notifications: ${what} failed`),
    });
    ctx.jobs.register(notifier.retryJob);
    notifiers.set(ctx.db, notifier);
    const families = ctx.facades.families;
    if (!families) throw new Error("notifications: families facade is required");
    const handlerDeps: HandlerDeps = {
      notify: (input) => notifier.notify(input),
      getMemberRoles: (familyId) => families.getMemberRoles(familyId),
      getProfile: (userId) => identity.getProfile(userId),
      clock: ctx.clock,
      warn: (msg, details) => ctx.logger.warn(details ?? {}, msg),
    };
    // Other modules' facts become notifications here; no publisher imports this module (T-NOTIF-07).
    registerNotificationHandlers(ctx.bus, handlerDeps);
    // Invite delivery (T-FAM-05): families asks for an inbox item and push through this port, never importing us.
    families.bindInvitePorts({ notify: (a) => deliverInvite(handlerDeps, a) });
    // Reminder jobs (FR-NOT-02, FR-NOT-03): ledger and recurring arrive later through bindReminderPorts.
    let reminderPorts: ReminderPorts = UNBOUND_REMINDER_PORTS;
    const reminders = reminderJobs({
      db: ctx.db,
      clock: ctx.clock,
      ports: () => reminderPorts,
      listMemberUserIds: (after, limit) => families.listMemberUserIds(after, limit),
      getMemberRoles: (familyId) => families.getMemberRoles(familyId),
      enqueue: (name, data, opts) => ctx.jobs.send(name, data, opts),
      warn: (msg, details) => ctx.logger.warn(details ?? {}, msg),
      notify: (input) => notifier.notify(input),
    });
    for (const def of reminders) ctx.jobs.register(def);
    return {
      name: "notifications",
      purgeInbox: (before) => purgeInboxBefore(ctx.db, before),
      getDeliveryHealth: (range) => getDeliveryHealth(ctx.db, range),
      notify,
      getPreferences,
      isQuietNow,
      setHidePresence,
      bindReminderPorts(ports) {
        reminderPorts = { ...reminderPorts, ...ports };
      },
    };
  },
};

/** Push targets come from identity's device directory (`listDeviceTokens`, `removeToken`, T-ID-09). */
function notifierIdentity(ctx: ModuleContext): NotifierIdentity {
  const identity = ctx.facades.identity;
  if (!identity) throw new Error("notifications: identity facade is required");
  return {
    getProfile: (id) => identity.getUser(id),
    listPushTargets: async (ids) => {
      if (ids.length === 0) return [];
      const [tokens, users] = await Promise.all([identity.listDeviceTokens(ids), identity.getUsers(ids)]);
      return tokens.map((t) => ({
        userId: t.userId,
        deviceId: t.deviceId,
        platform: t.platform,
        fcmToken: t.token,
        locale: users.get(t.userId)?.locale ?? "bn",
      }));
    },
    removeDeviceToken: (token) => identity.removeToken(token),
  };
}

registerProcessing({
  module: "notifications",
  dataTypes: ["push tokens", "notification inbox"],
  purpose: "Push and in-app notifications",
  legalBasis: "Contract; consent for push",
  retention: `${RETENTION_TEXT.inbox} for inbox items`,
  processors: ["fcm", "hosting"],
  crossBorder: true,
});
