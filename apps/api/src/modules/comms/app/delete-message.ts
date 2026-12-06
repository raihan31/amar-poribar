import { conflict, forbidden, notFound } from "../../../platform/errors.js";
import type { EventBus } from "../../../platform/events/bus.js";
import type { FamiliesFacade } from "../../families/index.js";
import { messagesRepo } from "../infra/messages.repo.js";
import { notifyMembers, type ReceiptDeps } from "./receipts.js";

const DELETE_WINDOW_MS = 24 * 60 * 60 * 1_000;
export const DELETE_MEDIA_JOB = "comms.delete-media";

export interface DeleteMessageDeps extends ReceiptDeps {
  bus: EventBus;
  families: ReceiptDeps["families"] & Pick<FamiliesFacade, "requireRole">;
}

export async function deleteMessage(deps: DeleteMessageDeps, messageId: string, actorId: string): Promise<void> {
  const ref = await messagesRepo.findReference(deps.db, messageId);
  if (!ref) throw notFound("Message not found");
  const conversation = await deps.authz.assertConversationMember(ref.conversationId, actorId);
  if (ref.senderId !== actorId) throw forbidden("Only the sender can delete this message");
  await deps.families.requireRole(conversation.familyId, actorId, "viewer", { write: true });
  const removed = await deps.db.transaction(async (tx) => {
    const message = await messagesRepo.lock(tx, messageId);
    if (!message) throw notFound("Message not found");
    if (message.senderId !== actorId) throw forbidden("Only the sender can delete this message");
    if (message.deletedAt) return false;
    const now = deps.clock();
    if (now.getTime() - message.createdAt.getTime() > DELETE_WINDOW_MS) {
      throw conflict("delete_window_closed", "Messages can be deleted for 24 hours after sending");
    }
    await messagesRepo.tombstone(tx, messageId, now);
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
  const attachment = await messagesRepo.findUnreferencedMedia(db, familyId, mediaId);
  if (!attachment) return;
  await storage.delete(attachment.storageKey);
  await messagesRepo.markMediaDeleted(db, familyId, mediaId);
}
