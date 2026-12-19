import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../db.js";
import { healthIncidents, healthSamples, jobState } from "./schema.js";

export interface HealthIncident {
  at: Date;
  severity: "info" | "warning" | "critical";
  title: string;
  status: "open" | "resolved";
}

/** @staff-safe Opens an incident for `rule` unless one is already open. Returns true when a row was created. */
export async function openIncident(
  db: Db,
  rule: string,
  severity: HealthIncident["severity"],
  title: string,
  now: Date,
): Promise<boolean> {
  const r = await db
    .insert(healthIncidents)
    .values({ rule, severity, title, openedAt: now })
    .onConflictDoNothing()
    .returning({ id: healthIncidents.id });
  return r.length > 0;
}

/** @staff-safe Resolves the open incident of `rule`, if any. Returns true when one was resolved. */
export async function resolveIncident(db: Db, rule: string, now: Date): Promise<boolean> {
  const r = await db
    .update(healthIncidents)
    .set({ status: "resolved", resolvedAt: now })
    .where(and(eq(healthIncidents.rule, rule), eq(healthIncidents.status, "open")))
    .returning({ id: healthIncidents.id });
  return r.length > 0;
}

/** @staff-safe Open incidents plus those opened since `since`, newest first. */
export async function listIncidents(db: Db, since: Date): Promise<HealthIncident[]> {
  const rows = await db
    .select()
    .from(healthIncidents)
    .where(
      sql`${healthIncidents.status} = 'open' or ${healthIncidents.openedAt} >= ${since.toISOString()}::timestamptz`,
    )
    .orderBy(desc(healthIncidents.openedAt))
    .limit(50);
  return rows.map((r) => ({
    at: r.openedAt,
    severity: r.severity as HealthIncident["severity"],
    title: r.title,
    status: r.status as HealthIncident["status"],
  }));
}

export interface JobStateView {
  lastRunAt: Date;
  lastOk: boolean;
  failures: number;
}

/** @staff-safe Last-run rows written by the platform jobs, by name. */
export async function getJobStates(db: Db, names: readonly string[]): Promise<Map<string, JobStateView>> {
  const rows = await db.select().from(jobState);
  return new Map(
    rows
      .filter((r) => names.includes(r.name))
      .map((r) => [r.name, { lastRunAt: r.lastRunAt, lastOk: r.lastOk, failures: r.failures }]),
  );
}

/** @staff-safe Average of each metric over `[from, to]`; metrics with no sample are absent. */
export async function getHealthWindow(db: Db, from: Date, to: Date): Promise<Record<string, number>> {
  const rows = await db
    .select({ key: healthSamples.key, avg: sql<number>`avg(${healthSamples.value})::float8` })
    .from(healthSamples)
    .where(
      sql`${healthSamples.at} >= ${from.toISOString()}::timestamptz and ${healthSamples.at} <= ${to.toISOString()}::timestamptz`,
    )
    .groupBy(healthSamples.key);
  return Object.fromEntries(rows.map((r) => [r.key, Number(r.avg)]));
}

/** @staff-safe Sum of a metric over `[from, to]`. */
export async function sumHealthWindow(db: Db, key: string, from: Date, to: Date): Promise<number> {
  const [r] = await db
    .select({ s: sql<number>`coalesce(sum(${healthSamples.value}), 0)::float8` })
    .from(healthSamples)
    .where(
      sql`${healthSamples.key} = ${key} and ${healthSamples.at} >= ${from.toISOString()}::timestamptz and ${healthSamples.at} <= ${to.toISOString()}::timestamptz`,
    );
  return Number(r?.s ?? 0);
}

/** @staff-safe Queue depth and failed jobs since `since`, from the job queue's tables; zeros when it is not running. */
export async function getQueueStats(db: Db, since: Date): Promise<{ queueDepth: number; failedSince: number }> {
  const has = await db.execute(sql`select to_regclass('platform_jobs.job') is not null as ok`);
  if (!(has[0] as { ok?: boolean } | undefined)?.ok) return { queueDepth: 0, failedSince: 0 };
  const r = await db.execute(
    sql`select
      (select count(*) from platform_jobs.job where state in ('created','retry'))::int as depth,
      (select count(*) from platform_jobs.job where state = 'failed' and completed_on >= ${since.toISOString()}::timestamptz)::int as failed`,
  );
  const row = r[0] as { depth?: number; failed?: number } | undefined;
  return { queueDepth: Number(row?.depth ?? 0), failedSince: Number(row?.failed ?? 0) };
}
