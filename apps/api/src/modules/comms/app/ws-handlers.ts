import {
  CALL_FRAME_TYPES,
  WsCallFrameSchema,
  WsMsgReadFrameSchema,
  WsPresenceHideFrameSchema,
  WsTypingClientFrameSchema,
  type WsClientFrameType,
} from "@amar-poribar/shared";
import type { z } from "zod";
import type { Db } from "../../../platform/db.js";
import { HttpError } from "../../../platform/errors.js";
import {
  FrameError,
  type ClientIdentity,
  type Frame,
  type FrameHandler,
  type FrameInput,
} from "../../../platform/realtime/protocol.js";
import { conversationsRepo } from "../infra/conversations.repo.js";
import type { CommsAuthz, ConversationRef } from "./authz.js";
import type { AssertFamilyWritable } from "./guards.js";

/** The part of the platform hub comms uses (the real `Hub` satisfies it). */
export interface CommsHub {
  subscribe(type: string, handler: FrameHandler): void;
  sendToUser(userId: string, frame: FrameInput): Promise<unknown>;
}

/** What a frame implementation receives after validation and authorisation. */
export interface FrameContext<F> {
  session: ClientIdentity;
  frame: F;
  /** Set for frames that name a conversation: the user is a current member and it is in the session's family. */
  conversation?: ConversationRef;
}

export type FrameImpl<F> = (c: FrameContext<F>) => Promise<void> | void;

interface Route {
  schema: z.ZodType;
  /** Frames carrying `conversationId` are checked against conversation membership too. */
  conversation: boolean;
  impl?: FrameImpl<never>;
}

export interface CommsWsRouter {
  /** Binds the implementation of a client frame; later tasks (read receipts, presence, calls) call this. */
  handle<T extends WsClientFrameType>(type: T, impl: FrameImpl<FrameOf<T>>): void;
}

type FrameOf<T extends WsClientFrameType> = T extends "typing"
  ? z.infer<typeof WsTypingClientFrameSchema>
  : T extends "msg.read"
    ? z.infer<typeof WsMsgReadFrameSchema>
    : T extends "presence.hide"
      ? z.infer<typeof WsPresenceHideFrameSchema>
      : z.infer<typeof WsCallFrameSchema>;

export interface WsHandlersDeps {
  db: Db;
  hub: CommsHub;
  authz: CommsAuthz;
  assertFamilyWritable?: AssertFamilyWritable;
  /** A false result drops a private or rate-limited typing frame silently. */
  typingGate?: (userId: string, conversationId: string) => Promise<boolean>;
}

/**
 * Registers every client frame comms owns (SRS §5.4). Each frame is validated (`invalid`), then the sender's
 * family membership is re-checked at that moment (`forbidden`), then, for frames naming a conversation,
 * conversation membership (`not_found`). Success is acknowledged by the hub; failures answer `err`.
 * Frames whose implementation has not been bound yet answer `invalid`.
 */
export function registerWsHandlers({
  db,
  hub,
  authz,
  assertFamilyWritable,
  typingGate,
}: WsHandlersDeps): CommsWsRouter {
  const routes = new Map<WsClientFrameType, Route>([
    ["typing", { schema: WsTypingClientFrameSchema, conversation: true }],
    ["msg.read", { schema: WsMsgReadFrameSchema, conversation: true }],
    ["presence.hide", { schema: WsPresenceHideFrameSchema, conversation: false }],
    ...CALL_FRAME_TYPES.map((t): [WsClientFrameType, Route] => [t, { schema: WsCallFrameSchema, conversation: false }]),
  ]);

  for (const [type, route] of routes) {
    hub.subscribe(type, async (session, raw) => {
      const frame = parse(route.schema, raw);
      await authorise(() => authz.assertFamilyMember(session.familyId, session.userId), "forbidden");
      let conversation: ConversationRef | undefined;
      if (route.conversation) {
        const conversationId = (frame as { conversationId: string }).conversationId;
        conversation = await authorise(
          () => authz.assertConversationMember(conversationId, session.userId),
          "not_found",
        );
        // A socket speaks for one family; a conversation of another family is not visible on it.
        if (conversation.familyId !== session.familyId) throw new FrameError("not_found");
      }
      if (type === "call.invite" && assertFamilyWritable) {
        try {
          await assertFamilyWritable(session.familyId);
        } catch (error) {
          if (error instanceof HttpError && error.code === "family_suspended") {
            throw new FrameError(error.code);
          }
          throw error;
        }
      }
      if (!route.impl) throw new FrameError("invalid");
      await (route.impl as FrameImpl<unknown>)({ session, frame, ...(conversation ? { conversation } : {}) });
    });
  }

  const router: CommsWsRouter = {
    handle(type, impl) {
      const route = routes.get(type);
      if (!route) throw new Error(`comms: unknown frame type ${type}`);
      route.impl = impl;
    },
  };

  // Typing indicator (screen Chat): relayed to the other current members, never stored.
  router.handle("typing", async ({ session, conversation }) => {
    if (typingGate && !(await typingGate(session.userId, conversation!.id))) return;
    const members = await conversationsRepo.listCurrentMemberIds(db, conversation!.id);
    await Promise.all(
      members
        .filter((userId) => userId !== session.userId)
        .map((userId) =>
          hub.sendToUser(userId, { t: "typing", conversationId: conversation!.id, userId: session.userId }),
        ),
    );
  });

  return router;
}

function parse(schema: z.ZodType, frame: Frame): unknown {
  const r = schema.safeParse(frame);
  if (!r.success) throw new FrameError("invalid");
  return r.data;
}

/** Runs an authorisation check, turning its 404 into the frame error code for this step. */
async function authorise<T>(check: () => Promise<T>, code: "forbidden" | "not_found"): Promise<T> {
  try {
    return await check();
  } catch (e) {
    if (e instanceof HttpError && (e.status === 404 || e.status === 403)) throw new FrameError(code);
    throw e;
  }
}
