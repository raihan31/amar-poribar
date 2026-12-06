import { MESSAGE_KINDS, type Message, type MessagePage, type SendMessage } from "@amar-poribar/shared";
import type { Db } from "../../../platform/db.js";
import { tooManyRequests } from "../../../platform/errors.js";
import type { EventBus } from "../../../platform/events/bus.js";
import { uuid7 } from "../../../platform/events/uuid7.js";
import type { Limiter } from "../../../platform/rate-limit/limiter.js";
import { LIMITS } from "../../../platform/rate-limit/limits.js";
import type { FrameInput } from "../../../platform/realtime/protocol.js";
import type { FamiliesFacade } from "../../families/index.js";
import type { NotifyInput } from "../../notifications/index.js";
import { conversationsRepo } from "../infra/conversations.repo.js";
import { messagesRepo, type MessageRow } from "../infra/messages.repo.js";
import { loadMessageReceipts } from "../infra/receipts.repo.js";
import type { CommsAuthz, ConversationRef } from "./authz.js";

export interface MessageDeliveryDeps {
  db: Db;
  families: Pick<FamiliesFacade, "listMemberIds" | "getUserLabels">;
  hub?: {
    isOnline(userId: string): boolean;
    sendToUser(userId: string, frame: FrameInput, familyId: string): Promise<unknown>;
  };
  notify(input: NotifyInput): Promise<unknown>;
  onError(err: unknown): void;
}

export interface MessageDeps extends MessageDeliveryDeps {
  families: MessageDeliveryDeps["families"] & Pick<FamiliesFacade, "requireRole">;
  authz: CommsAuthz;
  bus: EventBus;
  limiter: Pick<Limiter, "hit">;
  clock: () => Date;
}

export function toMessage(row: MessageRow): Message {
  const meta = (row.deletedAt ? {} : row.meta) as Record<string, unknown>;
  const duration = row.mediaDurationMs ?? meta.durationMs;
  const mediaId = row.deletedAt ? null : row.mediaId;
  const durationMs =
    mediaId && typeof duration === "number" && Number.isInteger(duration) && duration >= 0 ? duration : null;
  if (!MESSAGE_KINDS.includes(row.kind as Message["kind"])) throw new Error("Unknown chat message kind");
  return {
    id: row.id,
    conversationId: row.conversationId,
    clientId: row.clientId,
    senderId: row.senderId,
    kind: row.kind as Message["kind"],
    body: row.deletedAt ? null : row.body,
    mediaId,
    durationMs,
    media: mediaId ? { id: mediaId, durationMs } : null,
    meta,
    createdAt: row.createdAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

function previewFor(message: Message): string {
  if (message.kind === "voice") return "ভয়েস মেসেজ";
  if (message.kind === "video") return "ভিডিও মেসেজ";
  return Array.from(message.body ?? "")
    .slice(0, 80)
    .join("");
}

type ConversationDelivery = Pick<MessageDeliveryDeps, "db" | "families" | "hub" | "onError">;

async function currentRecipients(deps: ConversationDelivery, conversationId: string, familyId: string) {
  const [conversationMembers, familyMembers] = await Promise.all([
    conversationsRepo.listCurrentMemberIds(deps.db, conversationId),
    deps.families.listMemberIds(familyId),
  ]);
  const currentFamily = new Set(familyMembers);
  return conversationMembers.filter((id) => currentFamily.has(id));
}

/** A family-scoped frame for the current conversation members, without a push. */
export async function broadcastConversationFrame(
  deps: ConversationDelivery,
  conversationId: string,
  familyId: string,
  frame: FrameInput,
): Promise<void> {
  const hub = deps.hub;
  if (!hub) return;
  const recipients = await currentRecipients(deps, conversationId, familyId);
  const results = await Promise.allSettled(recipients.map((id) => hub.sendToUser(id, frame, familyId)));
  for (const result of results) {
    if (result.status === "rejected") deps.onError(result.reason);
  }
}

/** Delivers committed messages to conversation members who still belong to this family. */
export async function deliverMessage(
  deps: MessageDeliveryDeps,
  conversation: ConversationRef,
  message: Message,
  preview: string,
): Promise<void> {
  try {
    const recipients = (await currentRecipients(deps, conversation.id, conversation.familyId)).filter(
      (id) => id !== message.senderId,
    );
    const offline = recipients.filter((id) => !deps.hub?.isOnline(id));
    const deliveries = deps.hub
      ? recipients.map((id) => deps.hub!.sendToUser(id, { t: "msg", message }, conversation.familyId))
      : [];
    if (offline.length) {
      deliveries.push(
        (async () => {
          const sender = message.senderId
            ? ((await deps.families.getUserLabels([message.senderId])).get(message.senderId) ?? "")
            : "";
          await deps.notify({
            userIds: offline,
            familyId: conversation.familyId,
            kind: "message",
            skipInbox: true,
            params: { sender, text: preview, preview, media: message.kind },
            push: { priority: "normal", channel: "chat" },
            data: { conversationId: conversation.id, messageId: message.id },
          });
        })(),
      );
    }
    for (const outcome of await Promise.allSettled(deliveries)) {
      if (outcome.status === "rejected") deps.onError(outcome.reason);
    }
  } catch (err) {
    deps.onError(err);
  }
}

export async function sendMessage(
  deps: MessageDeps,
  conversationId: string,
  senderId: string,
  input: SendMessage,
): Promise<{ status: 200 | 201; message: Message }> {
  const conversation = await deps.authz.assertConversationMember(conversationId, senderId);
  await deps.families.requireRole(conversation.familyId, senderId, "viewer", { write: true });
  // A client retry of an already committed message does not consume another send.
  const previous = await messagesRepo.findByClientId(deps.db, conversationId, input.id);
  if (previous) return { status: 200, message: toMessage(previous) };

  const hit = await deps.limiter.hit(`msg:${senderId}`, LIMITS.messagesPerMinute);
  if (!hit.allowed) throw tooManyRequests("rate_limited", hit.retryAfterSeconds);
  const createdAt = deps.clock();
  const result = await deps.db.transaction(async (tx) => {
    const created = await messagesRepo.insertText(tx, {
      id: uuid7(createdAt.getTime()),
      conversationId,
      clientId: input.id,
      senderId,
      body: input.body,
      createdAt,
    });
    if (!created) {
      // The unique index also handles two requests racing past the initial retry check.
      const existing = await messagesRepo.findByClientId(tx, conversationId, input.id);
      if (!existing) throw new Error("Conflicting chat message was not found");
      return { status: 200 as const, message: toMessage(existing) };
    }
    const message = toMessage(created);
    const preview = previewFor(message);
    await deps.bus.publish(
      tx,
      "comms.MessageSent.v1",
      {
        messageId: message.id,
        conversationId,
        familyId: conversation.familyId,
        senderId,
        kind: message.kind,
        preview,
        createdAt: message.createdAt,
      },
      { familyId: conversation.familyId, occurredAt: createdAt },
    );
    return { status: 201 as const, message, preview };
  });
  if (result.status === 201) await deliverMessage(deps, conversation, result.message, result.preview);
  return { status: result.status, message: result.message };
}

export async function listMessages(
  deps: Pick<MessageDeps, "db" | "authz">,
  conversationId: string,
  userId: string,
  query: { cursor?: string | undefined; limit: number },
): Promise<MessagePage> {
  const { familyId } = await deps.authz.assertConversationMember(conversationId, userId);
  const rows = await messagesRepo.list(deps.db, {
    conversationId,
    familyId,
    cursor: query.cursor,
    limit: query.limit + 1,
  });
  const page = rows.slice(0, query.limit);
  const ownIds = page.filter((row) => row.senderId === userId).map((row) => row.id);
  const receipts = ownIds.length > 0 ? await loadMessageReceipts(deps.db, conversationId, userId, ownIds) : undefined;
  const items = page.map((row): Message => ({ ...toMessage(row), ...receipts?.get(row.id) }));
  return { items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
}
