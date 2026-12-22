import { and, count, eq, gte, lte, sql, sum } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { callSessions, conversations, media, messages } from "../schema.js";

export async function readStaffCounts(db: Db, familyId: string, since: Date, now: Date) {
  const [[threads], [chat], [calls], [attachments]] = await Promise.all([
    db.select({ count: count() }).from(conversations).where(eq(conversations.familyId, familyId)),
    db
      .select({
        count: count(),
        voice: sql<number>`count(*) filter (where ${messages.kind} = 'voice')`.mapWith(Number),
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(and(eq(conversations.familyId, familyId), gte(messages.createdAt, since), lte(messages.createdAt, now))),
    db
      .select({ count: count() })
      .from(callSessions)
      .where(
        and(eq(callSessions.familyId, familyId), gte(callSessions.startedAt, since), lte(callSessions.startedAt, now)),
      ),
    db
      .select({ bytes: sum(media.bytes) })
      .from(media)
      .where(and(eq(media.familyId, familyId), eq(media.status, "ready"))),
  ]);
  return {
    conversations: threads?.count ?? 0,
    messagesLast30d: chat?.count ?? 0,
    voiceNotesLast30d: chat?.voice ?? 0,
    callsLast30d: calls?.count ?? 0,
    mediaBytes: Number(attachments?.bytes ?? 0),
  };
}
