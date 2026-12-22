import { describe, expect, it } from "vitest";
import { FESTIVAL_PRESETS, PRESET_WEIGHTS, splitByLargestRemainder, unknownPresetKeys } from "./festival-presets.js";

describe("festival presets", () => {
  it("weights sum to 100", () => {
    for (const p of FESTIVAL_PRESETS) {
      expect(PRESET_WEIGHTS[p].reduce((a, w) => a + w.weightPercent, 0)).toBe(100);
    }
    expect(unknownPresetKeys()).toEqual([]);
  });

  it("largest remainder sums exactly", () => {
    const limit = 2_000_100; // Tk 20,001
    for (const p of FESTIVAL_PRESETS) {
      const parts = splitByLargestRemainder(
        limit,
        PRESET_WEIGHTS[p].map((w) => w.weightPercent),
      );
      expect(parts.reduce((a, b) => a + b, 0)).toBe(limit);
    }
    expect(splitByLargestRemainder(10, [1, 1, 1])).toEqual([4, 3, 3]);
  });

  it("missing category redistributes weight", () => {
    // eid_adha without "festival" (40): the other 60 share the whole limit.
    const rest = PRESET_WEIGHTS.eid_adha.filter((w) => w.key !== "festival");
    const parts = splitByLargestRemainder(
      6_000,
      rest.map((w) => w.weightPercent),
    );
    expect(parts).toEqual([2_500, 2_000, 1_500]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(6_000);
  });
});
