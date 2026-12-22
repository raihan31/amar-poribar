import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { aiUsage } from "../schema.js";

/** Numbers only: no prompts, answers or transcripts (DEC-18). */
export interface UsageSummary {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  costPaisa: number;
  /** `costPaisa` divided by the families with at least one request; null for a family summary. */
  perActiveFamilyPaisa: number | null;
}

/**
 * Cost model (decision, SRS has no price list): paisa per million tokens, taken as USD 1 in / USD 5 out at
 * BDT 120 per USD. Ops can change the constants without touching callers.
 */
export const INPUT_PAISA_PER_MTOK = 12_000;
export const OUTPUT_PAISA_PER_MTOK = 60_000;

export function costOf(inputTokens: number, outputTokens: number): number {
  return Math.round((inputTokens * INPUT_PAISA_PER_MTOK + outputTokens * OUTPUT_PAISA_PER_MTOK) / 1_000_000);
}

export function createAdminUsage(db: Db) {
  return {
    async getUsageSummary(familyId: string, month: string): Promise<UsageSummary> {
      const [r] = await db
        .select({
          requests: sql<number>`coalesce(sum(${aiUsage.requests}), 0)::int`,
          inputTokens: sql<number>`coalesce(sum(${aiUsage.inputTokens}), 0)::float8`,
          outputTokens: sql<number>`coalesce(sum(${aiUsage.outputTokens}), 0)::float8`,
        })
        .from(aiUsage)
        .where(and(eq(aiUsage.familyId, familyId), eq(aiUsage.month, month)));
      const inputTokens = Number(r?.inputTokens ?? 0);
      const outputTokens = Number(r?.outputTokens ?? 0);
      return {
        requests: Number(r?.requests ?? 0),
        inputTokens,
        outputTokens,
        costPaisa: costOf(inputTokens, outputTokens),
        perActiveFamilyPaisa: null,
      };
    },
    async getCostSummary(month: string): Promise<UsageSummary> {
      const [r] = await db
        .select({
          requests: sql<number>`coalesce(sum(${aiUsage.requests}), 0)::int`,
          inputTokens: sql<number>`coalesce(sum(${aiUsage.inputTokens}), 0)::float8`,
          outputTokens: sql<number>`coalesce(sum(${aiUsage.outputTokens}), 0)::float8`,
          families: sql<number>`count(distinct ${aiUsage.familyId}) filter (where ${aiUsage.requests} > 0)::int`,
        })
        .from(aiUsage)
        .where(eq(aiUsage.month, month));
      const inputTokens = Number(r?.inputTokens ?? 0);
      const outputTokens = Number(r?.outputTokens ?? 0);
      const costPaisa = costOf(inputTokens, outputTokens);
      const families = Number(r?.families ?? 0);
      return {
        requests: Number(r?.requests ?? 0),
        inputTokens,
        outputTokens,
        costPaisa,
        perActiveFamilyPaisa: families > 0 ? Math.round(costPaisa / families) : 0,
      };
    },
  };
}
