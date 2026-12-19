import { z } from "zod";
import type { Db } from "../../../platform/db.js";
import { HttpError } from "../../../platform/errors.js";
import type { EventBus } from "../../../platform/events/bus.js";
import { FrameError, MAX_FRAME_BYTES, type FrameInput } from "../../../platform/realtime/protocol.js";
import {
  decideOutcome,
  isLiveState,
  nextParticipantState,
  shouldFinish,
  type CallOutcome,
  type EndReason,
  type ParticipantState,
} from "../domain/call-machine.js";
import { callsRepo, type CallRow, type ParticipantRow } from "../infra/calls.repo.js";
import type { CommsAuthz } from "./authz.js";
import type { CommsWsRouter } from "./ws-handlers.js";

/** Silence window before the only joined participant of a call is declared lost (T-COMM-17 step 6). */
export const CALL_DISCONNECT_GRACE_MS = 20_000;

export interface CallHub {
  isOnline(userId: string): boolean;
  sendToUser(userId: string, frame: FrameInput): Promise<unknown>;
  onPresence?(listener: (change: { userId: string; familyId: string; online: boolean }) => void): void;
}

/** Structured logger; call code logs ids and outcomes only, never SDP or ICE candidates. */
export interface CallLogger {
  debug(fields: Record<string, unknown>, msg: string): void;
}

export interface RingingInfo {
  callId: string;
  familyId: string;
  initiatorId: string;
  mode: string;
  startedAt: Date;
  recipientIds: string[];
}

export interface CallsDeps {
  db: Db;
  bus: EventBus;
  clock: () => Date;
  hub: CallHub;
  authz: Pick<CommsAuthz, "assertFamilyMember">;
  /** Flag `comms.group_calls` (T-COMM-19); off allows a single recipient. */
  groupCallsEnabled?: () => Promise<boolean>;
  /** Called after `call.invite` frames went out, with the recipients that are ringing (T-COMM-18: push and ring timeout). */
  onRinging?: (info: RingingInfo) => Promise<void>;
  disconnectGraceMs?: number;
  logger?: CallLogger;
  onError?: (err: unknown, what: string) => void;
}

export interface CallsService {
  /** True while the user rings or is joined in an unfinished call. */
  hasLiveCall(userId: string): Promise<boolean>;
  stop(): void;
}

/** Group calls: up to four people in total, so at most three invitees (T-COMM-19). */
export const MAX_INVITEES = 3;

const Uuid = z.uuid();
const InviteSchema = z.object({
  familyId: Uuid,
  to: z.array(Uuid).min(1).max(MAX_INVITEES),
  mode: z.enum(["video", "audio"]).default("video"),
});
const EndSchema = z.object({ reason: z.enum(["hangup", "failed"]).default("hangup") });
const OfferSchema = z.object({ to: Uuid, sdp: z.string().min(1) });
const IceSchema = z.object({ to: Uuid, candidate: z.unknown().refine((c) => c !== undefined && c !== null) });

function parse<S extends z.ZodType>(schema: S, frame: unknown): z.infer<S> {
  // The size limit is per frame (16 KB), counted on the JSON text.
  if (Buffer.byteLength(JSON.stringify(frame)) > MAX_FRAME_BYTES) throw new FrameError("invalid");
  const r = schema.safeParse(frame);
  if (!r.success) throw new FrameError("invalid");
  return r.data;
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

interface Notice {
  userId: string;
  frame: FrameInput;
}

interface Ended {
  outcome: CallOutcome;
}

/** Ends the session inside the transaction: settles participants, writes the outcome, publishes the event. */
export async function finishCallSession(
  deps: { bus: EventBus; logger?: CallLogger },
  tx: Tx,
  call: CallRow,
  participants: ParticipantRow[],
  reason: EndReason,
  endedBy: string | null,
  at: Date,
): Promise<Ended> {
  const answered = call.answeredAt !== null;
  const outcome = decideOutcome({
    answered,
    reason,
    endedByInitiator: endedBy === call.initiatorId,
    invitees: participants.filter((p) => p.userId !== call.initiatorId).map((p) => p.state),
  });
  await callsRepo.settleParticipants(tx, call.id, ["invited", "ringing"], "missed", at);
  await callsRepo.settleParticipants(tx, call.id, ["joined"], "left", at);
  await callsRepo.finish(tx, call.id, outcome, at);
  const durationSec = answered ? Math.max(0, Math.floor((at.getTime() - call.answeredAt!.getTime()) / 1000)) : 0;
  await deps.bus.publish(
    tx,
    "comms.CallEnded.v1",
    { callId: call.id, familyId: call.familyId, outcome, durationSec },
    { familyId: call.familyId, occurredAt: at },
  );
  deps.logger?.debug({ callId: call.id, outcome, durationSec }, "comms: call ended");
  return { outcome };
}

/** Binds the `call.*` client frames to the call state machine (SRS §5.4, FR-VIDEO-01, -03, -05). */
export function bindCallFrames(router: CommsWsRouter, deps: CallsDeps): CallsService {
  const { db, bus, clock, hub, authz } = deps;
  const graceMs = deps.disconnectGraceMs ?? CALL_DISCONNECT_GRACE_MS;
  const lostTimers = new Map<string, NodeJS.Timeout>();

  async function deliver(notices: Notice[]): Promise<void> {
    await Promise.all(
      notices.map(async (n) => {
        try {
          await hub.sendToUser(n.userId, n.frame);
        } catch (err) {
          deps.onError?.(err, "call frame delivery");
        }
      }),
    );
  }

  const finishSession = (
    tx: Tx,
    call: CallRow,
    participants: ParticipantRow[],
    reason: EndReason,
    endedBy: string | null,
    at: Date,
  ): Promise<Ended> =>
    finishCallSession(
      { bus, ...(deps.logger ? { logger: deps.logger } : {}) },
      tx,
      call,
      participants,
      reason,
      endedBy,
      at,
    );

  /** Frames for everybody still in the call when it ends: ringers are cancelled, joined people are told. */
  function endNotices(call: CallRow, before: ParticipantRow[], by: string, reason: string): Notice[] {
    return before
      .filter((p) => p.userId !== by && isLiveState(p.state))
      .map((p) => ({
        userId: p.userId,
        frame:
          p.state === "ringing"
            ? { t: "call.cancel", callId: call.id }
            : { t: "call.end", callId: call.id, by, reason },
      }));
  }

  // ---- call.invite ----
  router.handle("call.invite", async ({ session, frame }) => {
    const body = parse(InviteSchema, frame);
    const callId = frame.callId;
    if (body.familyId !== session.familyId) throw new FrameError("forbidden");
    const to = [...new Set(body.to)];
    if (to.length !== body.to.length || to.includes(session.userId)) throw new FrameError("invalid");
    if (to.length > 1 && !(await deps.groupCallsEnabled?.())) throw new FrameError("forbidden");
    for (const userId of to) {
      try {
        await authz.assertFamilyMember(body.familyId, userId);
      } catch (e) {
        if (e instanceof HttpError && (e.status === 404 || e.status === 403)) throw new FrameError("forbidden");
        throw e;
      }
    }

    const at = clock();
    const result = await db.transaction(async (tx) => {
      await callsRepo.lockUsers(tx, [session.userId, ...to]);
      if (await callsRepo.findLiveCallId(tx, session.userId)) throw new FrameError("busy");
      const busy: string[] = [];
      for (const userId of to) if (await callsRepo.findLiveCallId(tx, userId)) busy.push(userId);
      const free = to.filter((u) => !busy.includes(u));

      const created = await callsRepo.insertSession(tx, {
        id: callId,
        familyId: body.familyId,
        initiatorId: session.userId,
        mode: body.mode,
        startedAt: at,
      });
      if (!created) throw new FrameError("invalid");
      await callsRepo.insertParticipants(tx, callId, [
        { userId: session.userId, state: "joined", joinedAt: at },
        ...free.map((userId) => ({ userId, state: "ringing" as const })),
        ...busy.map((userId) => ({ userId, state: "declined" as const })),
      ]);
      if (free.length === 0) {
        const call = (await callsRepo.findSession(tx, callId))!;
        const participants = await callsRepo.listParticipants(tx, callId);
        await finishSession(tx, call, participants, "busy", null, at);
      } else {
        await bus.publish(
          tx,
          "comms.CallInvited.v1",
          { callId, familyId: body.familyId, initiatorId: session.userId, recipientIds: free },
          { familyId: body.familyId, occurredAt: at },
        );
      }
      return { busy, free };
    });

    deps.logger?.debug({ callId, ringing: result.free.length, busy: result.busy.length }, "comms: call invited");
    await deliver([
      ...result.free.map((userId) => ({
        userId,
        frame: { t: "call.invite", callId, from: session.userId, mode: body.mode },
      })),
      ...result.busy.map((userId) => ({
        userId: session.userId,
        frame: { t: "call.rejected", callId, to: userId, reason: "busy" },
      })),
    ]);
    if (result.free.length > 0 && deps.onRinging) {
      try {
        await deps.onRinging({
          callId,
          familyId: body.familyId,
          initiatorId: session.userId,
          mode: body.mode,
          startedAt: at,
          recipientIds: result.free,
        });
      } catch (err) {
        deps.onError?.(err, "call ring");
      }
    }
  });

  // ---- call.accept / call.join: a participant enters the call; everybody already joined is told ----
  for (const type of ["call.accept", "call.join"] as const) {
    router.handle(type, async ({ session, frame }) => {
      const callId = frame.callId;
      const at = clock();
      const notices = await db.transaction(async (tx): Promise<Notice[]> => {
        await callsRepo.lockUsers(tx, [session.userId]);
        const { call, participants, me } = await load(tx, callId, session.userId);
        if (me.state === "joined") return [];
        const next = nextParticipantState(me.state, type === "call.join" ? "join" : "accept");
        if (!next) throw new FrameError("invalid");
        const other = await callsRepo.findLiveCallId(tx, session.userId);
        if (other && other !== callId) throw new FrameError("busy");
        await callsRepo.setParticipant(tx, callId, session.userId, next, at);
        await callsRepo.markAnswered(tx, callId, at);
        const out: Notice[] = [];
        if (type === "call.accept") {
          out.push({ userId: call.initiatorId, frame: { t: "call.accepted", callId, by: session.userId } });
        }
        for (const p of participants) {
          if (p.state !== "joined" || p.userId === session.userId) continue;
          out.push({
            userId: p.userId,
            frame: { t: "call.participant", callId, userId: session.userId, state: "joined" },
          });
        }
        return out;
      });
      await deliver(notices);
    });
  }

  router.handle("call.reject", async ({ session, frame }) => {
    const callId = frame.callId;
    const at = clock();
    const notices = await db.transaction(async (tx): Promise<Notice[]> => {
      const { call, participants, me } = await load(tx, callId, session.userId);
      const next = nextParticipantState(me.state, "reject");
      if (!next) throw new FrameError("invalid");
      await callsRepo.setParticipant(tx, callId, session.userId, next, at);
      const after = participants.map((p) => (p.userId === session.userId ? { ...p, state: next } : p));
      const out: Notice[] = [
        { userId: call.initiatorId, frame: { t: "call.rejected", callId, to: session.userId, reason: "declined" } },
      ];
      if (shouldFinishNow(call, after)) {
        await finishSession(tx, call, after, "declined", session.userId, at);
        out.push(...endNotices(call, after, session.userId, "declined"));
      }
      return out;
    });
    await deliver(notices);
  });

  // ---- call.end ----
  router.handle("call.end", async ({ session, frame }) => {
    const { reason } = parse(EndSchema, frame);
    const callId = frame.callId;
    const at = clock();
    const notices = await db.transaction(async (tx): Promise<Notice[]> => {
      const { call, participants, me } = await load(tx, callId, session.userId);
      if (me.state === "ringing" || me.state === "invited") {
        // A callee who ends before answering is declining.
        const after = participants.map((p) => (p.userId === session.userId ? { ...p, state: "declined" as const } : p));
        await callsRepo.setParticipant(tx, callId, session.userId, "declined", at);
        const out: Notice[] = [
          { userId: call.initiatorId, frame: { t: "call.rejected", callId, to: session.userId, reason: "declined" } },
        ];
        if (shouldFinishNow(call, after)) {
          await finishSession(tx, call, after, "declined", session.userId, at);
          out.push(...endNotices(call, after, session.userId, "declined"));
        }
        return out;
      }
      const next = nextParticipantState(me.state, "leave");
      if (!next) throw new FrameError("invalid");
      await callsRepo.setParticipant(tx, callId, session.userId, next, at);
      const after = participants.map((p) => (p.userId === session.userId ? { ...p, state: next } : p));
      const notices = endNotices(call, participants, session.userId, reason);
      if (reason === "failed" || shouldFinishNow(call, after)) {
        await finishSession(tx, call, after, reason === "failed" ? "failed" : "hangup", session.userId, at);
        return notices;
      }
      return notices.filter((n) => n.frame.t === "call.end");
    });
    clearLost(session.userId);
    await deliver(notices);
  });

  // ---- call.offer / call.answer / call.ice: relayed between current participants, never stored or logged ----
  for (const type of ["call.offer", "call.answer", "call.ice"] as const) {
    router.handle(type, async ({ session, frame }) => {
      const body = parse(type === "call.ice" ? IceSchema : OfferSchema, frame) as {
        to: string;
        sdp?: string;
        candidate?: unknown;
      };
      const callId = frame.callId;
      const call = await callsRepo.findSession(db, callId);
      if (!call || call.endedAt) throw new FrameError("not_found");
      const participants = await callsRepo.listParticipants(db, callId);
      const from = participants.find((p) => p.userId === session.userId);
      const peer = participants.find((p) => p.userId === body.to);
      if (!from || from.state !== "joined" || !peer || !isLiveState(peer.state) || body.to === session.userId) {
        throw new FrameError("forbidden");
      }
      await hub.sendToUser(body.to, {
        t: type,
        callId,
        from: session.userId,
        ...(body.sdp !== undefined ? { sdp: body.sdp } : {}),
        ...(body.candidate !== undefined ? { candidate: body.candidate } : {}),
      });
    });
  }

  // ---- connection loss of the only joined participant ----
  function clearLost(userId: string): void {
    const timer = lostTimers.get(userId);
    if (timer) clearTimeout(timer);
    lostTimers.delete(userId);
  }

  async function failLostCall(userId: string): Promise<void> {
    lostTimers.delete(userId);
    if (hub.isOnline(userId)) return;
    const at = clock();
    const notices = await db.transaction(async (tx): Promise<Notice[]> => {
      await callsRepo.lockUsers(tx, [userId]);
      const callId = await callsRepo.findLiveCallId(tx, userId);
      if (!callId) return [];
      const call = await callsRepo.lockSession(tx, callId);
      if (!call || call.endedAt) return [];
      const participants = await callsRepo.listParticipants(tx, callId);
      const joined = participants.filter((p) => p.state === "joined");
      if (joined.length !== 1 || joined[0]!.userId !== userId) return [];
      const notices = endNotices(call, participants, userId, "failed");
      await finishSession(tx, call, participants, "failed", userId, at);
      return notices;
    });
    await deliver(notices);
  }

  hub.onPresence?.(({ userId, online }) => {
    if (online) return clearLost(userId);
    void (async () => {
      try {
        const callId = await callsRepo.findLiveCallId(db, userId);
        if (!callId) return;
        const participants = await callsRepo.listParticipants(db, callId);
        const joined = participants.filter((p) => p.state === "joined");
        if (joined.length !== 1 || joined[0]!.userId !== userId) return;
        if (hub.isOnline(userId)) return;
        clearLost(userId);
        const timer = setTimeout(() => {
          failLostCall(userId).catch((err) => deps.onError?.(err, "call disconnect timeout"));
        }, graceMs);
        timer.unref?.();
        lostTimers.set(userId, timer);
      } catch (err) {
        deps.onError?.(err, "call disconnect watch");
      }
    })();
  });

  return {
    hasLiveCall: async (userId) => (await callsRepo.findLiveCallId(db, userId)) !== null,
    stop() {
      for (const timer of lostTimers.values()) clearTimeout(timer);
      lostTimers.clear();
    },
  };
}

function shouldFinishNow(call: CallRow, participants: ParticipantRow[]): boolean {
  return shouldFinish({
    answered: call.answeredAt !== null,
    joined: participants.filter((p) => p.state === "joined").length,
    ringing: participants.filter((p) => p.state === "ringing").length,
  });
}

/** Locks an unfinished call and the caller's participant row: `not_found` if unknown or over, `forbidden` for strangers. */
async function load(tx: Tx, callId: string, userId: string) {
  const call = await callsRepo.lockSession(tx, callId);
  if (!call || call.endedAt) throw new FrameError("not_found");
  const participants = await callsRepo.listParticipants(tx, callId);
  const me = participants.find((p) => p.userId === userId);
  if (!me) throw new FrameError("forbidden");
  return { call, participants, me: me as ParticipantRow & { state: ParticipantState } };
}
