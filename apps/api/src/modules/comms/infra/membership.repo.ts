import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { uuid7 } from "../../../platform/events/uuid7.js";
import { conversationMembers, conversations, jobState, messages } from "../schema.js";
import type { Executor } from "./conversations.repo.js";

/** Title of every family's group conversation (FR-CHAT-01). */
export const GROUP_TITLE = "সবাই";

/** Writes that keep conversation membership in step with family membership (T-COMM-03). */
export const membershipRepo = {
  /** The family's group conversation id, or null when none exists yet. */
  async findGroupId(x: Executor, familyId: string): Promise<string | null> {
    const [row] = await x
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.familyId, familyId), eq(conversations.kind, "group")));
    return row?.id ?? null;
  },

  /** Creates the group conversation if missing, returning the id only when this call inserted it. */
  async createGroup(x: Executor, familyId: string): Promise<string | null> {
    const [created] = await x
      .insert(conversations)
      .values({ familyId, kind: "group", title: GROUP_TITLE })
      .onConflictDoNothing()
      .returning({ id: conversations.id });
    return created?.id ?? null;
  },

  /** Returns the id of the group, creating it when needed. */
  async ensureGroup(x: Executor, familyId: string): Promise<string> {
    const created = await membershipRepo.createGroup(x, familyId);
    if (created) return created;
    const id = await membershipRepo.findGroupId(x, familyId);
    if (!id) throw new Error(`comms: group conversation of family ${familyId} not found after upsert`);
    return id;
  },

  /**
   * Adds the user, or re-opens a membership closed by an earlier removal (`left_at = null`). Replays change
   * nothing else, so `joined_at` and `last_read_message_id` survive.
   */
  async join(x: Executor, conversationId: string, userId: string, at: Date): Promise<void> {
    await x
      .insert(conversationMembers)
      .values({ conversationId, userId, joinedAt: at })
      .onConflictDoUpdate({
        target: [conversationMembers.conversationId, conversationMembers.userId],
        set: { leftAt: null },
        setWhere: sql`${conversationMembers.leftAt} is not null`,
      });
  },

  async addMissingMembers(x: Executor, conversationId: string, userIds: string[], at: Date): Promise<void> {
    if (userIds.length === 0) return;
    await x
      .insert(conversationMembers)
      .values(userIds.map((userId) => ({ conversationId, userId, joinedAt: at })))
      .onConflictDoNothing({ target: [conversationMembers.conversationId, conversationMembers.userId] });
  },

  /** Closes every open membership of the user in conversations of the family. Returns how many were closed. */
  async leaveFamily(x: Executor, familyId: string, userId: string, at: Date): Promise<number> {
    const inFamily = x.select({ id: conversations.id }).from(conversations).where(eq(conversations.familyId, familyId));
    const rows = await x
      .update(conversationMembers)
      .set({ leftAt: at })
      .where(
        and(
          eq(conversationMembers.userId, userId),
          isNull(conversationMembers.leftAt),
          inArray(conversationMembers.conversationId, inFamily),
        ),
      )
      .returning({ id: conversationMembers.conversationId });
    return rows.length;
  },

  /**
   * Inserts a `kind='system'` message. `clientId` makes it idempotent (unique per conversation), so a replayed
   * event adds nothing. Returns the new message id, or null when it already existed.
   */
  async insertSystemMessage(
    x: Executor,
    input: { conversationId: string; clientId: string; meta: Record<string, unknown>; at: Date },
  ): Promise<string | null> {
    const [row] = await x
      .insert(messages)
      .values({
        id: uuid7(),
        conversationId: input.conversationId,
        clientId: input.clientId,
        senderId: null,
        kind: "system",
        meta: input.meta,
        createdAt: input.at,
      })
      .onConflictDoNothing()
      .returning({ id: messages.id });
    return row?.id ?? null;
  },

  async isJobDone(x: Executor, name: string): Promise<boolean> {
    const [row] = await x.select({ name: jobState.name }).from(jobState).where(eq(jobState.name, name));
    return Boolean(row);
  },

  async markJobDone(x: Executor, name: string, at: Date): Promise<void> {
    await x.insert(jobState).values({ name, doneAt: at }).onConflictDoNothing();
  },
};
