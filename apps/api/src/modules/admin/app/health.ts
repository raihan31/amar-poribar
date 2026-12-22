import { z } from "zod";
import type { Db } from "../../../platform/db.js";
import {
  getHealthWindow,
  getJobStates,
  getQueueStats,
  listIncidents,
  openIncident,
  resolveIncident,
  sumHealthWindow,
  type HealthIncident,
} from "../../../platform/health/incidents.js";
import type { DeliveryHealth } from "./facade-contract.js";

export const OTP_NORMAL_MIN_PCT = 98.5;
export const PUSH_MIN_PCT = 95;
export const API_TARGET_PCT = 99.5;
export const API_P95_MAX_MS = 300;
export const BACKUP_MAX_AGE_H = 26;
export const RESTORE_TEST_MAX_AGE_D = 8;

const Pct = z.number().nullable();
const Ts = z.string().nullable();

/** Response of `GET /admin/v1/health` (T-ADM-12). Numbers, timestamps and fixed titles only: no PII (NFR-23). */
export const HealthReportSchema = z.object({
  asOf: z.string(),
  api: z.object({
    availabilityPct: Pct,
    targetPct: z.number(),
    p95LatencyMs: Pct,
    errorRatePct: Pct,
  }),
  otpDelivery: z.object({
    deliveryRatePct: Pct,
    normalMinPct: z.number(),
    provider: z.string(),
    providerStatus: z.enum(["ok", "degraded", "unknown"]),
  }),
  push: z.object({ deliveryRatePct: Pct, unregisteredTokensRemoved: z.number() }),
  sms: z.object({ status: z.enum(["ok", "degraded", "unknown"]) }),
  ai: z.object({ errorRatePct: Pct, templateFallbackRatePct: Pct, costPerActiveFamilyPaisa: z.number().nullable() }),
  jobs: z.object({ queueDepth: z.number(), failedLast24h: z.number(), deadLetters: z.number() }),
  backups: z.object({ lastBackupAt: Ts, lastRestoreTestAt: Ts, lastRestoreTestOk: z.boolean().nullable() }),
  audit: z.object({ lastVerifyOk: z.boolean().nullable(), lastVerifyAt: Ts }),
  retention: z.object({ lastRunAt: Ts, failures: z.number() }),
  media: z.object({ familiesOverStorageAlarm: z.number() }),
  incidents: z.array(
    z.object({
      at: z.string(),
      severity: z.enum(["info", "warning", "critical"]),
      title: z.string(),
      status: z.enum(["open", "resolved"]),
    }),
  ),
});
export type HealthReport = z.infer<typeof HealthReportSchema>;
export type HealthRange = "24h" | "7d";

/** Job names written to `platform.job_state` by the platform's backup, restore-test, retention and audit jobs. */
export const JOB_STATE = {
  backup: "backup.run",
  restoreTest: "backup.restore-test",
  retention: "retention.run",
  audit: "audit.verify",
} as const;

export interface HealthDeps {
  db: Db;
  clock: () => Date;
  /** Name of the configured SMS gateway; shown only as a label. */
  smsProvider: string;
  notifications: { getDeliveryHealth(range: { from: string; to: string }): Promise<DeliveryHealth> };
  ai: { getCostSummary(month: string): Promise<{ perActiveFamilyPaisa: number | null }> };
  jobs: { deadLetterCount(): Promise<number> };
}

const HOUR = 3_600_000;
const day = (d: Date) => d.toISOString().slice(0, 10);
const round = (n: number, p = 1) => Math.round(n * 10 ** p) / 10 ** p;
const pct = (v: number | undefined) => (v === undefined ? null : round(v * 100, 2));
const iso = (d: Date | undefined) => (d ? d.toISOString() : null);

function status(rate: number | null, min: number): "ok" | "degraded" | "unknown" {
  return rate === null ? "unknown" : rate >= min ? "ok" : "degraded";
}

export function createHealth(deps: HealthDeps) {
  const { db, clock } = deps;

  async function report(range: HealthRange = "24h"): Promise<HealthReport> {
    const now = clock();
    const from = new Date(now.getTime() - (range === "7d" ? 7 * 24 : 24) * HOUR);
    const dayAgo = new Date(now.getTime() - 24 * HOUR);
    const m = await getHealthWindow(db, from, now);
    const states = await getJobStates(db, Object.values(JOB_STATE));
    const delivery = await deps.notifications.getDeliveryHealth({ from: day(from), to: day(now) });
    const pushRate = delivery.channels.find((c) => c.channel === "push")?.successRate;
    const smsRate = delivery.channels.find((c) => c.channel === "sms")?.successRate;
    const otpRate = pct(m.otp_delivery_rate);
    const queue = await getQueueStats(db, dayAgo);
    const cost = await deps.ai.getCostSummary(now.toISOString().slice(0, 7));
    const restore = states.get(JOB_STATE.restoreTest);
    const audit = states.get(JOB_STATE.audit);
    const retention = states.get(JOB_STATE.retention);
    const ok = pct(m.http_ok_rate);
    const incidents: HealthIncident[] = await listIncidents(db, from);

    return {
      asOf: now.toISOString(),
      api: {
        availabilityPct: ok,
        targetPct: API_TARGET_PCT,
        p95LatencyMs: m.http_p95_seconds === undefined ? null : Math.round(m.http_p95_seconds * 1000),
        errorRatePct: ok === null ? null : round(100 - ok, 2),
      },
      otpDelivery: {
        deliveryRatePct: otpRate,
        normalMinPct: OTP_NORMAL_MIN_PCT,
        provider: deps.smsProvider,
        providerStatus: status(otpRate, OTP_NORMAL_MIN_PCT),
      },
      push: {
        deliveryRatePct: pushRate == null ? null : round(pushRate * 100, 2),
        unregisteredTokensRemoved: Math.round(await sumHealthWindow(db, "push_tokens_removed", from, now)),
      },
      sms: { status: status(smsRate == null ? null : smsRate * 100, 90) },
      ai: {
        errorRatePct: pct(m.ai_error_rate),
        templateFallbackRatePct: pct(m.ai_template_fallback_rate),
        costPerActiveFamilyPaisa: cost.perActiveFamilyPaisa,
      },
      jobs: {
        queueDepth: queue.queueDepth,
        failedLast24h: queue.failedSince,
        deadLetters: await deps.jobs.deadLetterCount(),
      },
      backups: {
        lastBackupAt: iso(states.get(JOB_STATE.backup)?.lastRunAt),
        lastRestoreTestAt: iso(restore?.lastRunAt),
        lastRestoreTestOk: restore ? restore.lastOk : null,
      },
      audit: { lastVerifyOk: audit ? audit.lastOk : null, lastVerifyAt: iso(audit?.lastRunAt) },
      retention: { lastRunAt: iso(retention?.lastRunAt), failures: retention?.failures ?? 0 },
      media: { familiesOverStorageAlarm: Math.round(m.media_families_over_alarm ?? 0) },
      incidents: incidents.map((i) => ({ ...i, at: i.at.toISOString() })),
    };
  }

  /**
   * Threshold rules (T-ADM-12 step 2). A value that is not known yet (no samples, no backup row) does not open an
   * incident: a fresh environment is not an outage.
   */
  function rules(r: HealthReport, now: Date) {
    const age = (iso: string | null) => (iso === null ? null : now.getTime() - Date.parse(iso));
    const backupAge = age(r.backups.lastBackupAt);
    const restoreAge = age(r.backups.lastRestoreTestAt);
    return [
      {
        rule: "otp_delivery",
        severity: "warning" as const,
        title: "OTP delivery below normal",
        firing: r.otpDelivery.deliveryRatePct !== null && r.otpDelivery.deliveryRatePct < OTP_NORMAL_MIN_PCT,
      },
      {
        rule: "push_delivery",
        severity: "warning" as const,
        title: "Push delivery below normal",
        firing: r.push.deliveryRatePct !== null && r.push.deliveryRatePct < PUSH_MIN_PCT,
      },
      {
        rule: "api_latency",
        severity: "warning" as const,
        title: "API p95 latency above 300 ms",
        firing: r.api.p95LatencyMs !== null && r.api.p95LatencyMs > API_P95_MAX_MS,
      },
      {
        rule: "dead_letters",
        severity: "critical" as const,
        title: "Dead-letter jobs present",
        firing: r.jobs.deadLetters > 0,
      },
      {
        rule: "backup_stale",
        severity: "critical" as const,
        title: "Last backup is older than 26 hours",
        firing: backupAge !== null && backupAge > BACKUP_MAX_AGE_H * HOUR,
      },
      {
        rule: "restore_test_stale",
        severity: "warning" as const,
        title: "Last restore test is older than 8 days",
        firing: restoreAge !== null && restoreAge > RESTORE_TEST_MAX_AGE_D * 24 * HOUR,
      },
      {
        rule: "audit_verify_failed",
        severity: "critical" as const,
        title: "Audit chain verification failed",
        firing: r.audit.lastVerifyOk === false,
      },
      {
        rule: "media_storage_alarm",
        severity: "warning" as const,
        title: "Families over the media storage alarm",
        firing: r.media.familiesOverStorageAlarm > 0,
      },
    ];
  }

  /** Job `admin.health-evaluate`: opens each firing rule once, resolves it when healthy. Returns the changes. */
  async function evaluate(): Promise<{ opened: string[]; resolved: string[] }> {
    const now = clock();
    const r = await report("24h");
    const opened: string[] = [];
    const resolved: string[] = [];
    for (const rule of rules(r, now)) {
      if (rule.firing) {
        if (await openIncident(db, rule.rule, rule.severity, rule.title, now)) opened.push(rule.rule);
      } else if (await resolveIncident(db, rule.rule, now)) resolved.push(rule.rule);
    }
    return { opened, resolved };
  }

  return { report, evaluate };
}

export type Health = ReturnType<typeof createHealth>;
