import { HttpError } from "../../../platform/errors.js";

/** Requests a family may use per Dhaka day: three days' worth of the monthly average, at least 5 (FR-AI-15). */
export function dailyCeiling(monthlyQuota: number): number {
  return Math.max(5, Math.ceil((3 * monthlyQuota) / 30));
}

/** The Dhaka calendar day (YYYY-MM-DD) containing `now`. */
export function dhakaDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** The next 00:00 Asia/Dhaka (UTC+6, no DST) after `now`, as an ISO instant. */
export function nextDhakaMidnight(now: Date): string {
  const next = new Date(new Date(`${dhakaDay(now)}T00:00:00+06:00`).getTime() + 24 * 3600_000);
  return next.toISOString();
}

/** First day older than the 40-day retention of `ai_usage_daily`. */
export function dailyRetentionCutoff(now: Date): string {
  return dhakaDay(new Date(now.getTime() - 40 * 24 * 3600_000));
}

/** 429 `ai_daily_limit` (FR-AI-15). */
export function dailyLimitError(limit: number, now: Date): HttpError {
  return new HttpError(429, "ai_daily_limit", "Today's AI limit has been reached", {
    limit,
    resetsAt: nextDhakaMidnight(now),
  });
}
