import { describe, expect, it } from "vitest";
import { deriveStatus } from "./status.js";

const base = { amount: 1000, paid: 0, dueDate: null, settledAt: null, today: "2026-12-20" };

describe("deriveStatus", () => {
  const cases: [string, Partial<Parameters<typeof deriveStatus>[0]>, string][] = [
    ["nothing paid, no due date", {}, "open"],
    ["nothing paid, due in future", { dueDate: "2026-12-21" }, "open"],
    ["due today is not overdue", { dueDate: "2026-12-20" }, "open"],
    ["due yesterday is overdue", { dueDate: "2026-12-19" }, "overdue"],
    ["partly paid, no due date", { paid: 1 }, "partly_paid"],
    ["partly paid, due today", { paid: 999, dueDate: "2026-12-20" }, "partly_paid"],
    ["partly paid and overdue is overdue", { paid: 500, dueDate: "2026-12-01" }, "overdue"],
    ["fully paid but not settled, past due is not overdue", { paid: 1000, dueDate: "2026-12-01" }, "open"],
    ["settled wins over overdue", { settledAt: new Date(), dueDate: "2020-01-01" }, "settled"],
    ["settled with nothing recorded", { settledAt: new Date() }, "settled"],
  ];
  it.each(cases)("%s", (_n, over, want) => {
    expect(deriveStatus({ ...base, ...over })).toBe(want);
  });
});
