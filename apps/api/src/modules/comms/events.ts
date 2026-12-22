import { MESSAGE_KINDS, NUDGE_INTENSITIES } from "@amar-poribar/shared";
import { z } from "zod";

/**
 * Events published by the comms module (SRS §3.5). Payloads carry ids and small facts; `preview` is the
 * only user-written text and is cut to a short prefix by the publisher (push notification body).
 */

const Uuid = z.uuid();
const Iso = z.iso.datetime({ offset: true });

export const NudgeSentSchema = z.object({
  nudgeId: Uuid,
  familyId: Uuid,
  senderId: Uuid,
  recipientId: Uuid,
  phraseId: z.string(),
  intensity: z.enum(NUDGE_INTENSITIES),
  createdAt: Iso,
});
export type NudgeSentPayload = z.infer<typeof NudgeSentSchema>;

export const NudgeStateChangedSchema = z.object({
  nudgeId: Uuid,
  state: z.enum(["sent", "delivered", "seen", "replied"]),
  reply: z.enum(["coming", "later", "call"]).optional(),
});
export type NudgeStateChangedPayload = z.infer<typeof NudgeStateChangedSchema>;

export const MessageSentSchema = z.object({
  messageId: Uuid,
  conversationId: Uuid,
  familyId: Uuid,
  senderId: Uuid.nullable(),
  kind: z.enum(MESSAGE_KINDS),
  preview: z.string(),
  createdAt: Iso,
});
export type MessageSentPayload = z.infer<typeof MessageSentSchema>;

export const MessageMediaDeletionRequestedSchema = z.object({ mediaId: Uuid, familyId: Uuid });
export type MessageMediaDeletionRequestedPayload = z.infer<typeof MessageMediaDeletionRequestedSchema>;

export const CallInvitedSchema = z.object({
  callId: Uuid,
  familyId: Uuid,
  initiatorId: Uuid,
  recipientIds: z.array(Uuid),
});
export type CallInvitedPayload = z.infer<typeof CallInvitedSchema>;

export const CALL_OUTCOMES = ["completed", "missed", "declined", "busy", "failed", "cancelled"] as const;
export const CallEndedSchema = z.object({
  callId: Uuid,
  familyId: Uuid,
  outcome: z.enum(CALL_OUTCOMES),
  durationSec: z.number().int().nonnegative(),
});
export type CallEndedPayload = z.infer<typeof CallEndedSchema>;

/** Event name to payload schema, for publishers that validate before writing the outbox. */
export const commsEventSchemas = {
  "comms.NudgeSent.v1": NudgeSentSchema,
  "comms.NudgeStateChanged.v1": NudgeStateChangedSchema,
  "comms.MessageSent.v1": MessageSentSchema,
  "comms.MessageMediaDeletionRequested.v1": MessageMediaDeletionRequestedSchema,
  "comms.CallInvited.v1": CallInvitedSchema,
  "comms.CallEnded.v1": CallEndedSchema,
} as const;

declare module "../../platform/events/types.js" {
  interface EventMap {
    "comms.NudgeSent.v1": NudgeSentPayload;
    "comms.NudgeStateChanged.v1": NudgeStateChangedPayload;
    "comms.MessageSent.v1": MessageSentPayload;
    "comms.MessageMediaDeletionRequested.v1": MessageMediaDeletionRequestedPayload;
    "comms.CallInvited.v1": CallInvitedPayload;
    "comms.CallEnded.v1": CallEndedPayload;
  }
}
