import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import type { EventBus, Tx } from "../../../platform/events/bus.js";
import { uuid7 } from "../../../platform/events/uuid7.js";
import type { LedgerFacade } from "../../ledger/index.js";
import type { SystemCard } from "../index.js";
import { membershipRepo } from "../infra/membership.repo.js";
import { callSessions, conversations, messages, nudges } from "../schema.js";
import { broadcastConversationFrame, toMessage, type MessageDeliveryDeps } from "./messages.js";
import { getPhrase } from "./phrases.js";

export interface CardDeps extends Pick<MessageDeliveryDeps, "db" | "families" | "hub" | "onError"> {
  bus: EventBus;
  clock: () => Date;
  ledger: Pick<LedgerFacade, "lockPublicExpenseForChat">;
}

async function writeCard(
  deps: Pick<CardDeps, "bus">,
  tx: Tx,
  familyId: string,
  conversationId: string,
  input: SystemCard,
  at: Date,
): Promise<void> {
  const { card, text, meta, dedupeKey } = input;
  const [row] = await tx
    .insert(messages)
    .values({
      id: uuid7(),
      conversationId,
      clientId: uuid7(),
      kind: "system",
      body: text ?? null,
      meta: { ...meta, card, ...(dedupeKey ? { dedupe: dedupeKey } : {}) },
      createdAt: at,
    })
    .onConflictDoNothing()
    .returning();
  if (!row) return;
  await publishSystemMessageSent(deps.bus, tx, familyId, conversationId, row.id, at);
}

export async function publishSystemMessageSent(
  bus: EventBus,
  tx: Tx,
  familyId: string,
  conversationId: string,
  messageId: string,
  at: Date,
): Promise<void> {
  await bus.publish(
    tx,
    "comms.MessageSent.v1",
    {
      messageId,
      conversationId,
      familyId,
      senderId: null,
      kind: "system",
      preview: "",
      createdAt: at.toISOString(),
    },
    { familyId, occurredAt: at },
  );
}

/** The group is the default. Direct cards require an explicit conversation in the same family. */
export async function publishSystemMessage(
  deps: Pick<CardDeps, "db" | "bus" | "clock">,
  familyId: string,
  kind: "group" | "direct",
  input: SystemCard,
  at = deps.clock(),
): Promise<void> {
  await deps.db.transaction(async (tx) => {
    const conversationId =
      kind === "group"
        ? await membershipRepo.ensureGroup(tx, familyId)
        : await findDirectConversation(tx, familyId, input.meta?.conversationId);
    await writeCard(deps, tx, familyId, conversationId, input, at);
  });
}

async function findDirectConversation(tx: Tx, familyId: string, id: unknown): Promise<string> {
  if (typeof id !== "string") throw new Error("A direct system card requires a conversation id");
  const [row] = await tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.id, id), eq(conversations.kind, "direct"), eq(conversations.familyId, familyId)));
  if (!row) throw new Error("Direct conversation does not belong to this family");
  return row.id;
}

async function findExpenseCard(db: Db | Tx, familyId: string, transactionId: string) {
  const id = await membershipRepo.findGroupId(db, familyId);
  return id
    ? and(
        eq(messages.conversationId, id),
        eq(messages.kind, "system"),
        sql`${messages.meta}->>'dedupe' = ${"txn:" + transactionId}`,
      )
    : undefined;
}

export function registerCardHandlers(deps: CardDeps): void {
  const { db, bus } = deps;
  bus.on("ledger.TransactionCreated.v1", "comms.expense-card", async ({ payload: p, occurredAt }) => {
    if (p.isPrivate || p.type !== "expense") return;
    await db.transaction(async (tx) => {
      const details = await deps.ledger.lockPublicExpenseForChat(tx, p.familyId, p.transactionId);
      if (!details) return;
      const conversationId = await membershipRepo.ensureGroup(tx, p.familyId);
      await writeCard(
        deps,
        tx,
        p.familyId,
        conversationId,
        {
          card: "expense",
          dedupeKey: "txn:" + p.transactionId,
          meta: { ...details, transactionId: p.transactionId },
        },
        occurredAt,
      );
    });
  });

  // Tombstone before the ledger privacy update commits. A delayed create holds the same ledger row lock.
  bus.onInTx("ledger.TransactionUpdated.v1", async ({ payload: p, occurredAt }, tx) => {
    if (!p.isPrivate) return;
    const condition = await findExpenseCard(tx, p.familyId, p.transactionId);
    if (condition) {
      await tx
        .update(messages)
        .set({ deletedAt: occurredAt })
        .where(and(condition, isNull(messages.deletedAt)));
    }
  });
  bus.on("ledger.TransactionUpdated.v1", "comms.expense-card-deleted", async ({ payload: p }) => {
    if (!p.isPrivate || !deps.hub) return;
    const condition = await findExpenseCard(db, p.familyId, p.transactionId);
    if (!condition) return;
    const [row] = await db
      .select({ id: messages.id, conversationId: messages.conversationId })
      .from(messages)
      .where(and(condition, isNotNull(messages.deletedAt)));
    if (row)
      await broadcastConversationFrame(deps, row.conversationId, p.familyId, {
        t: "msg.deleted",
        messageId: row.id,
        conversationId: row.conversationId,
      });
  });

  bus.on("comms.NudgeSent.v1", "comms.nudge-card", async ({ payload: p, occurredAt }) => {
    const phrase = await getPhrase(db, p.phraseId);
    await publishSystemMessage(
      deps,
      p.familyId,
      "group",
      {
        card: "nudge",
        dedupeKey: "nudge:" + p.nudgeId,
        meta: {
          from: p.senderId,
          to: p.recipientId,
          phraseId: p.phraseId,
          nudgeId: p.nudgeId,
          phrase: phrase?.textBn,
          phraseEn: phrase?.textEn,
        },
      },
      occurredAt,
    );
  });
  bus.on("comms.NudgeStateChanged.v1", "comms.nudge-reply-card", async ({ payload: p, occurredAt }) => {
    if (p.state !== "replied" || !p.reply) return;
    const [nudge] = await db.select().from(nudges).where(eq(nudges.id, p.nudgeId));
    if (!nudge) return;
    await publishSystemMessage(
      deps,
      nudge.familyId,
      "group",
      {
        card: "nudge_reply",
        dedupeKey: "nudge-reply:" + nudge.id,
        meta: { from: nudge.recipientId, to: nudge.senderId, reply: p.reply, nudgeId: nudge.id },
      },
      occurredAt,
    );
  });
  bus.on("comms.CallEnded.v1", "comms.call-card", async ({ payload: p, occurredAt }) => {
    const [call] = await db
      .select({ initiatorId: callSessions.initiatorId })
      .from(callSessions)
      .where(and(eq(callSessions.id, p.callId), eq(callSessions.familyId, p.familyId)));
    if (!call) return;
    await publishSystemMessage(
      deps,
      p.familyId,
      "group",
      {
        card: "call",
        dedupeKey: "call:" + p.callId,
        meta: { callId: p.callId, outcome: p.outcome, durationSec: p.durationSec, initiatorId: call.initiatorId },
      },
      occurredAt,
    );
  });

  // Cards use the same family-scoped sockets as messages and bypass push. Re-read the
  // committed row under lock so a tombstone is never delivered before a stale card.
  bus.on("comms.MessageSent.v1", "comms.system-card-fanout", async ({ payload: p }) => {
    if (p.kind !== "system" || !deps.hub) return;
    await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(messages)
        .where(
          and(eq(messages.id, p.messageId), eq(messages.conversationId, p.conversationId), isNull(messages.deletedAt)),
        )
        .for("update");
      if (row)
        await broadcastConversationFrame(deps, p.conversationId, p.familyId, {
          t: "msg",
          message: toMessage(row),
        });
    });
  });
}
