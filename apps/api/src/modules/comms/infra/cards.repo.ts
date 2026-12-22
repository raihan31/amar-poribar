import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { uuid7 } from "../../../platform/events/uuid7.js";
import { callSessions, conversations, messages, nudges } from "../schema.js";
import type { Executor } from "./conversations.repo.js";
import { membershipRepo } from "./membership.repo.js";

export async function insertSystemCard(
  db: Executor,
  conversationId: string,
  body: string | null,
  meta: Record<string, unknown>,
  createdAt: Date,
) {
  const [row] = await db
    .insert(messages)
    .values({ id: uuid7(), conversationId, clientId: uuid7(), kind: "system", body, meta, createdAt })
    .onConflictDoNothing()
    .returning({ id: messages.id });
  return row;
}

export async function findDirectCardConversation(db: Executor, familyId: string, id: string) {
  const [row] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.id, id), eq(conversations.kind, "direct"), eq(conversations.familyId, familyId)));
  return row;
}

async function expenseCardCondition(db: Executor, familyId: string, transactionId: string) {
  const id = await membershipRepo.findGroupId(db, familyId);
  return id
    ? and(
        eq(messages.conversationId, id),
        eq(messages.kind, "system"),
        sql`${messages.meta}->>'dedupe' = ${"txn:" + transactionId}`,
      )
    : undefined;
}

export async function tombstoneExpenseCard(db: Executor, familyId: string, transactionId: string, deletedAt: Date) {
  const condition = await expenseCardCondition(db, familyId, transactionId);
  if (!condition) return;
  await db
    .update(messages)
    .set({ deletedAt })
    .where(and(condition, isNull(messages.deletedAt)));
}

export async function findDeletedExpenseCard(db: Executor, familyId: string, transactionId: string) {
  const condition = await expenseCardCondition(db, familyId, transactionId);
  if (!condition) return;
  const [row] = await db
    .select({ id: messages.id, conversationId: messages.conversationId })
    .from(messages)
    .where(and(condition, isNotNull(messages.deletedAt)));
  return row;
}

export async function findNudgeForCard(db: Executor, nudgeId: string) {
  const [row] = await db
    .select({ id: nudges.id, familyId: nudges.familyId, recipientId: nudges.recipientId, senderId: nudges.senderId })
    .from(nudges)
    .where(eq(nudges.id, nudgeId));
  return row;
}

export async function findCallInitiator(db: Executor, familyId: string, callId: string) {
  const [row] = await db
    .select({ initiatorId: callSessions.initiatorId })
    .from(callSessions)
    .where(and(eq(callSessions.id, callId), eq(callSessions.familyId, familyId)));
  return row;
}

export async function lockLiveCard(db: Executor, conversationId: string, messageId: string) {
  const [row] = await db
    .select()
    .from(messages)
    .where(and(eq(messages.id, messageId), eq(messages.conversationId, conversationId), isNull(messages.deletedAt)))
    .for("update");
  return row;
}
