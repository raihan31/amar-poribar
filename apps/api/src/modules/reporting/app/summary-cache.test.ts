import { describe, expect, it } from "vitest";
import type { MonthSummary } from "@amar-poribar/shared";
import { SummaryCache, cachedMonthSummary } from "./summary-cache.js";

const s = (month: string): MonthSummary => ({
  month,
  incomePaisa: 0,
  expensePaisa: 0,
  previous: { month: "2025-12", incomePaisa: 0, expensePaisa: 0 },
  byCategory: [],
  byMember: [],
  byAccount: [],
});

describe("SummaryCache", () => {
  it("TTL expiry recomputes", () => {
    let now = 1000;
    const c = new SummaryCache(() => now);
    c.set("f", "u", "2026-01", s("2026-01"));
    now += 59_999;
    expect(c.get("f", "u", "2026-01")).toBeDefined();
    now += 2;
    expect(c.get("f", "u", "2026-01")).toBeUndefined();
  });

  it("cache never exceeds 500 entries", () => {
    const c = new SummaryCache();
    for (let i = 0; i < 1200; i++) c.set("f", `u${i}`, "2026-01", s("2026-01"));
    expect(c.size).toBe(500);
    expect(c.get("f", "u0", "2026-01")).toBeUndefined();
    expect(c.get("f", "u1199", "2026-01")).toBeDefined();
  });

  it("different viewers have separate entries", () => {
    const c = new SummaryCache();
    c.set("f", "a", "2026-01", { ...s("2026-01"), expensePaisa: 1 });
    expect(c.get("f", "b", "2026-01")).toBeUndefined();
    expect(c.get("f", "a", "2026-01")?.expensePaisa).toBe(1);
  });

  it("invalidateFamily leaves other families", () => {
    const c = new SummaryCache();
    c.set("f1", "a", "2026-01", s("2026-01"));
    c.set("f2", "a", "2026-01", s("2026-01"));
    c.invalidateFamily("f1");
    expect(c.get("f1", "a", "2026-01")).toBeUndefined();
    expect(c.get("f2", "a", "2026-01")).toBeDefined();
  });

  it("an entry computed against an older change marker is a miss (cross-process writes)", async () => {
    const c = new SummaryCache();
    let marker: number | null = 1;
    const compute = async () => ({ ...s("2026-01"), expensePaisa: marker ?? 0 });
    const read = () => cachedMonthSummary(c, compute, "f", "a", "2026-01", async () => marker);
    expect((await read()).hit).toBe(false);
    expect((await read()).hit).toBe(true);
    marker = 2; // another process wrote; no in-process bust reached this cache
    const after = await read();
    expect(after.hit).toBe(false);
    expect(after.summary.expensePaisa).toBe(2);
  });
});
