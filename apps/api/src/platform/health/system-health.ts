import { sql } from "drizzle-orm";
import type { Db } from "../db.js";
import { healthSamples } from "./schema.js";

export interface SystemHealth {
  asOf: Date | null;
  /** Latest value per metric key (`http_p95_seconds`, `otp_delivery_rate`, `push_delivery_rate`, ...). */
  metrics: Record<string, number>;
}

/** @staff-safe Latest one-minute health samples. Numbers only (FR-ADM-10). */
export async function getSystemHealth(db: Db): Promise<SystemHealth> {
  const rows = await db
    .selectDistinctOn([healthSamples.key], { key: healthSamples.key, at: healthSamples.at, value: healthSamples.value })
    .from(healthSamples)
    .orderBy(healthSamples.key, sql`${healthSamples.at} desc`);
  const metrics: Record<string, number> = {};
  let asOf: Date | null = null;
  for (const r of rows) {
    metrics[r.key] = r.value;
    if (!asOf || r.at > asOf) asOf = r.at;
  }
  return { asOf, metrics };
}
