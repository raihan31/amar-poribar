import type Anthropic from "@anthropic-ai/sdk";
import type { TransactionDraft } from "@amar-poribar/shared";
import { AiUnavailableError, parseWithLlm, type AiUsage, type CategoryOption } from "./llm.js";
import { applyRule, quickParse, type MatchRule } from "./rules.js";
import { parseMfsSms } from "./sms.js";

export * from "./sms.js";
export * from "./llm.js";
export * from "./rules.js";

export interface ParseInputOptions {
  categories: CategoryOption[];
  now?: Date;
  /** When omitted, only the deterministic SMS parser runs. */
  client?: Anthropic;
  model?: string;
  onUsage?: (u: AiUsage) => void;
  /** Learned merchant rule lookup for this family (FR-AI-07); consulted before spending an AI request. */
  matchRule?: MatchRule;
}

/**
 * Parse pipeline (SRS §6.1), cheapest first:
 * MFS SMS parser → offline parser (one amount) → merchant rule → LLM → partial offline draft.
 * A matching merchant rule wins over the keyword guess and over the model's category.
 */
export async function parseInput(
  text: string,
  opts: ParseInputOptions,
): Promise<{ drafts: TransactionDraft[]; usedAi: boolean }> {
  const sms = parseMfsSms(text, opts.now);
  if (sms) return { drafts: [sms], usedAi: false };

  const quick = quickParse(text, opts.now);
  const matchRule = opts.matchRule;
  if (quick && matchRule) {
    const rule = await matchRule(text);
    if (rule) return { drafts: [applyRule(quick.draft, rule)], usedAi: false };
  }
  if (quick?.complete) return { drafts: [quick.draft], usedAi: false };

  if (opts.client) {
    try {
      const drafts = await parseWithLlm(text, {
        client: opts.client,
        categories: opts.categories,
        now: opts.now,
        model: opts.model,
        onUsage: opts.onUsage,
      });
      const ruled = matchRule
        ? await Promise.all(
            drafts.map(async (d) => {
              const hay = [d.note, d.counterparty].filter(Boolean) as string[];
              for (const h of hay) {
                const rule = await matchRule(h);
                if (rule) return applyRule(d, rule);
              }
              return d;
            }),
          )
        : drafts;
      return { drafts: ruled, usedAi: true };
    } catch (err) {
      // With a partial offline draft the user can still pick the category instead of retyping.
      if (!(err instanceof AiUnavailableError) || !quick) throw err;
    }
  }
  // Amount found but no category: offer it so the user only has to choose the category.
  return { drafts: quick ? [quick.draft] : [], usedAi: false };
}
export * from "./summary.js";
export * from "./ask.js";
export * from "./receipt.js";
