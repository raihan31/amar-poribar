/**
 * Call state machine (FR-VIDEO-01, -03; T-COMM-17). Pure: no I/O. Per participant
 * `invited -> ringing -> joined | declined | missed`, and `joined -> left`.
 */

export const PARTICIPANT_STATES = ["invited", "ringing", "joined", "declined", "missed", "left"] as const;
export type ParticipantState = (typeof PARTICIPANT_STATES)[number];

export type ParticipantEvent = "ring" | "accept" | "reject" | "timeout" | "leave" | "join";

export const CALL_OUTCOMES = ["completed", "missed", "declined", "busy", "failed", "cancelled"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

const TRANSITIONS: Record<ParticipantState, Partial<Record<ParticipantEvent, ParticipantState>>> = {
  invited: { ring: "ringing", accept: "joined", join: "joined", reject: "declined", timeout: "missed" },
  ringing: { accept: "joined", join: "joined", reject: "declined", timeout: "missed" },
  joined: { leave: "left" },
  declined: {},
  // A participant who missed the ring may still join while the session is unfinished (T-COMM-19).
  missed: { join: "joined" },
  left: {},
};

/** The next state, or null when the event is not allowed in this state. */
export function nextParticipantState(state: ParticipantState, event: ParticipantEvent): ParticipantState | null {
  return TRANSITIONS[state][event] ?? null;
}

/** A participant who still occupies a call (busy detection). */
export function isLiveState(state: ParticipantState): boolean {
  return state === "ringing" || state === "joined";
}

export type EndReason = "hangup" | "failed" | "declined" | "timeout" | "busy";

export interface OutcomeInput {
  /** `answered_at` is set. */
  answered: boolean;
  reason: EndReason;
  /** The user who ended the call is the initiator. */
  endedByInitiator: boolean;
  /** States of the invited (non-initiator) participants at the moment of ending. */
  invitees: readonly ParticipantState[];
}

/** Session outcome rules: failed and busy win, then answered calls complete, then who gave up first. */
export function decideOutcome(i: OutcomeInput): CallOutcome {
  if (i.reason === "failed") return "failed";
  if (i.reason === "busy") return "busy";
  if (i.answered) return "completed";
  if (i.reason === "timeout") return "missed";
  if (i.reason === "declined" || (i.invitees.length > 0 && i.invitees.every((s) => s === "declined"))) {
    return "declined";
  }
  return i.endedByInitiator ? "cancelled" : "missed";
}

/**
 * After a participant left, declined or timed out: is the session over? An answered call needs two people;
 * an unanswered one lasts while somebody is still ringing.
 */
export function shouldFinish(c: { answered: boolean; joined: number; ringing: number }): boolean {
  return c.answered ? c.joined < 2 : c.ringing === 0 || c.joined === 0;
}
