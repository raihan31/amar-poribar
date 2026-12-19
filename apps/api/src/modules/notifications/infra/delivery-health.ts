import { and, gte, lte, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import { deliveryStats } from "../schema.js";

export interface DeliveryHealth {
  channels: { channel: string; ok: number; failed: number; successRate: number | null }[];
}

/** @staff-safe Delivery counters per channel for a day range (YYYY-MM-DD, inclusive). No recipients or content. */
export async function getDeliveryHealth(db: Db, range: { from: string; to: string }): Promise<DeliveryHealth> {
  const rows = await db
    .select({
      channel: deliveryStats.channel,
      ok: sql<number>`coalesce(sum(${deliveryStats.ok}), 0)::int`,
      failed: sql<number>`coalesce(sum(${deliveryStats.failed}), 0)::int`,
    })
    .from(deliveryStats)
    .where(and(gte(deliveryStats.day, range.from), lte(deliveryStats.day, range.to)))
    .groupBy(deliveryStats.channel)
    .orderBy(deliveryStats.channel);
  return {
    channels: rows.map((r) => {
      const ok = Number(r.ok);
      const failed = Number(r.failed);
      return { channel: r.channel, ok, failed, successRate: ok + failed > 0 ? ok / (ok + failed) : null };
    }),
  };
}
