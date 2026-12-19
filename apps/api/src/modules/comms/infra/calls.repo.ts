import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Executor } from "./conversations.repo.js";
import type { CallOutcome, ParticipantState } from "../domain/call-machine.js";
import { callParticipants, callSessions } from "../schema.js";

export interface CallRow {
  id: string;
  familyId: string;
  initiatorId: string;
  mode: string;
  startedAt: Date;
  answeredAt: Date | null;
  endedAt: Date | null;
  outcome: string | null;
}

export interface ParticipantRow {
  userId: string;
  state: ParticipantState;
}

const sessionCols = {
  id: callSessions.id,
  familyId: callSessions.familyId,
  initiatorId: callSessions.initiatorId,
  mode: callSessions.mode,
  startedAt: callSessions.startedAt,
  answeredAt: callSessions.answeredAt,
  endedAt: callSessions.endedAt,
  outcome: callSessions.outcome,
};

/** The only file (with schema.ts) that reads or writes `comms.call_sessions` and `call_participants` (T-COMM-17). No SDP or ICE is stored. */
export const callsRepo = {
  /** Serialises busy checks per user for the rest of the transaction (no unique index can express "one live call"). */
  async lockUsers(x: Executor, userIds: readonly string[]): Promise<void> {
    for (const id of [...userIds].sort()) await x.execute(sql`select pg_advisory_xact_lock(hashtext(${"call:" + id}))`);
  },

  async insertSession(
    x: Executor,
    row: { id: string; familyId: string; initiatorId: string; mode: string; startedAt: Date },
  ): Promise<boolean> {
    const rows = await x.insert(callSessions).values(row).onConflictDoNothing().returning({ id: callSessions.id });
    return rows.length > 0;
  },

  async insertParticipants(
    x: Executor,
    callId: string,
    rows: Array<{ userId: string; state: ParticipantState; joinedAt?: Date }>,
  ): Promise<void> {
    await x.insert(callParticipants).values(rows.map((r) => ({ callId, ...r })));
  },

  /** Locks the session row so concurrent accept/reject/end serialise. */
  async lockSession(x: Executor, callId: string): Promise<CallRow | null> {
    const [row] = await x.select(sessionCols).from(callSessions).where(eq(callSessions.id, callId)).for("update");
    return row ?? null;
  },

  async findSession(x: Executor, callId: string): Promise<CallRow | null> {
    const [row] = await x.select(sessionCols).from(callSessions).where(eq(callSessions.id, callId));
    return row ?? null;
  },

  async listParticipants(x: Executor, callId: string): Promise<ParticipantRow[]> {
    const rows = await x
      .select({ userId: callParticipants.userId, state: callParticipants.state })
      .from(callParticipants)
      .where(eq(callParticipants.callId, callId));
    return rows as ParticipantRow[];
  },

  async setParticipant(x: Executor, callId: string, userId: string, state: ParticipantState, at: Date): Promise<void> {
    await x
      .update(callParticipants)
      .set({
        state,
        ...(state === "joined" ? { joinedAt: at } : {}),
        ...(state === "left" ? { leftAt: at } : {}),
      })
      .where(and(eq(callParticipants.callId, callId), eq(callParticipants.userId, userId)));
  },

  /** Moves every participant in one of `from` to `to` (end of call: leftover ringers become `missed`). */
  async settleParticipants(
    x: Executor,
    callId: string,
    from: readonly ParticipantState[],
    to: ParticipantState,
    at: Date,
  ): Promise<void> {
    await x
      .update(callParticipants)
      .set({ state: to, ...(to === "left" ? { leftAt: at } : {}) })
      .where(and(eq(callParticipants.callId, callId), inArray(callParticipants.state, [...from])));
  },

  async markAnswered(x: Executor, callId: string, at: Date): Promise<void> {
    await x
      .update(callSessions)
      .set({ answeredAt: at })
      .where(and(eq(callSessions.id, callId), isNull(callSessions.answeredAt)));
  },

  async finish(x: Executor, callId: string, outcome: CallOutcome, at: Date): Promise<void> {
    await x.update(callSessions).set({ outcome, endedAt: at }).where(eq(callSessions.id, callId));
  },

  /** The unfinished call the user is ringing or joined in, if any. */
  async findLiveCallId(x: Executor, userId: string): Promise<string | null> {
    const [row] = await x
      .select({ id: callSessions.id })
      .from(callParticipants)
      .innerJoin(callSessions, eq(callSessions.id, callParticipants.callId))
      .where(
        and(
          eq(callParticipants.userId, userId),
          inArray(callParticipants.state, ["joined", "ringing"]),
          isNull(callSessions.endedAt),
        ),
      )
      .limit(1);
    return row?.id ?? null;
  },
};
