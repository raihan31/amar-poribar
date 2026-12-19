/**
 * Erasure request state machine (FR-PRIV-04). Pure: no database, no clock.
 *
 *   requested (disabled, grace running) -> executing -> done
 *   requested -> cancelled
 *
 * The states map onto `privacy.requests.status` (`open`, `in_progress`, `done`, `cancelled`); `step` is the finer
 * label the admin queue shows (FR-PRIV-05).
 */
export type ErasureState = "requested" | "executing" | "done" | "cancelled";
export type ErasureEvent = "start" | "complete" | "cancel";

export const ERASURE_STEPS = [
  "identity_checked",
  "owner_transfer_needed",
  "export_offered",
  "grace",
  "executing",
  "confirmation_sent",
  "done",
] as const;
export type ErasureStep = (typeof ERASURE_STEPS)[number];

const DAY_MS = 24 * 3600_000;
/** Grace period between the request and the erasure (FR-PRIV-04). */
export const ERASURE_GRACE_MS = 30 * DAY_MS;
/** After this long in `executing`, the request is marked done and slow modules are retried (T-PRIV-03 step 4d). */
export const ERASURE_EXECUTE_LIMIT_MS = 6 * 3600_000;
/** Slow modules are retried until this long after execution started; then they are flagged in system health. */
export const ERASURE_RETRY_WINDOW_MS = 24 * 3600_000;

export class IllegalErasureTransition extends Error {
  constructor(
    readonly from: ErasureState,
    readonly event: ErasureEvent,
  ) {
    super(`illegal erasure transition: ${event} from ${from}`);
  }
}

const TABLE: Record<ErasureState, Partial<Record<ErasureEvent, ErasureState>>> = {
  requested: { start: "executing", cancel: "cancelled" },
  executing: { complete: "done" },
  done: {},
  cancelled: {},
};

/** The next state, or throws {@link IllegalErasureTransition}. */
export function transition(from: ErasureState, event: ErasureEvent): ErasureState {
  const to = TABLE[from][event];
  if (!to) throw new IllegalErasureTransition(from, event);
  return to;
}

export const isTerminal = (s: ErasureState): boolean => s === "done" || s === "cancelled";

const STATUS: Record<ErasureState, string> = {
  requested: "open",
  executing: "in_progress",
  done: "done",
  cancelled: "cancelled",
};
const STEP: Record<ErasureState, ErasureStep> = {
  requested: "grace",
  executing: "executing",
  done: "done",
  cancelled: "grace",
};

export const statusOf = (s: ErasureState): string => STATUS[s];
export const stepOf = (s: ErasureState): ErasureStep => STEP[s];

export function stateOfStatus(status: string): ErasureState {
  const found = (Object.keys(STATUS) as ErasureState[]).find((k) => STATUS[k] === status);
  if (!found) throw new Error(`not an erasure status: ${status}`);
  return found;
}

/** True once the grace period is over and the sweep may start executing. */
export const graceElapsed = (graceUntil: Date, now: Date): boolean => graceUntil.getTime() <= now.getTime();
