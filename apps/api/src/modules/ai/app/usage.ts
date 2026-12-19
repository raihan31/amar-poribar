import { currentDhakaMonth } from "../../ledger/index.js";
import type { AiDeps } from "./deps.js";
import { dailyCeiling, dhakaDay } from "./daily-ceiling.js";
import { firstOfNextMonth } from "./quota.js";

/** @staff-safe Counts only (FR-AI-14). */
export interface FamilyAiUsage {
  month: string;
  used: number;
  limit: number;
  remaining: number;
  resetsOn: string;
  byFeature: { parse: number; receipt: number; ask: number; summary: number };
  dailyUsed: number;
  dailyLimit: number;
}

/** @staff-safe Ids and counts only. */
export interface NearQuotaFamily {
  familyId: string;
  used: number;
  limit: number;
}

/** @staff-safe Money totals only. */
export interface CostPerActiveFamily {
  activeFamilies: number;
  totalCostBdt: number;
  perFamilyBdt: number;
}

/** @staff-safe Counts only. */
export interface AiErrorCounts {
  errors: number;
  fallbacks: number;
}

/** @staff-safe Usage for one family and month. `dailyUsed` is today's count (the ceiling is per Dhaka day). */
export async function getFamilyAiUsage(deps: AiDeps, familyId: string, month: string): Promise<FamilyAiUsage> {
  const day = dhakaDay(deps.clock());
  const [{ aiQuotaMonth }, rows, dailyUsed] = await Promise.all([
    deps.entitlements.get(familyId),
    deps.store.requestsByFeature(familyId, month),
    deps.store.dailyUsed(familyId, day),
  ]);
  const used = Object.values(rows).reduce((a, n) => a + (n ?? 0), 0);
  return {
    month,
    used,
    limit: aiQuotaMonth,
    remaining: Math.max(0, aiQuotaMonth - used),
    resetsOn: firstOfNextMonth(month),
    byFeature: {
      parse: rows.parse ?? 0,
      receipt: rows.receipt ?? 0,
      ask: rows.ask ?? 0,
      summary: rows.summary ?? 0,
    },
    dailyUsed,
    dailyLimit: dailyCeiling(aiQuotaMonth),
  };
}

/**
 * @staff-safe Families whose used/limit is at least `threshold` (default 0.9) this month, ascending by id.
 * The cursor is the last returned family id.
 */
export async function listFamiliesNearQuota(
  deps: AiDeps,
  opts: { threshold?: number; limit: number; cursor?: string | null },
): Promise<{ items: NearQuotaFamily[]; nextCursor: string | null }> {
  const threshold = opts.threshold ?? 0.9;
  const month = currentDhakaMonth(deps.clock());
  const batch = Math.max(opts.limit * 4, 50);
  const items: NearQuotaFamily[] = [];
  let after = opts.cursor ?? null;
  let more = true;
  while (more && items.length < opts.limit) {
    const page = await deps.store.listUsage(month, after, batch);
    more = page.length === batch;
    for (const row of page) {
      after = row.familyId;
      const { aiQuotaMonth } = await deps.entitlements.get(row.familyId);
      if (aiQuotaMonth > 0 && row.used >= threshold * aiQuotaMonth) {
        items.push({ familyId: row.familyId, used: row.used, limit: aiQuotaMonth });
        if (items.length === opts.limit) return { items, nextCursor: row.familyId };
      }
    }
  }
  return { items, nextCursor: null };
}

const PAISA_PER_MTOK = 1_000_000n;

/** @staff-safe Token sums times the price env, in integer paisa, per active family (FR-ADM-07). */
export async function getCostPerActiveFamily(deps: AiDeps, month: string): Promise<CostPerActiveFamily> {
  const [{ inputTokens, outputTokens }, activeFamilies] = await Promise.all([
    deps.store.tokenSums(month),
    deps.ledger.countActiveFamilies(month),
  ]);
  const inP = BigInt(Math.round((deps.prices?.inPerMtokBdt ?? 0) * 100));
  const outP = BigInt(Math.round((deps.prices?.outPerMtokBdt ?? 0) * 100));
  const totalPaisa = Number(
    (BigInt(inputTokens) * inP + BigInt(outputTokens) * outP + PAISA_PER_MTOK / 2n) / PAISA_PER_MTOK,
  );
  const perFamilyPaisa = activeFamilies > 0 ? Math.round(totalPaisa / activeFamilies) : 0;
  return { activeFamilies, totalCostBdt: totalPaisa / 100, perFamilyBdt: perFamilyPaisa / 100 };
}

/**
 * @staff-safe Errors are model calls that failed. Fallbacks are the errors of features that then answer from the
 * deterministic path (parse, summary); receipt and ask have none.
 */
export async function countAiErrorsAndFallbacks(
  deps: AiDeps,
  range: { fromMonth: string; toMonth: string },
): Promise<AiErrorCounts> {
  const rows = await deps.store.errorsByFeature(range.fromMonth, range.toMonth);
  const errors = Object.values(rows).reduce((a, n) => a + (n ?? 0), 0);
  return { errors, fallbacks: (rows.parse ?? 0) + (rows.summary ?? 0) };
}
