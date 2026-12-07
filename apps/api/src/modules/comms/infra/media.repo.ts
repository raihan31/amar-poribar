import { and, eq, gt, isNull } from "drizzle-orm";
import { media, messages } from "../schema.js";
import type { Executor } from "./conversations.repo.js";

export const mediaRepo = {
  async createPending(x: Executor, input: typeof media.$inferInsert): Promise<void> {
    await x.insert(media).values(input);
  },

  async findOwnedVoiceUpload(x: Executor, id: string, ownerId: string, lock = false) {
    const query = x
      .select()
      .from(media)
      .where(and(eq(media.id, id), eq(media.ownerId, ownerId), eq(media.kind, "voice")));
    const [row] = await (lock ? query.for("update") : query);
    return row;
  },

  async markReady(x: Executor, id: string, bytes: number): Promise<void> {
    await x.update(media).set({ status: "ready", bytes }).where(eq(media.id, id));
  },

  async markDeleted(x: Executor, id: string): Promise<void> {
    await x.update(media).set({ status: "deleted" }).where(eq(media.id, id));
  },

  async findDownload(x: Executor, id: string, now: Date) {
    const [attachment] = await x
      .select({
        conversationId: media.conversationId,
        clientId: media.clientId,
        familyId: media.familyId,
        storageKey: media.storageKey,
        contentType: media.contentType,
        durationMs: media.durationMs,
        bytes: media.bytes,
        expiresAt: media.expiresAt,
      })
      .from(media)
      .where(and(eq(media.id, id), eq(media.status, "ready"), gt(media.expiresAt, now)));
    if (!attachment) return null;
    // Bound uploads use the existing conversation/client index. Older rows may only have a message reference.
    const [message] = await x
      .select({ conversationId: messages.conversationId })
      .from(messages)
      .where(
        and(
          eq(messages.mediaId, id),
          isNull(messages.deletedAt),
          attachment.conversationId ? eq(messages.conversationId, attachment.conversationId) : undefined,
          attachment.clientId ? eq(messages.clientId, attachment.clientId) : undefined,
        ),
      )
      .limit(1);
    return message ? { ...attachment, conversationId: message.conversationId } : null;
  },
};
