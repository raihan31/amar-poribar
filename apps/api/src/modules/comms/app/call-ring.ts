import { z } from "zod";
import type { Db } from "../../../platform/db.js";
import type { EventBus } from "../../../platform/events/bus.js";
import { defineJob, type JobDefinition } from "../../../platform/jobs/define.js";
import type { Jobs } from "../../../platform/jobs/jobs.js";
import type { FrameInput } from "../../../platform/realtime/protocol.js";
import type { NotifyInput } from "../../notifications/index.js";
import { shouldFinish } from "../domain/call-machine.js";
import { callsRepo, type CallRow } from "../infra/calls.repo.js";
import { finishCallSession, type RingingInfo } from "./calls.js";

export const CALL_RING_TIMEOUT_JOB = "comms.call-ring-timeout";
/** An unanswered call ends as missed after this long (FR-VIDEO-04). */
export const RING_TIMEOUT_SECONDS = 45;

export interface CallRingDeps {
  db: Db;
  bus: EventBus;
  clock: () => Date;
  /** Absent on a worker without a WebSocket hub: frames are then skipped and the push still goes out. */
  hub?:
    { isOnline(userId: string): boolean; sendToUser(userId: string, frame: FrameInput): Promise<unknown> } | undefined;
  jobs: Pick<Jobs, "send">;
  notify(input: NotifyInput): Promise<unknown>;
  /** Display name (else phone) of the caller. */
  getUserName(userId: string): Promise<string>;
  onError?: (err: unknown, what: string) => void;
}

export interface CallState {
  callId: string;
  state: "ringing" | "active" | "ended";
  initiator: string;
  startedAt: string;
  ringExpiresAt: string;
}

export interface CallRing {
  /** Push to callees without a socket and arm the 45 s ring timeout. */
  onRinging(info: RingingInfo): Promise<void>;
  /** The job body: marks still-ringing participants missed, ends an unanswered call as missed. Idempotent. */
  expire(callId: string): Promise<void>;
  job: JobDefinition;
  /** `GET /v1/calls/:callId`; null unless the user takes part in the call. */
  getState(callId: string, userId: string): Promise<CallState | null>;
}

const ringExpiry = (call: CallRow): Date => new Date(call.startedAt.getTime() + RING_TIMEOUT_SECONDS * 1000);

export function createCallRing(deps: CallRingDeps): CallRing {
  const { db, hub } = deps;
  const onError = deps.onError ?? (() => {});

  async function send(userId: string, frame: FrameInput): Promise<void> {
    if (!hub) return;
    try {
      await hub.sendToUser(userId, frame);
    } catch (err) {
      onError(err, "call ring frame");
    }
  }

  async function onRinging(info: RingingInfo): Promise<void> {
    const offline = info.recipientIds.filter((id) => !hub?.isOnline(id));
    if (offline.length > 0) {
      const callerName = await deps.getUserName(info.initiatorId);
      try {
        // Never downgraded by quiet hours: the notifier exempts high-priority `call_incoming` (T-NOTIF-05).
        await deps.notify({
          userIds: offline,
          familyId: info.familyId,
          kind: "call_incoming",
          params: { sender: callerName },
          data: {
            callId: info.callId,
            callerId: info.initiatorId,
            callerName,
            startedAt: info.startedAt.toISOString(),
          },
          push: { priority: "high", channel: "calls" },
          skipInbox: true,
        });
      } catch (err) {
        onError(err, "incoming call push");
      }
    }
    await deps.jobs.send(
      CALL_RING_TIMEOUT_JOB,
      { callId: info.callId },
      { startAfter: RING_TIMEOUT_SECONDS, singletonKey: info.callId },
    );
  }

  async function expire(callId: string): Promise<void> {
    const at = deps.clock();
    const done = await db.transaction(async (tx) => {
      const call = await callsRepo.lockSession(tx, callId);
      if (!call || call.endedAt) return null;
      // Inline job runners (tests) ignore `startAfter`: never end a call before its ring time is over.
      if (at < ringExpiry(call)) return null;
      const participants = await callsRepo.listParticipants(tx, callId);
      const ringing = participants.filter((p) => p.state === "ringing" || p.state === "invited");
      if (ringing.length === 0) return null;
      const after = participants.map((p) => (ringing.includes(p) ? { ...p, state: "missed" as const } : p));
      const answered = call.answeredAt !== null;
      const joinedUsers = participants.filter((p) => p.state === "joined").map((p) => p.userId);
      const finishes = shouldFinish({ answered, joined: joinedUsers.length, ringing: 0 });
      if (finishes) {
        await finishCallSession(deps, tx, call, after, answered ? "hangup" : "timeout", null, at);
      } else {
        await callsRepo.settleParticipants(tx, callId, ["invited", "ringing"], "missed", at);
      }
      return { call, missed: ringing.map((p) => p.userId), joinedUsers, finishes, answered };
    });
    if (!done) return;
    const { call, missed } = done;
    for (const userId of missed) await send(userId, { t: "call.cancel", callId });
    if (done.finishes) {
      for (const userId of done.joinedUsers) {
        await send(userId, { t: "call.end", callId, by: call.initiatorId, reason: "timeout" });
      }
    }
    if (done.answered) return;
    const callerName = await deps.getUserName(call.initiatorId);
    try {
      await deps.notify({
        userIds: missed,
        familyId: call.familyId,
        kind: "call_missed",
        params: { sender: callerName },
        data: {
          callId,
          callerId: call.initiatorId,
          callerName,
          startedAt: call.startedAt.toISOString(),
        },
        dedupeKey: `call_missed:${callId}`,
      });
    } catch (err) {
      onError(err, "missed call notice");
    }
  }

  const job = defineJob({
    name: CALL_RING_TIMEOUT_JOB,
    schema: z.object({ callId: z.uuid() }),
    handler: ({ callId }) => expire(callId),
  });

  return {
    onRinging,
    expire,
    job,
    async getState(callId, userId) {
      const call = await callsRepo.findSession(db, callId);
      if (!call) return null;
      const participants = await callsRepo.listParticipants(db, callId);
      if (!participants.some((p) => p.userId === userId)) return null;
      return {
        callId,
        state: call.endedAt ? "ended" : call.answeredAt ? "active" : "ringing",
        initiator: call.initiatorId,
        startedAt: call.startedAt.toISOString(),
        ringExpiresAt: ringExpiry(call).toISOString(),
      };
    },
  };
}
