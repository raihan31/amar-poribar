import { describe, expect, it } from "vitest";
import { parseItem } from "./parseItem";

describe("parseItem", () => {
  it("চাল দুই কেজি → {চাল, ২ কেজি}", () => {
    expect(parseItem("চাল দুই কেজি")).toEqual({ name: "চাল", qtyText: "২ কেজি" });
  });
  it("digits in either script", () => {
    expect(parseItem("তেল 1 লিটার")).toEqual({ name: "তেল", qtyText: "১ লিটার" });
    expect(parseItem("ডাল ৩ কেজি")).toEqual({ name: "ডাল", qtyText: "৩ কেজি" });
  });
  it("quantity first", () => {
    expect(parseItem("পাঁচ কেজি আলু")).toEqual({ name: "আলু", qtyText: "৫ কেজি" });
  });
  it("no quantity keeps the whole text as name", () => {
    expect(parseItem("  লবণ ")).toEqual({ name: "লবণ", qtyText: null });
  });
  it("only a number is a name", () => {
    expect(parseItem("দুই")).toEqual({ name: "দুই", qtyText: null });
  });
});
