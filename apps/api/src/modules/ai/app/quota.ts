import { HttpError } from "../../../platform/errors.js";
import { currentDhakaMonth } from "../../ledger/index.js";
import type { AiDeps, AiFeature } from "./deps.js";
import { dailyCeiling, dailyLimitError, dhakaDay } from "./daily-ceiling.js";

export interface QuotaState {
  used: number;
  limit: number;
  remaining: number;
  /** First day (YYYY-MM-DD) of the next Dhaka month. */
  resetsOn: string;
}

/** "2026-12" → "2027-01-01". */
export function firstOfNextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

/** Monthly AI quota per family (FR-AI-12). Deterministic paths (SMS parser, template summary) are free. */
export async function checkQuota(deps: AiDeps, familyId: string): Promise<QuotaState> {
  const month = currentDhakaMonth(deps.clock());
  const [{ aiQuotaMonth }, used] = await Promise.all([
    deps.entitlements.get(familyId),
    deps.store.requestsUsed(familyId, month),
  ]);
  return { used, limit: aiQuotaMonth, remaining: Math.max(0, aiQuotaMonth - used), resetsOn: firstOfNextMonth(month) };
}

/** 429 `ai_quota` carrying what the app's quota card needs. */
export function quotaError(q: QuotaState): HttpError {
  return new HttpError(429, "ai_quota", "This month's AI limit has been reached", {
    used: q.used,
    limit: q.limit,
    resetsOn: q.resetsOn,
  });
}

/** 403 `plan_feature` when billing is enforced and the plan lacks the feature. */
export async function assertFeature(deps: AiDeps, familyId: string, feature: "receipt" | "ask"): Promise<void> {
  const { features } = await deps.entitlements.get(familyId);
  if (!features[feature]) throw new HttpError(403, "plan_feature", "Your plan does not include this", { feature });
}

export type Reservation<T> = { ok: true; value: T } | { ok: false; reason: "monthly" | "daily" };

/**
 * Runs `fn` holding one atomically reserved request against both the monthly quota and the daily ceiling, so a burst
 * cannot overshoot either. Returns `{ ok: false }` when one is used up (`fn` not called). A call that throws, or
 * reports it did not use AI, gives the request back.
 */
export async function withReservation<T>(
  deps: AiDeps,
  feature: AiFeature,
  familyId: string,
  fn: () => Promise<{ value: T; usedAi: boolean }>,
): Promise<Reservation<T>> {
  const now = deps.clock();
  const month = currentDhakaMonth(now);
  const day = dhakaDay(now);
  const { aiQuotaMonth } = await deps.entitlements.get(familyId);
  const result = await deps.store.reserve(familyId, month, feature, aiQuotaMonth, {
    day,
    limit: dailyCeiling(aiQuotaMonth),
  });
  if (result === "daily") deps.onCeilingHit?.(day);
  if (result !== "ok") return { ok: false, reason: result };
  try {
    const { value, usedAi } = await fn();
    if (!usedAi) await deps.store.release(familyId, month, feature, day);
    return { ok: true, value };
  } catch (err) {
    await deps.store.release(familyId, month, feature, day);
    throw err;
  }
}

/** The 429 for a denied reservation: `ai_daily_limit` or `ai_quota`. */
export async function denialError(deps: AiDeps, familyId: string, reason: "monthly" | "daily"): Promise<HttpError> {
  if (reason === "daily") {
    const { aiQuotaMonth } = await deps.entitlements.get(familyId);
    return dailyLimitError(dailyCeiling(aiQuotaMonth), deps.clock());
  }
  return quotaError(await checkQuota(deps, familyId));
}

/** Requests used in `month` and the quota, for `GET /ai/usage` and admin. */
export async function getUsage(
  deps: AiDeps,
  familyId: string,
  month: string,
): Promise<{ month: string; requests: number; quota: number }> {
  const [{ aiQuotaMonth }, requests] = await Promise.all([
    deps.entitlements.get(familyId),
    deps.store.requestsUsed(familyId, month),
  ]);
  return { month, requests, quota: aiQuotaMonth };
}
