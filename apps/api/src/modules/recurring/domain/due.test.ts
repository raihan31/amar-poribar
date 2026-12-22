import { describe, expect, it } from "vitest";
import { dueDateIn, isDueIn, reminderState } from "./due.js";

const base = {
  dayOfMonth: 5,
  startsOn: "2026-01-01",
  endsOn: null,
  active: true,
  lastConfirmedMonth: null,
  remindDaysBefore: 2,
};

describe("recurring schedule", () => {
  it("dueDateIn clamps day 31 to month end", () => {
    expect(dueDateIn("2026-02", 31)).toBe("2026-02-28");
    expect(dueDateIn("2028-02", 30)).toBe("2028-02-29");
    expect(dueDateIn("2026-11", 31)).toBe("2026-11-30");
    expect(dueDateIn("2026-11", 5)).toBe("2026-11-05");
  });

  it("isDueIn respects start and end", () => {
    expect(isDueIn(base, "2026-11")).toBe(true);
    expect(isDueIn({ ...base, lastConfirmedMonth: "2026-11" }, "2026-11")).toBe(false);
    expect(isDueIn({ ...base, lastConfirmedMonth: "2026-10" }, "2026-11")).toBe(true);
    expect(isDueIn({ ...base, startsOn: "2026-11-06" }, "2026-11")).toBe(false);
    expect(isDueIn({ ...base, endsOn: "2026-10-31" }, "2026-11")).toBe(false);
    expect(isDueIn({ ...base, active: false }, "2026-11")).toBe(false);
  });

  it("reminderState days until due", () => {
    expect(reminderState(base, "2026-11-02")).toBeNull();
    expect(reminderState(base, "2026-11-03")).toEqual({ due: "2026-11-05", daysUntil: 2 });
    expect(reminderState(base, "2026-11-09")).toEqual({ due: "2026-11-05", daysUntil: -4 });
    expect(reminderState({ ...base, lastConfirmedMonth: "2026-11" }, "2026-11-09")).toBeNull();
  });

  it("skipped month is not due", () => {
    expect(isDueIn(base, "2026-03")).toBe(true);
    expect(isDueIn(base, "2026-03", new Set(["2026-03"]))).toBe(false);
    expect(isDueIn(base, "2026-04", new Set(["2026-03"]))).toBe(true);
  });

  it("skipped month is not reminded", () => {
    expect(reminderState(base, "2026-03-04")).not.toBeNull();
    expect(reminderState(base, "2026-03-04", new Set(["2026-03"]))).toBeNull();
  });
});
