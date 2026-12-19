import { describe, expect, it } from "vitest";
import {
  decideOutcome,
  isLiveState,
  nextParticipantState,
  shouldFinish,
  type ParticipantEvent,
  type ParticipantState,
} from "./call-machine.js";

describe("participant transitions", () => {
  const table: Array<[ParticipantState, ParticipantEvent, ParticipantState | null]> = [
    ["invited", "ring", "ringing"],
    ["invited", "reject", "declined"],
    ["invited", "timeout", "missed"],
    ["ringing", "accept", "joined"],
    ["ringing", "reject", "declined"],
    ["ringing", "timeout", "missed"],
    ["joined", "leave", "left"],
    ["joined", "accept", null],
    ["joined", "reject", null],
    ["declined", "accept", null],
    ["missed", "accept", null],
    ["left", "accept", null],
    ["left", "leave", null],
    ["ringing", "leave", null],
    ["ringing", "join", "joined"],
    ["missed", "join", "joined"],
    ["declined", "join", null],
    ["left", "join", null],
  ];
  it.each(table)("%s + %s -> %s", (from, event, to) => {
    expect(nextParticipantState(from, event)).toBe(to);
  });

  it("only joined and ringing count as live", () => {
    expect(
      ["invited", "ringing", "joined", "declined", "missed", "left"].filter((s) => isLiveState(s as never)),
    ).toEqual(["ringing", "joined"]);
  });
});

describe("session outcome", () => {
  it("completed when answered and ended", () => {
    expect(decideOutcome({ answered: true, reason: "hangup", endedByInitiator: false, invitees: ["left"] })).toBe(
      "completed",
    );
  });
  it("cancelled when the caller hangs up before answer", () => {
    expect(decideOutcome({ answered: false, reason: "hangup", endedByInitiator: true, invitees: ["ringing"] })).toBe(
      "cancelled",
    );
  });
  it("declined when every invitee declined", () => {
    expect(
      decideOutcome({ answered: false, reason: "declined", endedByInitiator: false, invitees: ["declined"] }),
    ).toBe("declined");
  });
  it("missed on timeout", () => {
    expect(decideOutcome({ answered: false, reason: "timeout", endedByInitiator: false, invitees: ["missed"] })).toBe(
      "missed",
    );
  });
  it("busy when the callee was in a call", () => {
    expect(decideOutcome({ answered: false, reason: "busy", endedByInitiator: false, invitees: ["declined"] })).toBe(
      "busy",
    );
  });
  it("failed on a failure report even when answered", () => {
    expect(decideOutcome({ answered: true, reason: "failed", endedByInitiator: false, invitees: ["left"] })).toBe(
      "failed",
    );
    expect(decideOutcome({ answered: false, reason: "failed", endedByInitiator: true, invitees: ["ringing"] })).toBe(
      "failed",
    );
  });
});

describe("shouldFinish", () => {
  it("finishes when fewer than two participants are joined after answer", () => {
    expect(shouldFinish({ answered: true, joined: 1, ringing: 0 })).toBe(true);
    expect(shouldFinish({ answered: true, joined: 2, ringing: 0 })).toBe(false);
  });
  it("before answer, finishes when nobody is ringing any more", () => {
    expect(shouldFinish({ answered: false, joined: 1, ringing: 0 })).toBe(true);
    expect(shouldFinish({ answered: false, joined: 1, ringing: 1 })).toBe(false);
  });
});
