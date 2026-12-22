import { z } from "zod";
import { NUDGE_INTENSITIES, WsMessageSchema } from "../ws.js";

// ----- buzz (T-COMM-09) -----

/** Where a buzz comes from: the Buzz screen, or the "tell someone" button of a budget alert (FR-BUD-06). */
export const NUDGE_SOURCES = ["manual", "budget_alert"] as const;
export type NudgeSource = (typeof NUDGE_SOURCES)[number];

/** Delivery states of a buzz (FR-NUDGE-04). */
export const NUDGE_STATES = ["sent", "delivered", "seen", "replied"] as const;
export type NudgeState = (typeof NUDGE_STATES)[number];

/** A buzz goes to at most six members at once. */
export const MAX_NUDGE_RECIPIENTS = 6;

/** `POST /v1/families/:familyId/nudges` body (FR-NUDGE-01). */
export const SendNudgeSchema = z.object({
  recipientIds: z.array(z.uuid()).min(1).max(MAX_NUDGE_RECIPIENTS),
  phraseId: z.string().min(1).max(64),
  intensity: z.enum(NUDGE_INTENSITIES).default("medium"),
  source: z.enum(NUDGE_SOURCES).default("manual"),
  sourceRef: z.string().max(200).nullable().optional(),
});
export type SendNudgeInput = z.input<typeof SendNudgeSchema>;
export type SendNudge = z.output<typeof SendNudgeSchema>;

/** One recipient's buzz in the send response; `quietNow` lets the sender show "চুপ সময়, পরে দেখবেন" (FR-NUDGE-06). */
export const SentNudgeSchema = z.object({
  nudgeId: z.uuid(),
  recipientId: z.uuid(),
  state: z.enum(NUDGE_STATES),
  quietNow: z.boolean(),
});
export type SentNudge = z.infer<typeof SentNudgeSchema>;

/** `201` response of `POST /v1/families/:familyId/nudges`. */
export const SendNudgeResponseSchema = z.object({ items: z.array(SentNudgeSchema) });
export type SendNudgeResponse = z.infer<typeof SendNudgeResponseSchema>;

export const NUDGE_REPLIES = ["coming", "later", "call"] as const;
export type NudgeReply = (typeof NUDGE_REPLIES)[number];

export const NudgeReplySchema = z.object({ reply: z.enum(NUDGE_REPLIES) });
export const NudgeStateResponseSchema = z.object({
  id: z.uuid(),
  state: z.enum(NUDGE_STATES),
  reply: z.enum(NUDGE_REPLIES).nullable(),
  startCall: z.literal(true).optional(),
});
export type NudgeStateResponse = z.infer<typeof NudgeStateResponseSchema>;

// ----- messages (T-COMM-05) -----

export const SendMessageSchema = z.object({
  id: z.uuid(),
  body: z
    .string()
    .trim()
    .min(1)
    .refine((body) => Array.from(body).length <= 2_000, "A message can contain at most 2,000 characters")
    .refine((body) => !body.includes("\0"), "A message cannot contain a null character")
    .meta({ maxLength: 2_000 }),
});
export type SendMessage = z.infer<typeof SendMessageSchema>;

export const MessageSchema = WsMessageSchema;
export type Message = z.infer<typeof MessageSchema>;

export const MessageListQuerySchema = z.object({
  cursor: z.preprocess((value) => (value === "" ? undefined : value), z.uuid().optional()),
  limit: z.coerce.number().int().min(1).max(50).default(50),
});

export const MessagePageSchema = z.object({
  items: z.array(MessageSchema),
  nextCursor: z.uuid().nullable(),
});
export type MessagePage = z.infer<typeof MessagePageSchema>;

export const OpenDirectConversationSchema = z.object({ withUserId: z.uuid() });

export const ConversationSchema = z.object({
  id: z.uuid(),
  familyId: z.uuid(),
  kind: z.enum(["group", "direct"]),
  title: z.string().nullable(),
  last: z
    .object({
      id: z.uuid(),
      kind: z.enum(["text", "voice", "video", "system"]),
      preview: z.string(),
      senderId: z.uuid().nullable(),
      createdAt: z.iso.datetime(),
    })
    .nullable(),
  unread: z.int().nonnegative(),
  members: z.array(z.object({ userId: z.uuid(), displayName: z.string() })),
});
export type Conversation = z.infer<typeof ConversationSchema>;

export const ConversationListSchema = z.object({
  totalUnread: z.int().nonnegative(),
  items: z.array(ConversationSchema),
});
export type ConversationList = z.infer<typeof ConversationListSchema>;

export const VoiceNotePresignSchema = z.object({
  clientId: z.uuid(),
  durationMs: z.int().positive(),
  bytes: z.int().positive(),
  mime: z.string(),
});
export type VoiceNotePresign = z.infer<typeof VoiceNotePresignSchema>;

export const VoiceNoteConfirmSchema = z.object({ clientId: z.uuid() });

export const VoiceNoteUploadSchema = z.object({
  mediaId: z.uuid(),
  upload: z.object({
    url: z.string(),
    method: z.literal("PUT"),
    headers: z.record(z.string(), z.string()),
    expiresAt: z.iso.datetime(),
  }),
});
export type VoiceNoteUpload = z.infer<typeof VoiceNoteUploadSchema>;

export const MediaDownloadSchema = z.object({
  url: z.string(),
  expiresAt: z.iso.datetime(),
  contentType: z.string(),
  bytes: z.int().nonnegative(),
  durationMs: z.int().nonnegative().nullable(),
});
export type MediaDownload = z.infer<typeof MediaDownloadSchema>;
