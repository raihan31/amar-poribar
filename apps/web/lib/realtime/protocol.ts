import { z } from "zod";

/**
 * WebSocket frames of SRS §5.4 (`GET /v1/ws`). Envelope `{ t, id, ts, ...payload }`.
 *
 * Frames that carry a whole object (`msg`, `inbox`, `shopping.item`) put it under one key
 * (`message`, `item`) so its own `id` never collides with the envelope `id`.
 */

const envelope = { id: z.string().optional(), ts: z.string().optional() };
const loose = <L extends string, T extends z.ZodRawShape>(t: L, shape: T) =>
  z.looseObject({ t: z.literal(t), ...envelope }).extend(shape);

export const messageSchema = z.looseObject({
  id: z.string(),
  conversationId: z.string(),
  senderId: z.string(),
  kind: z.string().optional(),
  body: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  deletedAt: z.string().nullable().optional(),
});
export type RealtimeMessage = z.infer<typeof messageSchema>;

export const inboxItemSchema = z.looseObject({ id: z.string(), kind: z.string().optional() });
export type RealtimeInboxItem = z.infer<typeof inboxItemSchema>;

export const shoppingItemSchema = z.looseObject({
  id: z.string(),
  listId: z.string().optional(),
  updatedAt: z.string().optional(),
  deletedAt: z.string().nullable().optional(),
});
export type RealtimeShoppingItem = z.infer<typeof shoppingItemSchema>;

export const CALL_TYPES = [
  "call.invite",
  "call.cancel",
  "call.accepted",
  "call.rejected",
  "call.offer",
  "call.answer",
  "call.ice",
  "call.end",
] as const;
export type CallType = (typeof CALL_TYPES)[number];

/** Signalling payloads are opaque here; T-WEB-35 owns their meaning. */
const callFrame = z.looseObject({ t: z.enum(CALL_TYPES), ...envelope, callId: z.string() });
export type CallFrame = z.infer<typeof callFrame>;

export const serverFrameSchema = z.discriminatedUnion("t", [
  loose("nudge", {
    nudgeId: z.string(),
    // SRS §5.4 names `from`; T-COMM-09 sends `{ id, name }`, so accept a bare user id too.
    from: z.union([z.string(), z.looseObject({ id: z.string(), name: z.string().nullable().optional() })]),
    phraseId: z.string(),
    phrase: z.string(),
    intensity: z.enum(["soft", "medium", "strong"]),
    /** Recipient's quiet hours are on (FR-NUDGE-06): no vibration, no speech. */
    quiet: z.boolean().optional(),
  }),
  loose("nudge.state", {
    nudgeId: z.string(),
    state: z.enum(["delivered", "seen", "replied"]),
    reply: z.string().optional(),
  }),
  loose("msg", { message: messageSchema }),
  loose("msg.receipt", { conversationId: z.string(), userId: z.string(), upTo: z.string() }),
  loose("msg.deleted", { messageId: z.string(), conversationId: z.string().optional() }),
  loose("presence", { userId: z.string(), online: z.boolean() }),
  loose("typing", { conversationId: z.string(), userId: z.string() }),
  loose("inbox", { item: inboxItemSchema }),
  loose("shopping.item", { item: shoppingItemSchema }),
  callFrame,
  loose("ack", { id: z.string() }),
  loose("err", { code: z.string(), message: z.string().optional() }),
  loose("pong", {}),
]);
export type ServerFrame = z.infer<typeof serverFrameSchema>;
export type ServerFrameType = ServerFrame["t"];
/** The frame for one type; every `call.*` type maps to the shared signalling frame. */
export type FrameOf<T extends ServerFrameType> = T extends CallType
  ? CallFrame & { t: T }
  : Extract<ServerFrame, { t: T }>;

export const clientFrameSchema = z.discriminatedUnion("t", [
  loose("auth", { token: z.string(), deviceId: z.string(), familyId: z.string() }),
  loose("auth.refresh", { token: z.string() }),
  loose("ping", {}),
  loose("typing", { conversationId: z.string() }),
  loose("msg.read", { conversationId: z.string(), upTo: z.string() }),
  loose("presence.hide", { hidden: z.boolean() }),
  callFrame,
]);
export type ClientFrame = z.infer<typeof clientFrameSchema>;

/** Parses one text frame. Unknown types and malformed frames return null (SRS §5.4: ignored). */
export function parseServerFrame(raw: unknown): ServerFrame | null {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const r = serverFrameSchema.safeParse(data);
  return r.success ? r.data : null;
}
