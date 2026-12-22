import { describe, expect, it } from "vitest";
import {
  ERASURE_GRACE_MS,
  ERASURE_STEPS,
  IllegalErasureTransition,
  graceElapsed,
  isTerminal,
  stateOfStatus,
  statusOf,
  stepOf,
  transition,
  type ErasureEvent,
  type ErasureState,
} from "./erasure-machine.js";

describe("erasure machine", () => {
  it("follows requested -> executing -> done", () => {
    expect(transition("requested", "start")).toBe("executing");
    expect(transition("executing", "complete")).toBe("done");
  });

  it("allows cancelling only during the grace period", () => {
    expect(transition("requested", "cancel")).toBe("cancelled");
    expect(() => transition("executing", "cancel")).toThrow(IllegalErasureTransition);
  });

  it("rejects every other transition", () => {
    const legal = new Set(["requested:start", "requested:cancel", "executing:complete"]);
    const states: ErasureState[] = ["requested", "executing", "done", "cancelled"];
    const events: ErasureEvent[] = ["start", "complete", "cancel"];
    for (const s of states) {
      for (const e of events) {
        if (legal.has(`${s}:${e}`)) continue;
        expect(() => transition(s, e), `${s}:${e}`).toThrow(IllegalErasureTransition);
      }
    }
  });

  it("done and cancelled are terminal", () => {
    expect(isTerminal("done")).toBe(true);
    expect(isTerminal("cancelled")).toBe(true);
    expect(isTerminal("requested")).toBe(false);
    expect(isTerminal("executing")).toBe(false);
  });

  it("maps to request status and admin step", () => {
    expect(statusOf("requested")).toBe("open");
    expect(statusOf("executing")).toBe("in_progress");
    expect(stateOfStatus("in_progress")).toBe("executing");
    expect(() => stateOfStatus("rejected")).toThrow();
    expect(stepOf("requested")).toBe("grace");
    expect(stepOf("executing")).toBe("executing");
    expect(stepOf("done")).toBe("done");
    for (const s of ["requested", "executing", "done", "cancelled"] as const) {
      expect(ERASURE_STEPS).toContain(stepOf(s));
    }
  });

  it("grace is 30 days and elapses at the boundary", () => {
    const at = new Date("2026-01-01T00:00:00Z");
    const until = new Date(at.getTime() + ERASURE_GRACE_MS);
    expect(ERASURE_GRACE_MS).toBe(30 * 24 * 3600_000);
    expect(graceElapsed(until, new Date(until.getTime() - 1))).toBe(false);
    expect(graceElapsed(until, until)).toBe(true);
  });
});
