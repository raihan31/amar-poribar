import { describe, expect, it } from "vitest";
import { isValidPattern, normalizeMerchant, pickRule } from "./merchant.js";

describe("merchant normalisation", () => {
  it("normalises Latin and keeps Bangla", () => {
    expect(normalizeMerchant("Shwapno Dhanmondi 12")).toBe("shwapno dhanmondi");
    expect(normalizeMerchant("  স্বপ্ন,  ধানমন্ডি! ")).toBe("স্বপ্ন ধানমন্ডি");
  });
  it("too short pattern rejected", () => {
    expect(isValidPattern(normalizeMerchant("ab 12"))).toBe(false);
    expect(isValidPattern(normalizeMerchant("abc"))).toBe(true);
  });
  it("strips digits", () => {
    expect(normalizeMerchant("KFC 2024-05 #77")).toBe("kfc");
    expect(normalizeMerchant("x".repeat(100))).toHaveLength(60);
  });
  it("picks the longest then newest", () => {
    const d = (n: number) => new Date(n);
    const rules = [
      { pattern: "shwapno", createdAt: d(1) },
      { pattern: "shwapno dhanmondi", createdAt: d(0) },
      { pattern: "ram", createdAt: d(5) },
    ];
    expect(pickRule(rules, "shwapno dhanmondi")?.pattern).toBe("shwapno dhanmondi");
    expect(pickRule(rules, "program")).toBeNull();
  });
});
