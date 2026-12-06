import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { HttpError, notFound } from "../../../platform/errors.js";
import { FrameError, type ClientIdentity, type Frame, type FrameInput } from "../../../platform/realtime/protocol.js";
import { conversationsRepo } from "../infra/conversations.repo.js";
import { conversationMembers, messageDelivery, messages } from "../schema.js";
import type { CommsAuthz, ConversationRef } from "./authz.js";
import type { FamiliesFacade } from "../../families/index.js";
import type { CommsWsRouter } from "./ws-handlers.js";

export interface ReceiptDeps {
  db: Db;
  authz: CommsAuthz;
  families: Pick<FamiliesFacade, "listMemberIds">;
  clock: () => Date;
  hub: { sendToUser(userId: string, frame: FrameInput, familyId: string): Promise<unknown> } | undefined;
  onError: (err: unknown) => void;
}

export async function notifyMembers(
  deps: Pick<ReceiptDeps, "db" | "families" | "hub" | "onError">,
  conversation: ConversationRef,
  frame: FrameInput,
  exceptUserId?: string,
): Promise<void> {
  const hub = deps.hub;
  if (!hub) return;
  try {
    const [members, familyMembers] = await Promise.all([
      conversationsRepo.listCurrentMemberIds(deps.db, conversation.id),
      deps.families.listMemberIds(conversation.familyId),
    ]);
    const current = new Set(familyMembers);
    const results = await Promise.allSettled(
      members
        .filter((id) => id !== exceptUserId && current.has(id))
        .map((id) => hub.sendToUser(id, frame, conversation.familyId)),
    );
    for (const result of results) if (result.status === "rejected") deps.onError(result.reason);
  } catch (err) {
    deps.onError(err);
  }
}

export async function markRead(
  deps: ReceiptDeps,
  conversationId: string,
  readerId: string,
  upTo: string,
): Promise<{ lastReadMessageId: string }> {
  const conversation = await deps.authz.assertConversationMember(conversationId, readerId);
  const changed = await deps.db.transaction(async (tx) => {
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
      .set({
        lastReadMessageId: target.id,
        lastReadAt: deps.clock(),
      })
      .where(
        and(
          currentMembership,
          sql`(${conversationMembers.lastReadMessageId} is null
      or ${conversationMembers.lastReadMessageId} < ${target.id})`,
        ),
      )
      .returning({ id: conversationMembers.lastReadMessageId });
    return { id: updated?.id ?? member.id ?? target.id, advanced: updated !== undefined };
  });

  if (changed.advanced) {
    await notifyMembers(
      deps,
      conversation,
      { t: "msg.receipt", conversationId, userId: readerId, upTo: changed.id },
      readerId,
    );
  }
  return { lastReadMessageId: changed.id };
}

export function bindReceiptFrames(router: CommsWsRouter, deps: ReceiptDeps): void {
  router.handle("msg.read", async ({ session, frame }) => {
    try {
      await markRead(deps, frame.conversationId, session.userId, frame.upTo);
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) throw new FrameError("not_found");
      throw err;
    }
  });
}

/** The hub supplies only frames it sent on this socket, including during fanout from another API instance. */
export async function recordMessageDelivery(
  deps: Pick<ReceiptDeps, "db" | "clock">,
  session: ClientIdentity,
  frame: Frame,
): Promise<void> {
  const message = frame.message as { id?: string } | undefined;
  if (!message?.id) return;
  await deps.db
    .insert(messageDelivery)
    .values({
      messageId: message.id,
      userId: session.userId,
      deliveredAt: deps.clock(),
    })
    .onConflictDoNothing();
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
