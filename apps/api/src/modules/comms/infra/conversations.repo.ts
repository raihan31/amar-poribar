import { and, eq, isNull } from "drizzle-orm";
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

/** Reads of conversations and their membership (writes arrive with T-COMM-03). */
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
};
