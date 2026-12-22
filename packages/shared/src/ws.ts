import { z } from "zod";
import { ShoppingItemSchema } from "./schemas/shopping.js";

/**
 * WebSocket frames of `GET /v1/ws` (SRS §5.4). The API validates client frames with these schemas;
 * web and admin import the types. Every frame is `{ t, id, ts, ...payload }`.
 */

const Uuid = z.uuid();
const Iso = z.string();

/** Fields every frame carries. */
export const WsEnvelopeSchema = z.object({ t: z.string(), id: z.string(), ts: Iso });
export type WsEnvelope = z.infer<typeof WsEnvelopeSchema>;

const frame = <T extends string, S extends z.ZodRawShape>(t: T, shape: S) =>
  WsEnvelopeSchema.extend({ t: z.literal(t), ...shape });

// ----- connection (both directions) -----

export const WsAuthFrameSchema = frame("auth", { token: z.string(), deviceId: z.string(), familyId: Uuid });
export const WsAuthRefreshFrameSchema = frame("auth.refresh", { token: z.string() });
export const WsPingFrameSchema = frame("ping", {});
export const WsPongFrameSchema = frame("pong", {});

/** Every state-changing client frame is answered with `ack` or `err`, echoing the client's `id`. */
export const WsAckFrameSchema = frame("ack", {});
export const WS_ERROR_CODES = [
  "forbidden",
  "not_found",
  "invalid",
  "rate_limited",
  "busy",
  "family_suspended",
] as const;
export type WsErrorCode = (typeof WS_ERROR_CODES)[number];
export const WsErrFrameSchema = frame("err", { code: z.enum(WS_ERROR_CODES) });

// ----- server to client -----

export const NUDGE_INTENSITIES = ["soft", "medium", "strong"] as const;
export type NudgeIntensity = (typeof NUDGE_INTENSITIES)[number];

export const WsNudgeFrameSchema = frame("nudge", {
  nudgeId: Uuid,
  /** The sender; `name` is their display name (SRS §5.4 names only `from`). */
  from: z.object({ id: Uuid, name: z.string().nullable() }),
  phraseId: z.string(),
  phrase: z.string(),
  intensity: z.enum(NUDGE_INTENSITIES),
  /** Recipient's quiet hours are on (FR-NUDGE-06): no vibration, no speech. */
  quiet: z.boolean(),
});
export const WsNudgeStateFrameSchema = frame("nudge.state", {
  nudgeId: Uuid,
  state: z.enum(["delivered", "seen", "replied"]),
  reply: z.enum(["coming", "later", "call"]).optional(),
});

export const MESSAGE_KINDS = ["text", "voice", "video", "system"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

/** A chat message as delivered over the socket and returned by REST. */
export const WsMessageSchema = z.object({
  id: Uuid,
  conversationId: Uuid,
  clientId: Uuid,
  senderId: Uuid.nullable(),
  kind: z.enum(MESSAGE_KINDS),
  body: z.string().nullable(),
  mediaId: Uuid.nullable(),
  durationMs: z.number().int().nonnegative().nullable().optional(),
  media: z.object({ id: Uuid, durationMs: z.number().int().nonnegative().nullable() }).nullable().optional(),
  meta: z.record(z.string(), z.unknown()),
  createdAt: Iso,
  deletedAt: Iso.nullable(),
  /** For the sender only, true once a recipient's live socket received the message. */
  delivered: z.boolean().optional(),
  receipts: z.array(z.object({ userId: Uuid, readAt: Iso })).optional(),
});
export type WsMessage = z.infer<typeof WsMessageSchema>;

export const WsMsgFrameSchema = frame("msg", { message: WsMessageSchema });
export const WsMsgReceiptFrameSchema = frame("msg.receipt", { conversationId: Uuid, userId: Uuid, upTo: Uuid });
export const WsMsgDeletedFrameSchema = frame("msg.deleted", { messageId: Uuid, conversationId: Uuid.optional() });
export const WsPresenceFrameSchema = frame("presence", { userId: Uuid, online: z.boolean() });
/** Same type in both directions: the client sends `conversationId`, the server adds `userId`. */
export const WsTypingFrameSchema = frame("typing", { conversationId: Uuid, userId: Uuid });
export const WsInboxFrameSchema = frame("inbox", { item: z.record(z.string(), z.unknown()) });
export const WsShoppingItemFrameSchema = frame("shopping.item", {
  listId: Uuid,
  item: ShoppingItemSchema,
  op: z.enum(["upsert", "delete"]),
});

// ----- client to server -----

export const WsTypingClientFrameSchema = frame("typing", { conversationId: Uuid });
export const WsMsgReadFrameSchema = frame("msg.read", { conversationId: Uuid, upTo: Uuid });
export const WsPresenceHideFrameSchema = frame("presence.hide", { hidden: z.boolean() });

// ----- WebRTC signalling (both directions) -----

export const CALL_FRAME_TYPES = [
  "call.invite",
  "call.accept",
  "call.join",
  "call.reject",
  "call.cancel",
  "call.accepted",
  "call.participant",
  "call.rejected",
  "call.offer",
  "call.answer",
  "call.ice",
  "call.end",
] as const;
export type CallFrameType = (typeof CALL_FRAME_TYPES)[number];

/** Signalling payloads are relayed as-is; `callId` is always present. */
export const WsCallFrameSchema = WsEnvelopeSchema.extend({ t: z.enum(CALL_FRAME_TYPES), callId: Uuid }).loose();

/** Client frames the comms module handles. */
export const WS_CLIENT_FRAME_TYPES = ["typing", "msg.read", "presence.hide", ...CALL_FRAME_TYPES] as const;
export type WsClientFrameType = (typeof WS_CLIENT_FRAME_TYPES)[number];

export type WsAuthFrame = z.infer<typeof WsAuthFrameSchema>;
export type WsAckFrame = z.infer<typeof WsAckFrameSchema>;
export type WsErrFrame = z.infer<typeof WsErrFrameSchema>;
export type WsNudgeFrame = z.infer<typeof WsNudgeFrameSchema>;
export type WsNudgeStateFrame = z.infer<typeof WsNudgeStateFrameSchema>;
export type WsMsgFrame = z.infer<typeof WsMsgFrameSchema>;
export type WsMsgReceiptFrame = z.infer<typeof WsMsgReceiptFrameSchema>;
export type WsMsgDeletedFrame = z.infer<typeof WsMsgDeletedFrameSchema>;
export type WsPresenceFrame = z.infer<typeof WsPresenceFrameSchema>;
export type WsTypingFrame = z.infer<typeof WsTypingFrameSchema>;
export type WsTypingClientFrame = z.infer<typeof WsTypingClientFrameSchema>;
export type WsMsgReadFrame = z.infer<typeof WsMsgReadFrameSchema>;
export type WsPresenceHideFrame = z.infer<typeof WsPresenceHideFrameSchema>;
export type WsCallFrame = z.infer<typeof WsCallFrameSchema>;

/** Every frame the server may send to a client. */
export type WsServerFrame =
  | WsAckFrame
  | WsErrFrame
  | z.infer<typeof WsPongFrameSchema>
  | WsNudgeFrame
  | WsNudgeStateFrame
  | WsMsgFrame
  | WsMsgReceiptFrame
  | WsMsgDeletedFrame
  | WsPresenceFrame
  | WsTypingFrame
  | z.infer<typeof WsInboxFrameSchema>
  | z.infer<typeof WsShoppingItemFrameSchema>
  | WsCallFrame;
