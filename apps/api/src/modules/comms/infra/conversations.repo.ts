import type { Conversation } from "@amar-poribar/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import type { Tx } from "../../../platform/events/bus.js";
import { conversationMembers, conversations } from "../schema.js";

/** Either the pooled connection or an open transaction. */
export type Executor = Db | Tx;

export interface ConversationRef {
  id: string;
  familyId: string;
  kind: "group" | "direct";
}

interface LastMessage {
  id: string;
  kind: NonNullable<Conversation["last"]>["kind"];
  senderId: string | null;
  body: string | null;
  createdAt: string;
  deleted: boolean;
  meta: Record<string, unknown>;
}

type ConversationRow = {
  id: string;
  kind: ConversationRef["kind"];
  title: string | null;
  memberIds: string[];
  unread: number;
  last: LastMessage | null;
};

/** Queries for conversation membership and summaries. */
export const conversationsRepo = {
  /** The conversation when the user is a current member (not left), else null. */
  async findForMember(x: Executor, conversationId: string, userId: string): Promise<ConversationRef | null> {
    const [row] = await x
      .select({ id: conversations.id, familyId: conversations.familyId, kind: conversations.kind })
      .from(conversations)
      .innerJoin(conversationMembers, eq(conversationMembers.conversationId, conversations.id))
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversationMembers.userId, userId),
          isNull(conversationMembers.leftAt),
        ),
      );
    return row ? { id: row.id, familyId: row.familyId, kind: row.kind as ConversationRef["kind"] } : null;
  },

  /** Current (not left) member ids of a conversation. */
  async listCurrentMemberIds(x: Executor, conversationId: string): Promise<string[]> {
    const rows = await x
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(and(eq(conversationMembers.conversationId, conversationId), isNull(conversationMembers.leftAt)));
    return rows.map((r) => r.userId);
  },

  async listSummaries(
    x: Executor,
    { familyId, userId, conversationId }: { familyId: string; userId: string; conversationId?: string },
  ): Promise<ConversationRow[]> {
    const onlyConversation = conversationId ? sql`and c.id = ${conversationId}` : sql``;
    return x.execute<ConversationRow>(sql`
      select c.id, c.kind, c.title, recent.message as last, unseen.unread,
        array(
          select member.user_id
          from comms.conversation_members member
          where member.conversation_id = c.id and member.left_at is null
          order by member.joined_at, member.user_id
        ) as "memberIds"
      from comms.conversation_members mine
      join comms.conversations c on c.id = mine.conversation_id
      left join lateral (
        select m.created_at, m.id, jsonb_build_object(
          'id', m.id, 'kind', m.kind, 'senderId', m.sender_id, 'createdAt', m.created_at,
          'deleted', m.deleted_at is not null,
          'body', case when m.kind = 'text' then left(m.body, 80) else m.body end,
          'meta', m.meta
        ) as message
        from comms.messages m
        where m.conversation_id = c.id
        order by m.created_at desc, m.id desc
        limit 1
      ) recent on true
      cross join lateral (
        select count(*)::int as unread
        from comms.messages m
        where m.conversation_id = c.id
          and (mine.last_read_message_id is null or m.id > mine.last_read_message_id)
          and m.sender_id is distinct from mine.user_id
          and m.deleted_at is null
      ) unseen
      where mine.user_id = ${userId} and mine.left_at is null and c.family_id = ${familyId} ${onlyConversation}
      order by recent.created_at desc nulls last, recent.id desc nulls last, c.id
    `);
  },

  async upsertDirect(x: Executor, familyId: string, directKey: string): Promise<string> {
    const [row] = await x
      .insert(conversations)
      .values({ familyId, kind: "direct", directKey })
      .onConflictDoUpdate({
        target: [conversations.familyId, conversations.directKey],
        targetWhere: sql`${conversations.directKey} is not null`,
        set: { directKey },
      })
      .returning({ id: conversations.id });
    if (!row) throw new Error("comms: direct conversation upsert did not return an id");
    return row.id;
  },
};
