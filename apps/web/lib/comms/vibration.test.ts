import { afterEach, describe, expect, it } from "vitest";
import { VIBRATION_PATTERNS, isQuietNow, stopVibration, vibrate } from "./vibration";

const realVibrate = navigator.vibrate;

describe("vibration", () => {
  afterEach(() => {
    (navigator as { vibrate: unknown }).vibrate = realVibrate;
  });

  it("patterns match SRS", () => {
    // FR-NUDGE-02 lists the patterns with a leading 0 ms delay; navigator.vibrate starts at once.
    expect(VIBRATION_PATTERNS).toEqual({
      soft: [200],
      medium: [300, 150, 300],
      strong: [500, 200, 500, 200, 500],
    });
    expect(vibrate("medium")).toBe(true);
    expect(vibrate("strong")).toBe(true);
    expect(globalThis.__vibrations).toEqual([
      [300, 150, 300],
      [500, 200, 500, 200, 500],
    ]);
  });

  it("is a silent no-op without the Vibration API", () => {
    (navigator as { vibrate: unknown }).vibrate = undefined;
    expect(vibrate("soft")).toBe(false);
    expect(() => stopVibration()).not.toThrow();
  });

  it("quiet hours wrap midnight", () => {
    const at = (h: number, m = 0) => new Date(2026, 0, 5, h, m);
    const prefs = { quietStart: "22:00", quietEnd: "06:00" };
    expect(isQuietNow(prefs, at(23))).toBe(true);
    expect(isQuietNow(prefs, at(5, 59))).toBe(true);
    expect(isQuietNow(prefs, at(6))).toBe(false);
    expect(isQuietNow(prefs, at(12))).toBe(false);
    expect(isQuietNow({ quietStart: "13:00", quietEnd: "15:00" }, at(14))).toBe(true);
    expect(isQuietNow({ quietStart: "13:00", quietEnd: "15:00" }, at(16))).toBe(false);
    expect(isQuietNow({ quietStart: "08:00", quietEnd: "08:00" }, at(8))).toBe(false);
  });
});
