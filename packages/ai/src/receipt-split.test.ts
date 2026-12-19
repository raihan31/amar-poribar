import { describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { parseReceipt } from "./receipt.js";

const categories = [
  { key: "bazaar", nameEn: "Bazaar", nameBn: "বাজার", kind: "expense" as const },
  { key: "medicine", nameEn: "Medicine", nameBn: "ওষুধ", kind: "expense" as const },
];
const now = new Date("2026-11-09T04:00:00Z");

function client(output: unknown) {
  return {
    beta: { messages: { parse: async () => ({ stop_reason: "end_turn", parsed_output: output }) } },
  } as unknown as Anthropic;
}
const draft = (amountTaka: number) => ({
  type: "expense",
  amountTaka,
  feeTaka: 0,
  date: "2026-11-08",
  categoryKey: "bazaar",
  accountType: null,
  note: "Shwapno",
  counterparty: "Shwapno",
  confidence: 0.9,
});
const line = (description: string, amountTaka: number, categoryKey: string | null) => ({
  description,
  amountTaka,
  categoryKey,
});
const run = (output: unknown) =>
  parseReceipt({ base64: "AAAA", mediaType: "image/jpeg" }, { client: client(output), categories, now });

describe("receipt split", () => {
  it("three line receipt returns split whose sum equals the total", async () => {
    const out = await run({
      drafts: [draft(1000.5)],
      lines: [line("rice", 600.25, "bazaar"), line("paracetamol", 300, "medicine"), line("bag", 100.25, null)],
    });
    expect(out.split?.totalPaisa).toBe(100050);
    expect(out.split?.lines).toHaveLength(3);
    expect(out.split.lines.reduce((s, l) => s + l.amountPaisa, 0)).toBe(out.drafts[0].amountPaisa);
    expect(out.split.lines[0]).toEqual({ note: "rice", amountPaisa: 60025, categoryKey: "bazaar" });
  });

  it("mismatched sum drops the split", async () => {
    const out = await run({ drafts: [draft(1000)], lines: [line("a", 600, null), line("b", 300, null)] });
    expect(out.split).toBeUndefined();
    expect(out.drafts).toHaveLength(1);
  });

  it("single line receipt returns no split", async () => {
    expect((await run({ drafts: [draft(500)], lines: [line("a", 500, null)] })).split).toBeUndefined();
    expect((await run({ drafts: [draft(500)] })).split).toBeUndefined();
  });

  it("categoryKey outside the family's list becomes null", async () => {
    const out = await run({ drafts: [draft(500)], lines: [line("a", 200, "made_up"), line("b", 300, "medicine")] });
    expect(out.split?.lines.map((l) => l.categoryKey)).toEqual([null, "medicine"]);
  });
});
