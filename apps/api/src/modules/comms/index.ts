import type { ModuleDefinition } from "../../platform/module.js";
import { NotImplemented, notify } from "../notifications/index.js";
import { createAuthz } from "./app/authz.js";
import { BACKFILL_JOB, backfillPending } from "./app/backfill.js";
import { registerMembershipHandlers } from "./app/membership-handlers.js";
import { getPhrase, type Phrase } from "./app/phrases.js";
import { registerWsHandlers } from "./app/ws-handlers.js";
import { messageRoutes } from "./http/message-routes.js";
import { phraseRoutes } from "./http/phrase-routes.js";
import { commsRoutes } from "./http/routes.js";
import { backfillConversationsJob } from "./jobs.js";
export * from "./events.js";

export type { Phrase };

/** A system card posted into a family conversation (budget alert, member joined, …). */
export interface SystemCard {
  card: string;
  text?: string;
  meta?: Record<string, unknown>;
}

/** Numbers only, for staff screens (DEC-18). */
export interface CommsCounts {
  conversations: number;
  messagesLast30d: number;
  voiceNotesLast30d: number;
  callsLast30d: number;
  mediaBytes: number;
}

/** Public surface of the comms module. Other modules may import only this file (SRS R1). */
export interface CommsFacade {
  readonly name: "comms";
  /** A buzz phrase by id (active or not), null when unknown (FR-NUDGE-01). */
  getPhrase(id: string): Promise<Phrase | null>;
  /** Posts a `kind='system'` message into the family's group (or a direct) conversation. Stub until T-COMM-07. */
  publishSystemMessage(familyId: string, conversationKind: "group" | "direct", card: SystemCard): Promise<void>;
  /** True while the user rings or is joined in an unfinished call (busy detection). Stub until T-COMM-16. */
  hasLiveCall(userId: string): Promise<boolean>;
  /** The user's own messages and nudges for a data export. Stub until T-COMM-20. */
  exportUserData(userId: string): Promise<unknown>;
  /** Erases the user's comms data. Stub until T-COMM-20. */
  eraseUser(userId: string): Promise<void>;
  /** @staff-safe Counts only, never message content. Stub until T-COMM-20. */
  getCommsCounts(familyId: string): Promise<CommsCounts>;
}

declare module "../../platform/module.js" {
  interface Facades {
    comms: CommsFacade;
  }
}

const notYet = (what: string) => () => Promise.reject(new NotImplemented(`comms.${what}`));

export const commsModule: ModuleDefinition<CommsFacade> = {
  name: "comms",
  dependsOn: ["families", "identity", "notifications"],
  register(app, ctx) {
    const families = ctx.facades.families;
    if (!families) throw new Error("comms: families must be registered first");
    const authz = createAuthz({ db: ctx.db, families });
    // No hub without a database connection (unit tests, OpenAPI build) or on a worker.
    if (ctx.realtime) registerWsHandlers({ db: ctx.db, hub: ctx.realtime, authz });
    commsRoutes(app, { db: ctx.db, authz, clock: ctx.clock });
    phraseRoutes(app, { db: ctx.db });
    messageRoutes(app, {
      db: ctx.db,
      authz,
      families,
      bus: ctx.bus,
      limiter: ctx.limiter,
      clock: ctx.clock,
      ...(ctx.realtime ? { hub: ctx.realtime } : {}),
      notify: (input) => notify(ctx, input),
      onError: (err) => ctx.logger.warn({ err: String(err) }, "comms: message delivery failed"),
    });

    // T-COMM-03: conversation membership follows family membership; legacy families are backfilled once.
    registerMembershipHandlers(ctx.bus, { db: ctx.db, families, clock: ctx.clock });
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
      publishSystemMessage: notYet("publishSystemMessage"),
      hasLiveCall: notYet("hasLiveCall"),
      exportUserData: notYet("exportUserData"),
      eraseUser: notYet("eraseUser"),
      getCommsCounts: notYet("getCommsCounts"),
    };
  },
};
