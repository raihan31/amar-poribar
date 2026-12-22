import type { FamiliesFacade } from "../../families/index.js";
import type { LedgerFacade } from "../../ledger/index.js";
import type { ClaudeClient } from "../infra/claude-client.js";
import type { EntitlementsPort } from "./entitlements-port.js";

/** Features that may appear in `ai.ai_usage.feature`; `legacy` holds rows from before metering. */
export const AI_FEATURES = ["parse", "receipt", "ask", "summary", "legacy"] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export interface MeteringDelta {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  latencyMsSum: number;
  errors: number;
}

export interface SummaryKey {
  familyId: string;
  month: string;
  locale: string;
  factsHash: string;
}

export interface CachedSummary {
  text: string;
  speechText: string;
  usedAi: boolean;
}

export type ReserveResult = "ok" | "monthly" | "daily";

/** Persistence this module needs; the DB implementation is `infra/store.ts`. */
export interface AiStore {
  requestsUsed(familyId: string, month: string): Promise<number>;
  /**
   * Atomically takes one request for `feature` unless the month's total has reached `limit` or the Dhaka day's
   * count has reached `daily.limit`. Either failure takes nothing (FR-AI-15).
   */
  reserve(
    familyId: string,
    month: string,
    feature: AiFeature,
    limit: number,
    daily: { day: string; limit: number },
  ): Promise<ReserveResult>;
  /** Gives back one reserved request, monthly and daily (a failed call must not burn quota). */
  release(familyId: string, month: string, feature: AiFeature, day: string): Promise<void>;
  /** Deletes daily rows older than `beforeDay` (YYYY-MM-DD); returns the count. */
  purgeDaily(beforeDay: string): Promise<number>;
  /** Adds one metering delta to the family's row for `month` and `feature` in a single statement. */
  recordMetering(familyId: string, month: string, feature: AiFeature, delta: MeteringDelta): Promise<void>;
  /** Requests per feature for the family's month (rows that exist only). */
  requestsByFeature(familyId: string, month: string): Promise<Partial<Record<AiFeature, number>>>;
  /** Requests counted today (Dhaka day, YYYY-MM-DD). */
  dailyUsed(familyId: string, day: string): Promise<number>;
  /** Token sums for the month over all families. */
  tokenSums(month: string): Promise<{ inputTokens: number; outputTokens: number }>;
  /** Families with usage in `month` after `afterFamilyId` (ascending id), at most `take`. */
  listUsage(month: string, afterFamilyId: string | null, take: number): Promise<{ familyId: string; used: number }[]>;
  /** Error counts per feature for months `fromMonth..toMonth` inclusive (YYYY-MM). */
  errorsByFeature(fromMonth: string, toMonth: string): Promise<Partial<Record<AiFeature, number>>>;
  findSummary(key: SummaryKey): Promise<CachedSummary | null>;
  saveSummary(key: SummaryKey, value: CachedSummary): Promise<void>;
}

export interface AiDeps {
  store: AiStore;
  families: Pick<FamiliesFacade, "requireRole">;
  entitlements: EntitlementsPort;
  ledger: Pick<
    LedgerFacade,
    "listCategories" | "matchMerchantRule" | "getMonthTotals" | "askQueries" | "countActiveFamilies"
  >;
  /** Not enabled when no API key is configured; only deterministic paths run then. */
  claude: ClaudeClient;
  clock: () => Date;
  /** BDT per million tokens (integer paisa maths downstream); 0 when unset. */
  prices?: { inPerMtokBdt: number; outPerMtokBdt: number } | undefined;
  /** Called once for every request denied by the daily ceiling (metric and system-health counter). */
  onCeilingHit?: ((day: string) => void) | undefined;
}
