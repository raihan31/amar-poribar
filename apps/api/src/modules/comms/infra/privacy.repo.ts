import { and, asc, eq, exists, inArray, isNull, ne, notExists, or, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import type { Tx } from "../../../platform/events/bus.js";
import type { EraseReport } from "../../../platform/privacy-hooks.js";
import {
  conversationMembers,
  conversations,
  media,
  messageDelivery,
  messages,
  nudges,
  presenceSeen,
} from "../schema.js";

export async function listSentForExport(db: Db, userId: string) {
  const [sent, sentNudges] = await Promise.all([
    db
      .select({
        conversationId: messages.conversationId,
        createdAt: messages.createdAt,
        kind: messages.kind,
        body: messages.body,
        deletedAt: messages.deletedAt,
        mediaId: media.id,
        durationMs: media.durationMs,
      })
      .from(messages)
      .leftJoin(media, and(eq(messages.mediaId, media.id), eq(media.ownerId, userId), ne(media.status, "deleted")))
      .where(eq(messages.senderId, userId))
      .orderBy(asc(messages.createdAt), asc(messages.id)),
    db
      .select({
        id: nudges.id,
        familyId: nudges.familyId,
        recipientId: nudges.recipientId,
        phraseId: nudges.phraseId,
        intensity: nudges.intensity,
        createdAt: nudges.createdAt,
      })
      .from(nudges)
      .where(eq(nudges.senderId, userId))
      .orderBy(asc(nudges.createdAt), asc(nudges.id)),
  ]);
  return { sent, sentNudges };
}

/**
 * `scrubOutbox` blanks the text preview of this user's `comms.MessageSent.v1` events. The hook path sets it; the
 * `UserErased` event handler does not, because it runs inside the drainer's transaction that holds those rows.
 */
export async function eraseCommsRecords(tx: Tx, userId: string, now: Date, scrubOutbox = false) {
  const redacted = await tx
    .update(messages)
    .set({
      body: null,
      deletedAt: sql`coalesce(${messages.deletedAt}, ${now.toISOString()}::timestamptz)`,
      meta: { sender_erased: true },
    })
    .where(
      and(
        eq(messages.senderId, userId),
        sql`(${messages.deletedAt} is null or ${messages.meta} is distinct from '{"sender_erased":true}'::jsonb)`,
      ),
    )
    .returning({ id: messages.id });
  const ownedMedia = await tx
    .select({ mediaId: media.id, familyId: media.familyId })
    .from(media)
    .where(and(eq(media.ownerId, userId), ne(media.status, "deleted")));

  // Keep shared conversation history wherever another author still has a live message.
  const otherMessages = tx
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversations.id),
        sql`${messages.senderId} is distinct from ${userId}::uuid`,
        isNull(messages.deletedAt),
      ),
    );
  const userMembership = tx
    .select({ id: conversationMembers.conversationId })
    .from(conversationMembers)
    .where(and(eq(conversationMembers.conversationId, conversations.id), eq(conversationMembers.userId, userId)));
  const removedDirect = await tx
    .delete(conversations)
    .where(
      and(
        eq(conversations.kind, "direct"),
        or(
          sql`${userId} in (split_part(${conversations.directKey}, ':', 1), split_part(${conversations.directKey}, ':', 2))`,
          exists(userMembership),
        ),
        notExists(otherMessages),
      ),
    )
    .returning({ id: conversations.id });
  const directIds = removedDirect.map(({ id }) => id);
  if (directIds.length) {
    await tx.delete(messages).where(inArray(messages.conversationId, directIds));
  }
  const deletedMembers = await tx
    .delete(conversationMembers)
    .where(
      or(
        eq(conversationMembers.userId, userId),
        directIds.length ? inArray(conversationMembers.conversationId, directIds) : undefined,
      ),
    )
    .returning({ userId: conversationMembers.userId });
  const deletedNudges = await tx
    .delete(nudges)
    .where(or(eq(nudges.senderId, userId), eq(nudges.recipientId, userId)))
    .returning({ id: nudges.id });
  await tx.delete(messageDelivery).where(eq(messageDelivery.userId, userId));
  const deletedPresence = await tx
    .delete(presenceSeen)
    .where(eq(presenceSeen.userId, userId))
    .returning({ userId: presenceSeen.userId });
  // `comms.MessageSent.v1` carries a text preview; the outbox keeps delivered events for 7 days, so blank it.
  const scrubbed = scrubOutbox
    ? await tx.execute(
        sql`update platform.outbox set payload = jsonb_set(payload, '{preview}', '""'::jsonb)
          where name = 'comms.MessageSent.v1' and payload->>'senderId' = ${userId} and payload->>'preview' <> ''`,
      )
    : { count: 0 };
  const report: EraseReport = {
    anonymised: { messages: redacted.length, outbox_previews: scrubbed.count },
    deleted: {
      conversations: directIds.length,
      conversation_members: deletedMembers.length,
      nudges: deletedNudges.length,
      presence_seen: deletedPresence.length,
    },
  };
  return { ownedMedia, report };
}
