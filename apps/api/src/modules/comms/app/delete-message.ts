import { and, eq, isNull } from "drizzle-orm";
import { conflict, forbidden, notFound } from "../../../platform/errors.js";
import type { EventBus } from "../../../platform/events/bus.js";
import type { FamiliesFacade } from "../../families/index.js";
import { media, messages } from "../schema.js";
import { notifyMembers, type ReceiptDeps } from "./receipts.js";

const DELETE_WINDOW_MS = 24 * 60 * 60 * 1_000;
export const DELETE_MEDIA_JOB = "comms.delete-media";

export interface DeleteMessageDeps extends ReceiptDeps {
  bus: EventBus;
  families: ReceiptDeps["families"] & Pick<FamiliesFacade, "requireRole">;
}

export async function deleteMessage(deps: DeleteMessageDeps, messageId: string, actorId: string): Promise<void> {
  const [ref] = await deps.db
    .select({ conversationId: messages.conversationId, senderId: messages.senderId })
    .from(messages)
    .where(eq(messages.id, messageId));
  if (!ref) throw notFound("Message not found");
  const conversation = await deps.authz.assertConversationMember(ref.conversationId, actorId);
  if (ref.senderId !== actorId) throw forbidden("Only the sender can delete this message");
  await deps.families.requireRole(conversation.familyId, actorId, "viewer", { write: true });
  const removed = await deps.db.transaction(async (tx) => {
    const [message] = await tx.select().from(messages).where(eq(messages.id, messageId)).for("update");
    if (!message) throw notFound("Message not found");
    if (message.senderId !== actorId) throw forbidden("Only the sender can delete this message");
    if (message.deletedAt) return false;
    const now = deps.clock();
    if (now.getTime() - message.createdAt.getTime() > DELETE_WINDOW_MS) {
      throw conflict("delete_window_closed", "Messages can be deleted for 24 hours after sending");
    }
    await tx.update(messages).set({ deletedAt: now, body: null, meta: {} }).where(eq(messages.id, messageId));
    if (message.mediaId && (message.kind === "voice" || message.kind === "video")) {
      await deps.bus.publish(
        tx,
        "comms.MessageMediaDeletionRequested.v1",
        {
          mediaId: message.mediaId,
          familyId: conversation.familyId,
        },
        { familyId: conversation.familyId, occurredAt: now },
      );
    }
    return true;
  });
  if (removed) {
    await notifyMembers(deps, conversation, { t: "msg.deleted", messageId, conversationId: conversation.id });
  }
}

export async function deleteMessageMedia(
  db: ReceiptDeps["db"],
  storage: { delete(key: string): Promise<void> },
  familyId: string,
  mediaId: string,
): Promise<void> {
  const byFamilyAndId = and(eq(media.id, mediaId), eq(media.familyId, familyId));
  const [attachment] = await db.select().from(media).where(byFamilyAndId);
  if (!attachment || attachment.status === "deleted") return;
  const [liveMessage] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.mediaId, mediaId), isNull(messages.deletedAt)))
    .limit(1);
  if (liveMessage) return;
  await storage.delete(attachment.storageKey);
  await db.update(media).set({ status: "deleted" }).where(byFamilyAndId);
}
