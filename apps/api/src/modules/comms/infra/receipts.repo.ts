import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { notFound } from "../../../platform/errors.js";
import { conversationMembers, messageDelivery, messages } from "../schema.js";

export async function advanceReadPointer(
  db: Db,
  conversationId: string,
  readerId: string,
  upTo: string,
  clock: () => Date,
): Promise<{ id: string; advanced: boolean }> {
  return db.transaction(async (tx) => {
    const [target] = await tx
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.id, upTo), eq(messages.conversationId, conversationId)));
    if (!target) throw notFound("Message not found");

    const currentMembership = and(
      eq(conversationMembers.conversationId, conversationId),
      eq(conversationMembers.userId, readerId),
      isNull(conversationMembers.leftAt),
    );
    const [member] = await tx
      .select({ id: conversationMembers.lastReadMessageId })
      .from(conversationMembers)
      .where(currentMembership)
      .for("update");
    if (!member) throw notFound("Conversation not found");
    // PostgreSQL compares UUIDs in byte order, the chronological order for UUID v7.
    const [updated] = await tx
      .update(conversationMembers)
      .set({ lastReadMessageId: target.id, lastReadAt: clock() })
      .where(
        and(
          currentMembership,
          sql`(${conversationMembers.lastReadMessageId} is null or ${conversationMembers.lastReadMessageId} < ${target.id})`,
        ),
      )
      .returning({ id: conversationMembers.lastReadMessageId });
    return { id: updated?.id ?? member.id ?? target.id, advanced: updated !== undefined };
  });
}

export async function insertMessageDelivery(db: Db, messageId: string, userId: string, deliveredAt: Date) {
  await db.insert(messageDelivery).values({ messageId, userId, deliveredAt }).onConflictDoNothing();
}

export async function loadMessageReceipts(db: Db, conversationId: string, senderId: string, messageIds: string[]) {
  const [members, deliveries] = await Promise.all([
    db
      .select({
        userId: conversationMembers.userId,
        lastReadMessageId: conversationMembers.lastReadMessageId,
        lastReadAt: conversationMembers.lastReadAt,
      })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          ne(conversationMembers.userId, senderId),
          isNull(conversationMembers.leftAt),
        ),
      )
      .orderBy(conversationMembers.userId),
    db
      .selectDistinct({ messageId: messageDelivery.messageId })
      .from(messageDelivery)
      .where(inArray(messageDelivery.messageId, messageIds)),
  ]);
  const deliveredIds = new Set(deliveries.map(({ messageId }) => messageId));
  return new Map(
    messageIds.map((id) => [
      id,
      {
        delivered: deliveredIds.has(id),
        receipts: members.flatMap((member) =>
          member.lastReadMessageId && member.lastReadMessageId >= id && member.lastReadAt
            ? [{ userId: member.userId, readAt: member.lastReadAt.toISOString() }]
            : [],
        ),
      },
    ]),
  );
}
