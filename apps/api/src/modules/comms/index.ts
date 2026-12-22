import type { FastifyInstance } from "fastify";
import { registerProcessing, RETENTION_TEXT } from "../../platform/processing-registry.js";
import { VOICE_MAX_BYTES, VOICE_MAX_MS, type Config } from "../../platform/config.js";
import type { ModuleContext, ModuleDefinition } from "../../platform/module.js";
import { MAX_GET_EXPIRES_SECONDS, MAX_PUT_EXPIRES_SECONDS } from "../../platform/storage/storage.js";
import type { FamiliesFacade } from "../families/index.js";
import { notify } from "../notifications/index.js";
import { createAuthz } from "./app/authz.js";
import { BACKFILL_JOB, backfillPending } from "./app/backfill.js";
import { registerBudgetCardHandler } from "./app/budget-nudge.js";
import { publishSystemMessage, registerCardHandlers, type CardDeps, type SystemCard } from "./app/cards.js";
import { createCommsGuard, type AssertFamilyWritable } from "./app/guards.js";
import { registerMembershipHandlers } from "./app/membership-handlers.js";
import type { MessageDeps } from "./app/messages.js";
import type { NudgeStateDeps } from "./app/nudge-states.js";
import { getPhrase, type Phrase } from "./app/phrases.js";
import { bindReceiptFrames, recordMessageDelivery, type ReceiptDeps } from "./app/receipts.js";
import {
  DEFAULT_MEDIA_FAMILY_BYTES_ALARM,
  listMediaAlarms,
  purgeCallLog,
  runMediaRetention,
  type FamilyMediaAlarm,
} from "./app/media-retention.js";
import { getCommsCounts, type CommsCounts } from "./app/staff-counts.js";
import { bindPresenceFrames, createPresence, type PresenceService } from "./app/presence.js";
import { eraseUser, exportUserData, registerCommsPrivacyHooks } from "./app/privacy-hooks.js";
import { bindCallFrames } from "./app/calls.js";
import { createCallRing } from "./app/call-ring.js";
import { callRoutes } from "./http/call-routes.js";
import { callsRepo } from "./infra/calls.repo.js";
import { registerWsHandlers } from "./app/ws-handlers.js";
import { mediaRoutes } from "./http/media-routes.js";
import { messageRoutes } from "./http/message-routes.js";
import { nudgeRoutes } from "./http/nudge-routes.js";
import { nudgeStateRoutes } from "./http/nudge-state-routes.js";
import { phraseRoutes } from "./http/phrase-routes.js";
import { presenceRoutes } from "./http/presence-routes.js";
import { rtcRoutes } from "./http/rtc-routes.js";
import { receiptRoutes } from "./http/receipt-routes.js";
import { commsRoutes } from "./http/routes.js";
import { voiceNoteRoutes } from "./http/voice-note-routes.js";
import {
  backfillConversationsJob,
  callRetentionJob,
  mediaOrphansJob,
  mediaRetentionJob,
  registerMessageMediaCleanup,
} from "./jobs.js";
export * from "./events.js";

export type { Phrase, SystemCard };

export type { CommsCounts, FamilyMediaAlarm };

/** Public surface of the comms module. Other modules may import only this file (SRS R1). */
export interface CommsFacade {
  readonly name: "comms";
  /** Retention sweep (FR-PRIV-06): expired media, and call records ended before `callLogBefore`. Returns counts. */
  purgeExpired(now: Date, callLogBefore: Date): Promise<{ media: number; calls: number }>;
  /** A buzz phrase by id (active or not), null when unknown (FR-NUDGE-01). */
  getPhrase(id: string): Promise<Phrase | null>;
  /** Posts a system card into the family group, or an explicitly supplied direct conversation. */
  publishSystemMessage(familyId: string, card: SystemCard): Promise<void>;
  publishSystemMessage(familyId: string, conversationKind: "group" | "direct", card: SystemCard): Promise<void>;
  /** True while the user rings or is joined in an unfinished call (busy detection).  */
  hasLiveCall(userId: string): Promise<boolean>;
  /** The user's own messages and nudges for a data export. */
  exportUserData(userId: string): ReturnType<typeof exportUserData>;
  /** Erases the user's comms data. */
  eraseUser(userId: string): Promise<void>;
  /** @staff-safe Counts only, never message content. */
  getCommsCounts(familyId: string): Promise<CommsCounts>;
  /** @staff-safe Families whose ready media bytes exceed MEDIA_FAMILY_BYTES_ALARM (system health, NFR-13). */
  getMediaAlarms(): Promise<FamilyMediaAlarm[]>;
}

declare module "../../platform/module.js" {
  interface Facades {
    comms: CommsFacade;
  }
}

/** Presence reads families and notifications preferences through their facades only. */
function createPresenceFor(ctx: ModuleContext): PresenceService {
  const families = ctx.facades.families;
  const notifications = ctx.facades.notifications;
  if (!families || !notifications) throw new Error("comms: families and notifications must be registered first");
  return createPresence({
    db: ctx.db,
    ...(ctx.realtime ? { hub: ctx.realtime } : {}),
    clock: ctx.clock,
    ports: {
      listFamilyIds: async (userId) => (await families.listMemberships(userId)).map((m) => m.id),
      listMemberIds: (familyId) => families.listMemberIds(familyId),
      isHidden: async (userId) => (await notifications.getPreferences(ctx, userId)).hidePresence,
      setHidden: (userId, hidden) => notifications.setHidePresence(ctx, userId, hidden),
      isQuietNow: (userId) => notifications.isQuietNow(ctx, userId),
    },
    onError: (err) => ctx.logger.warn({ err: String(err) }, "comms: presence update failed"),
  });
}

/** `POST /v1/families/:familyId/nudges` wired to families, identity and notifications (T-COMM-09). */
function registerNudgeRoutes(
  app: FastifyInstance,
  ctx: ModuleContext,
  families: FamiliesFacade,
  assertFamilyWritable: AssertFamilyWritable,
): void {
  const identity = ctx.facades.identity;
  const notifications = ctx.facades.notifications;
  if (!identity || !notifications) throw new Error("comms: identity and notifications must be registered first");
  const stateDeps = {
    db: ctx.db,
    bus: ctx.bus,
    clock: ctx.clock,
    hub: ctx.realtime,
    getSenderName: async (userId) => (await families.getUserLabels([userId])).get(userId) ?? "",
    notify: (input) => notifications.notify(ctx, input),
    onError: (err, what) => ctx.logger.warn({ err }, `comms: ${what} failed`),
  } satisfies NudgeStateDeps;
  nudgeStateRoutes(app, stateDeps);
  nudgeRoutes(app, {
    ...stateDeps,
    limiter: ctx.limiter,
    assertFamilyWritable,
    getPhrase: (id) => getPhrase(ctx.db, id),
    getMemberIds: async (familyId) => new Set((await families.getMemberRoles(familyId)).keys()),
    getLocales: async (userIds) => {
      const users = await identity.getUsers(userIds);
      return new Map(userIds.map((id) => [id, users.get(id)?.locale === "en" ? "en" : "bn"]));
    },
    isQuietNow: (userId) => notifications.isQuietNow(ctx, userId),
  });
}

export const commsModule: ModuleDefinition<CommsFacade> = {
  name: "comms",
  dependsOn: ["families", "identity", "notifications"],
  register(app, ctx) {
    const families = ctx.facades.families;
    const identity = ctx.facades.identity;
    if (!families || !identity) throw new Error("comms: families and identity must be registered first");
    const authz = createAuthz({ db: ctx.db, families });
    const assertFamilyWritable = createCommsGuard(families);
    const receipts: ReceiptDeps = {
      db: ctx.db,
      authz,
      families,
      clock: ctx.clock,
      hub: ctx.realtime,
      onError: (err) => ctx.logger.warn({ err }, "comms: could not deliver message update"),
    };
    receiptRoutes(app, { ...receipts, bus: ctx.bus, assertFamilyWritable });
    registerMessageMediaCleanup(ctx);
    const retention = { db: ctx.db, storage: ctx.storage, clock: ctx.clock };
    ctx.jobs.register(mediaRetentionJob(retention));
    ctx.jobs.register(mediaOrphansJob(retention));
    ctx.jobs.register(callRetentionJob({ db: ctx.db, clock: ctx.clock }));
    // Ring timeout, missed calls and the incoming-call push (T-COMM-18).
    const ring = createCallRing({
      db: ctx.db,
      bus: ctx.bus,
      clock: ctx.clock,
      hub: ctx.realtime,
      jobs: ctx.jobs,
      notify: (input) => notify(ctx, input),
      getUserName: async (userId) => (await families.getUserLabels([userId])).get(userId) ?? "",
      onError: (err, what) => ctx.logger.warn({ err: String(err) }, `comms: ${what} failed`),
    });
    ctx.jobs.register(ring.job);
    callRoutes(app, { ring });
    registerCommsPrivacyHooks(ctx, ctx.privacyHooks);
    // Presence and typing (T-COMM-12).
    const presence = createPresenceFor(ctx);
    app.addHook("onClose", async () => presence.stop());
    // No hub without a database connection (unit tests, OpenAPI build) or on a worker.
    let hasLiveCall = (userId: string) => callsRepo.findLiveCallId(ctx.db, userId).then((id) => id !== null);
    if (ctx.realtime) {
      ctx.bus.onInProcess("notifications.PresencePreferenceChanged.v1", (_, payload) => {
        const { userId } = payload as { userId: string };
        void presence.refreshVisibility(userId);
      });
      const router = registerWsHandlers({
        db: ctx.db,
        hub: ctx.realtime,
        authz,
        assertFamilyWritable,
        typingGate: (userId, conversationId) => presence.allowTyping(userId, conversationId),
      });
      bindPresenceFrames(router, presence);
      bindReceiptFrames(router, receipts);
      // Call signalling and state machine (T-COMM-17).
      const calls = bindCallFrames(router, {
        db: ctx.db,
        bus: ctx.bus,
        clock: ctx.clock,
        hub: ctx.realtime,
        authz,
        groupCallsEnabled: () => ctx.flags.isOn("comms_group_calls"),
        onRinging: (info) => ring.onRinging(info),
        logger: ctx.logger,
        onError: (err, what) => ctx.logger.warn({ err: String(err) }, `comms: ${what} failed`),
      });
      hasLiveCall = (userId) => calls.hasLiveCall(userId);
      app.addHook("onClose", async () => calls.stop());
      ctx.realtime.onDelivery("msg", (session, frame) => recordMessageDelivery(receipts, session, frame));
    }
    presenceRoutes(app, { authz, presence });
    // ICE servers with expiring TURN credentials (T-COMM-16).
    rtcRoutes(app, {
      flags: ctx.flags,
      limiter: ctx.limiter,
      clock: ctx.clock,
      turn: {
        urls: (ctx.config as Partial<Config> | undefined)?.turnUrls ?? [],
        secret: (ctx.config as Partial<Config> | undefined)?.turnSecret,
        ttlSeconds: (ctx.config as Partial<Config> | undefined)?.turnTtlSeconds ?? 3600,
      },
    });
    commsRoutes(app, { db: ctx.db, families, clock: ctx.clock, assertFamilyWritable });
    phraseRoutes(app, { db: ctx.db });
    // Buzz send (T-COMM-09).
    registerNudgeRoutes(app, ctx, families, assertFamilyWritable);
    const messages = {
      db: ctx.db,
      authz,
      families,
      assertFamilyWritable,
      bus: ctx.bus,
      limiter: ctx.limiter,
      clock: ctx.clock,
      ...(ctx.realtime ? { hub: ctx.realtime } : {}),
      notify: (input) => notify(ctx, input),
      onError: (err) => ctx.logger.warn({ err: String(err) }, "comms: message delivery failed"),
    } satisfies MessageDeps;
    messageRoutes(app, messages);
    const config = ctx.config as Partial<Config> | undefined;
    mediaRoutes(app, {
      db: ctx.db,
      authz,
      storage: ctx.storage,
      clock: ctx.clock,
      expiresSeconds: config?.mediaDownloadTtlSeconds ?? MAX_GET_EXPIRES_SECONDS,
    });
    voiceNoteRoutes(app, {
      ...messages,
      storage: ctx.storage,
      identity,
      limits: {
        maxBytes: config?.mediaVoiceMaxBytes ?? VOICE_MAX_BYTES,
        maxMs: config?.mediaVoiceMaxMs ?? VOICE_MAX_MS,
        expiresSeconds: config?.mediaUploadTtlSeconds ?? MAX_PUT_EXPIRES_SECONDS,
      },
    });

    const cards: CardDeps = {
      db: ctx.db,
      families,
      lockPublicExpenseForChat: async (tx, familyId, transactionId) =>
        (await ctx.facades.ledger?.lockPublicExpenseForChat(tx, familyId, transactionId)) ?? null,
      bus: ctx.bus,
      clock: ctx.clock,
      ...(ctx.realtime ? { hub: ctx.realtime } : {}),
      onError: (err: unknown) => ctx.logger.warn({ err }, "comms: system card delivery failed"),
    };
    registerCardHandlers(cards);
    registerBudgetCardHandler(cards);

    // T-COMM-03: conversation membership follows family membership; legacy families are backfilled once.
    registerMembershipHandlers({ bus: ctx.bus, db: ctx.db, families, clock: ctx.clock });
    ctx.jobs.register(backfillConversationsJob({ db: ctx.db, families, clock: ctx.clock }));
    if (ctx.realtime) {
      // Only an API instance with a database enqueues it (never unit tests or the OpenAPI build).
      app.addHook("onReady", async () => {
        // This hook runs before the app-level one that starts the queue; `start` is idempotent.
        await ctx.jobs.start();
        try {
          if (!(await backfillPending(ctx.db))) return;
          await ctx.jobs.send(BACKFILL_JOB, {}, { singletonKey: BACKFILL_JOB });
        } catch (err) {
          ctx.logger.error({ err: String(err) }, "comms: could not enqueue the conversation backfill");
        }
      });
    }
    return {
      name: "comms",
      getPhrase: (id) => getPhrase(ctx.db, id),
      publishSystemMessage: (familyId, cardOrKind: SystemCard | "group" | "direct", card?: SystemCard) => {
        if (typeof cardOrKind !== "string") return publishSystemMessage(cards, familyId, "group", cardOrKind);
        if (!card) throw new Error("A system card is required");
        return publishSystemMessage(cards, familyId, cardOrKind, card);
      },
      hasLiveCall: (userId) => hasLiveCall(userId),
      exportUserData: (userId) => exportUserData(ctx.db, userId),
      eraseUser: async (userId) => {
        await eraseUser(ctx, userId);
      },
      getCommsCounts: (familyId) => getCommsCounts(ctx.db, familyId, ctx.clock()),
      purgeExpired: async (now, callLogBefore) => ({
        media: await runMediaRetention({ ...retention, clock: () => now }),
        calls: await purgeCallLog(ctx.db, callLogBefore),
      }),
      getMediaAlarms: () => listMediaAlarms(ctx.db, config?.mediaFamilyBytesAlarm ?? DEFAULT_MEDIA_FAMILY_BYTES_ALARM),
    };
  },
};

registerProcessing({
  module: "comms",
  dataTypes: ["chat messages", "call logs", "voice notes"],
  purpose: "Family chat and calls",
  legalBasis: "Contract",
  retention: `${RETENTION_TEXT.callLog} for call logs, ${RETENTION_TEXT.media} for media`,
  processors: ["storage", "hosting"],
  crossBorder: false,
});
