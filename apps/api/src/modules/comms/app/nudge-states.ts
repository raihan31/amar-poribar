import type { NudgeReply, NudgeState, NudgeStateResponse } from "@amar-poribar/shared";
import type { Db } from "../../../platform/db.js";
import { notFound } from "../../../platform/errors.js";
import type { EventBus } from "../../../platform/events/bus.js";
import type { FrameInput } from "../../../platform/realtime/protocol.js";
import type { NotifyInput } from "../../notifications/index.js";
import { lockRecipientNudge, updateNudgeState } from "../infra/nudges-repo.js";

export interface NudgeHub {
  isOnline(userId: string): boolean;
  sendToUser(userId: string, frame: FrameInput): Promise<unknown>;
}

export interface NudgeStateDeps {
  db: Db;
  bus: EventBus;
  clock: () => Date;
  hub?: NudgeHub | undefined;
  getSenderName(userId: string): Promise<string>;
  notify(input: NotifyInput): Promise<unknown>;
  onError?: (err: unknown, what: string) => void;
}

type NudgeStateAction = { state: "delivered" | "seen" } | { state: "replied"; reply: NudgeReply };

const STATE_ORDER: Record<NudgeState, number> = { sent: 0, delivered: 1, seen: 2, replied: 3 };
const REPLY_TEXT: Record<NudgeReply, string> = { coming: "আসছি", later: "পরে বলছি", call: "ফোন করছি" };

/** Only the recipient may advance the state, and the durable event commits with each actual change. */
export async function changeNudgeState(
  deps: NudgeStateDeps,
  nudgeId: string,
  recipientId: string,
  action: NudgeStateAction,
): Promise<NudgeStateResponse> {
  const change = await deps.db.transaction(async (tx) => {
    const nudge = await lockRecipientNudge(tx, nudgeId, recipientId);
    if (!nudge) throw notFound("Buzz not found");
    const { id, senderId, familyId } = nudge;

    if (STATE_ORDER[action.state] <= STATE_ORDER[nudge.state]) {
      return { response: { id, state: nudge.state, reply: nudge.reply } satisfies NudgeStateResponse };
    }

    const at = deps.clock();
    const state = action.state;
    const reply = action.state === "replied" ? action.reply : null;
    await updateNudgeState(tx, id, {
      state,
      ...(state === "delivered" ? { deliveredAt: at } : {}),
      ...(state === "seen" ? { seenAt: at } : {}),
      ...(state === "replied" ? { repliedAt: at, reply } : {}),
    });
    const payload = { nudgeId: id, state, ...(reply === null ? {} : { reply }) };
    await deps.bus.publish(tx, "comms.NudgeStateChanged.v1", payload, { familyId, occurredAt: at });
    const response: NudgeStateResponse = { id, state, reply, ...(reply === "call" ? { startCall: true } : {}) };
    return { response, delivery: { familyId, senderId, payload } };
  });

  if (change.delivery) {
    const { familyId, senderId, payload } = change.delivery;
    try {
      const online = deps.hub?.isOnline(senderId);
      await deps.hub?.sendToUser(senderId, { t: "nudge.state", ...payload });
      if (online) return change.response;
    } catch (err) {
      deps.onError?.(err, "nudge state socket send");
    }

    if (payload.reply) {
      try {
        const sender = await deps.getSenderName(recipientId);
        const phrase = REPLY_TEXT[payload.reply];
        await deps.notify({
          kind: "nudge",
          familyId,
          userIds: [senderId],
          params: { sender, phrase },
          dedupeKey: `nudge-reply:${nudgeId}`,
          // A reply opens the inbox, with no incoming-buzz actions.
          data: { ...payload, type: "nudge_reply", title: sender, body: phrase },
        });
      } catch (err) {
        deps.onError?.(err, "nudge reply notify");
      }
    }
  }
  return change.response;
}
