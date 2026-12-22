import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../../../platform/db.js";
import {
  CALL_LOG_DAYS,
  DAY_MS,
  HOUR_MS,
  INBOX_DAYS,
  INVITE_DAYS,
  OTP_HOURS,
  SOFT_DELETED_TRANSACTION_DAYS,
} from "../domain/retention.js";
import { retentionRepo } from "../infra/retention-repo.js";

export const RETENTION_JOB = "privacy.retention-daily";
/** 21:00 UTC is 03:00 in Dhaka; platform cron is evaluated in Asia/Dhaka (FR-PRIV-06). */
export const RETENTION_CRON_DHAKA = "0 3 * * *";

/** What each owner module purges; every port takes a cutoff and returns the number of rows removed. */
export interface RetentionPorts {
  purgeDeletedTransactions(before: Date): Promise<number>;
  purgeExpiredInvites(before: Date): Promise<number>;
  purgeOtpChallenges(before: Date): Promise<number>;
  purgeInbox(before: Date): Promise<number>;
  /** Expired media (by its own expiry) and call records older than `callLogBefore`. */
  purgeComms(now: Date, callLogBefore: Date): Promise<{ media: number; calls: number }>;
  /** Expired export archives (7 days). */
  purgeExports(): Promise<number>;
}

export interface RetentionDeps {
  db: Db;
  clock: () => Date;
  ports: RetentionPorts;
  logger?: FastifyBaseLogger | undefined;
}

export type RetentionResult = { ok: true; count: number } | { ok: false; error: string };
export type RetentionResults = Record<string, RetentionResult>;

/**
 * Runs every purge in its own try/catch (a failure is logged and recorded, the rest still run) and writes one
 * `privacy.retention_runs` row. Idempotent: a re-run only deletes what has expired since.
 */
export async function runRetention(deps: RetentionDeps): Promise<RetentionResults> {
  const now = deps.clock();
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const results: RetentionResults = {};
  const step = async (name: string, fn: () => Promise<number>) => {
    try {
      results[name] = { ok: true, count: await fn() };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      deps.logger?.error({ err: error, purge: name }, "privacy.retention step failed");
      results[name] = { ok: false, error };
    }
  };
  const { ports } = deps;
  // Sync tombstones stay at least 30 days; devices that return later get `cursor_too_old` from the purge mark
  // (T-SYNC-03), so no per-device cursor claim is needed to purge safely.
  await step("transactions", () => ports.purgeDeletedTransactions(ago(SOFT_DELETED_TRANSACTION_DAYS * DAY_MS)));
  await step("invites", () => ports.purgeExpiredInvites(ago(INVITE_DAYS * DAY_MS)));
  await step("otp", () => ports.purgeOtpChallenges(ago(OTP_HOURS * HOUR_MS)));
  await step("inbox", () => ports.purgeInbox(ago(INBOX_DAYS * DAY_MS)));
  // One comms sweep reports two counts.
  let comms: { media: number; calls: number } | undefined;
  await step("media", async () => {
    comms = await ports.purgeComms(now, ago(CALL_LOG_DAYS * DAY_MS));
    return comms.media;
  });
  if (comms) results["callLog"] = { ok: true, count: comms.calls };
  else results["callLog"] = results["media"] ?? { ok: false, error: "comms sweep failed" };
  await step("exports", () => ports.purgeExports());
  await retentionRepo.record(deps.db, now, results);
  return results;
}

export interface RetentionStatus {
  lastRunAt: string | null;
  /** Purge name to rows removed, or null when that purge failed in the last run. */
  counts: Record<string, number | null>;
  failed: string[];
}

/** @staff-safe Counts and timestamps of the last retention run; never content. */
export async function getRetentionStatus(db: Db): Promise<RetentionStatus> {
  const row = await retentionRepo.latest(db);
  if (!row) return { lastRunAt: null, counts: {}, failed: [] };
  const results = row.results as RetentionResults;
  const counts: Record<string, number | null> = {};
  const failed: string[] = [];
  for (const [name, r] of Object.entries(results)) {
    counts[name] = r.ok ? r.count : null;
    if (!r.ok) failed.push(name);
  }
  return { lastRunAt: row.ranAt.toISOString(), counts, failed };
}
