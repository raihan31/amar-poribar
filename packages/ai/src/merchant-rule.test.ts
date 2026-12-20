import { describe, expect, it, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { parseInput } from "./index.js";
import type { MerchantRuleMatch } from "./rules.js";

const now = new Date("2026-10-06T08:00:00Z");
const categories = [
  { key: "bazaar", name: "Bazaar", kind: "expense" as const },
  { key: "transport", name: "Transport", kind: "expense" as const },
];
const RULE: MerchantRuleMatch = {
  ruleId: "0b1b6a4e-2f0e-4a5e-9d57-6b7f1c5a1a11",
  pattern: "pathao food",
  categoryKey: "bazaar",
};

function llmClient(note: string, categoryKey: string | null) {
  const parse = vi.fn(async () => ({
    parsed_output: {
      drafts: [
        {
          type: "expense",
          amountTaka: 300,
          feeTaka: 0,
          date: "2026-10-06",
          categoryKey,
          accountType: null,
          note,
          counterparty: null,
          confidence: 0.6,
        },
      ],
    },
    stop_reason: "end_turn",
    content: [],
    usage: { input_tokens: 1, output_tokens: 1 },
  }));
  return { parse, client: { beta: { messages: { parse } }, messages: { create: parse } } as unknown as Anthropic };
}

describe("merchant rule step", () => {
  it("rule completes a partial quick draft without calling the model", async () => {
    const m = llmClient("x", null);
    const r = await parseInput("pathao food 500", {
      categories,
      now,
      client: m.client,
      matchRule: async () => RULE,
    });
    expect(m.parse).not.toHaveBeenCalled();
    expect(r.usedAi).toBe(false);
    expect(r.drafts[0]).toMatchObject({
      amountPaisa: 50_000,
      categoryKey: "bazaar",
      confidence: 0.9,
      ruleApplied: { ruleId: RULE.ruleId, pattern: "pathao food" },
    });
  });

  it("rule overrides the model category", async () => {
    const m = llmClient("pathao food order", "transport");
    const r = await parseInput("ordered dinner and paid three hundred and a bit more", {
      categories,
      now,
      client: m.client,
      matchRule: async (t) => (t.includes("pathao food") ? RULE : null),
    });
    expect(m.parse).toHaveBeenCalledTimes(1);
    expect(r.usedAi).toBe(true);
    expect(r.drafts[0]).toMatchObject({ categoryKey: "bazaar", ruleApplied: { ruleId: RULE.ruleId } });
  });

  it("no rule leaves the pipeline unchanged", async () => {
    const m = llmClient("dinner", "transport");
    const r = await parseInput("dinner with friends many things", {
      categories,
      now,
      client: m.client,
      matchRule: async () => null,
    });
    expect(r.drafts[0].categoryKey).toBe("transport");
    expect(r.drafts[0].ruleApplied).toBeUndefined();
    const q = await parseInput("rickshaw 40", { categories, now, matchRule: async () => null });
    expect(q.drafts[0]).toMatchObject({ categoryKey: "transport", confidence: 0.8 });
    expect(q.drafts[0].ruleApplied).toBeUndefined();
  });

  it("SMS drafts are not altered by rules", async () => {
    const matchRule = vi.fn(async () => RULE);
    const sms =
      "You have received Tk 1,000.00 from 01712345678. Fee Tk 0.00. Balance Tk 2,000.00. TrxID ABC123XYZ at 06/10/2026 14:30";
    const r = await parseInput(sms, { categories, now, matchRule });
    expect(matchRule).not.toHaveBeenCalled();
    expect(r.drafts[0]?.ruleApplied).toBeUndefined();
  });
});
