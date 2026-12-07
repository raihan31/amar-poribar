import { and, desc, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { media, messages } from "../schema.js";
import type { Executor } from "./conversations.repo.js";

export type MessageRow = typeof messages.$inferSelect & { mediaDurationMs?: number | null };
export type MessageContent =
  | { kind: "text"; body: string }
  | { kind: "voice" | "video"; mediaId: string; meta: Record<string, unknown> };

export const messagesRepo = {
  async findReference(db: Executor, messageId: string) {
    const [row] = await db
      .select({ conversationId: messages.conversationId, senderId: messages.senderId })
      .from(messages)
      .where(eq(messages.id, messageId));
    return row;
  },

  async lock(db: Executor, messageId: string) {
    const [row] = await db.select().from(messages).where(eq(messages.id, messageId)).for("update");
    return row;
  },

  async tombstone(db: Executor, messageId: string, deletedAt: Date) {
    await db.update(messages).set({ deletedAt, body: null, meta: {} }).where(eq(messages.id, messageId));
  },

  async findUnreferencedMedia(db: Executor, familyId: string, mediaId: string) {
    const [row] = await db
      .select({ storageKey: media.storageKey })
      .from(media)
      .where(
        and(
          eq(media.id, mediaId),
          eq(media.familyId, familyId),
          sql`${media.status} <> 'deleted'`,
          sql`not exists (
            select 1 from ${messages} where ${eq(messages.mediaId, mediaId)} and ${isNull(messages.deletedAt)}
          )`,
        ),
      );
    return row;
  },

  async markMediaDeleted(db: Executor, familyId: string, mediaId: string) {
    await db
      .update(media)
      .set({ status: "deleted" })
      .where(and(eq(media.id, mediaId), eq(media.familyId, familyId)));
  },

  async findByClientId(db: Executor, conversationId: string, clientId: string): Promise<MessageRow | undefined> {
    const [row] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), eq(messages.clientId, clientId)));
    return row;
  },

  async insertUserMessage(
    db: Executor,
    input: {
      id: string;
      conversationId: string;
      clientId: string;
      senderId: string;
      createdAt: Date;
    } & MessageContent,
  ): Promise<MessageRow | undefined> {
    const [row] = await db
      .insert(messages)
      .values(input)
      .onConflictDoNothing({ target: [messages.conversationId, messages.clientId] })
      .returning();
    return row;
  },

  async list(
    db: Executor,
    input: { conversationId: string; familyId: string; cursor?: string | undefined; limit: number },
  ) {
    const anchor = alias(messages, "anchor_message");
    const older = input.cursor
      ? sql`(${messages.createdAt}, ${messages.id}) < (
        select ${anchor.createdAt}, ${anchor.id} from ${messages} as ${sql.identifier("anchor_message")}
        where ${anchor.conversationId} = ${input.conversationId} and ${anchor.id} = ${input.cursor}
      )`
      : undefined;
    return db
      .select({ ...getTableColumns(messages), mediaDurationMs: media.durationMs })
      .from(messages)
      .leftJoin(media, and(eq(messages.mediaId, media.id), eq(media.familyId, input.familyId)))
      .where(and(eq(messages.conversationId, input.conversationId), older))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(input.limit);
  },
};
