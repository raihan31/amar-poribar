import type { Db } from "../../../platform/db.js";
import { HttpError } from "../../../platform/errors.js";
import { FrameError, type ClientIdentity, type Frame, type FrameInput } from "../../../platform/realtime/protocol.js";
import { conversationsRepo } from "../infra/conversations.repo.js";
import { advanceReadPointer, insertMessageDelivery } from "../infra/receipts.repo.js";
import type { CommsAuthz, ConversationRef } from "./authz.js";
import type { FamiliesFacade } from "../../families/index.js";
import type { CommsWsRouter } from "./ws-handlers.js";

export interface ReceiptDeps {
  db: Db;
  authz: CommsAuthz;
  families: Pick<FamiliesFacade, "listMemberIds">;
  clock: () => Date;
  hub: { sendToUser(userId: string, frame: FrameInput, familyId: string): Promise<unknown> } | undefined;
  onError: (err: unknown) => void;
}

export async function notifyMembers(
  deps: Pick<ReceiptDeps, "db" | "families" | "hub" | "onError">,
  conversation: ConversationRef,
  frame: FrameInput,
  exceptUserId?: string,
): Promise<void> {
  const hub = deps.hub;
  if (!hub) return;
  try {
    const [members, familyMembers] = await Promise.all([
      conversationsRepo.listCurrentMemberIds(deps.db, conversation.id),
      deps.families.listMemberIds(conversation.familyId),
    ]);
    const current = new Set(familyMembers);
    const results = await Promise.allSettled(
      members
        .filter((id) => id !== exceptUserId && current.has(id))
        .map((id) => hub.sendToUser(id, frame, conversation.familyId)),
    );
    for (const result of results) if (result.status === "rejected") deps.onError(result.reason);
  } catch (err) {
    deps.onError(err);
  }
}

export async function markRead(
  deps: ReceiptDeps,
  conversationId: string,
  readerId: string,
  upTo: string,
): Promise<{ lastReadMessageId: string }> {
  const conversation = await deps.authz.assertConversationMember(conversationId, readerId);
  const changed = await advanceReadPointer(deps.db, conversationId, readerId, upTo, deps.clock);

  if (changed.advanced) {
    await notifyMembers(
      deps,
      conversation,
      { t: "msg.receipt", conversationId, userId: readerId, upTo: changed.id },
      readerId,
    );
  }
  return { lastReadMessageId: changed.id };
}

export function bindReceiptFrames(router: CommsWsRouter, deps: ReceiptDeps): void {
  router.handle("msg.read", async ({ session, frame }) => {
    try {
      await markRead(deps, frame.conversationId, session.userId, frame.upTo);
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) throw new FrameError("not_found");
      throw err;
    }
  });
}

/** The hub supplies only frames it sent on this socket, including during fanout from another API instance. */
export async function recordMessageDelivery(
  deps: Pick<ReceiptDeps, "db" | "clock">,
  session: ClientIdentity,
  frame: Frame,
): Promise<void> {
  const message = frame.message as { id?: string } | undefined;
  if (!message?.id) return;
  await insertMessageDelivery(deps.db, message.id, session.userId, deps.clock());
}
