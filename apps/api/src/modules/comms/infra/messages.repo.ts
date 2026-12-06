import { and, desc, eq, getTableColumns, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { media, messages } from "../schema.js";
import type { Executor } from "./conversations.repo.js";

export type MessageRow = typeof messages.$inferSelect & { mediaDurationMs?: number | null };
export type MessageContent =
  | { kind: "text"; body: string }
  | { kind: "voice" | "video"; mediaId: string; meta: Record<string, unknown> };

export const messagesRepo = {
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
