import { and, eq, gt, gte, lt, lte, sql } from "drizzle-orm";
import type { Db } from "../../../platform/db.js";
import type { AiStore, ReserveResult } from "../app/deps.js";
import { aiSummaries, aiUsage, aiUsageDaily } from "../schema.js";

class DailyDenied extends Error {}

export function createAiStore(db: Db): AiStore {
  return {
    async requestsUsed(familyId, month) {
      const [row] = await db
        .select({ requests: sql<number>`coalesce(sum(${aiUsage.requests}), 0)::int` })
        .from(aiUsage)
        .where(and(eq(aiUsage.familyId, familyId), eq(aiUsage.month, month)));
      return row?.requests ?? 0;
    },
    async reserve(familyId, month, feature, limit, daily) {
      // The advisory lock serialises reservations per family: without it two first-time inserts would both pass the
      // total check, because ON CONFLICT re-checks only against the statement's own snapshot.
      return db
        .transaction(async (tx): Promise<ReserveResult> => {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`ai_usage:${familyId}`}))`);
          const total = sql`(select coalesce(sum(requests), 0) from ai.ai_usage where family_id = ${familyId} and month = ${month})`;
          const today = sql`(select coalesce(sum(requests), 0) from ai.ai_usage_daily where family_id = ${familyId} and day = ${daily.day}::date)`;
          const monthly = await tx.execute(sql`
            insert into ai.ai_usage (family_id, month, feature, requests)
            select ${familyId}, ${month}, ${feature}, 1 where ${total} < ${limit}
            on conflict (family_id, month, feature) do update set requests = ai_usage.requests + 1
            where ${total} < ${limit}
            returning requests`);
          if (monthly.length === 0) return "monthly";
          const dayRows = await tx.execute(sql`
            insert into ai.ai_usage_daily (family_id, day, requests)
            select ${familyId}, ${daily.day}::date, 1 where ${today} < ${daily.limit}
            on conflict (family_id, day) do update set requests = ai_usage_daily.requests + 1
            where ${today} < ${daily.limit}
            returning requests`);
          // Throwing aborts the transaction, which takes back the monthly increment above.
          if (dayRows.length === 0) throw new DailyDenied();
          return "ok";
        })
        .catch((err: unknown) => {
          if (err instanceof DailyDenied) return "daily";
          throw err;
        });
    },
    async release(familyId, month, feature, day) {
      await db.transaction(async (tx) => {
        await tx
          .update(aiUsage)
          .set({ requests: sql`greatest(${aiUsage.requests} - 1, 0)` })
          .where(and(eq(aiUsage.familyId, familyId), eq(aiUsage.month, month), eq(aiUsage.feature, feature)));
        await tx
          .update(aiUsageDaily)
          .set({ requests: sql`greatest(${aiUsageDaily.requests} - 1, 0)` })
          .where(and(eq(aiUsageDaily.familyId, familyId), eq(aiUsageDaily.day, day)));
      });
    },
    async purgeDaily(beforeDay) {
      const rows = await db
        .delete(aiUsageDaily)
        .where(lt(aiUsageDaily.day, beforeDay))
        .returning({ f: aiUsageDaily.familyId });
      return rows.length;
    },
    async recordMetering(familyId, month, feature, d) {
      await db
        .insert(aiUsage)
        .values({
          familyId,
          month,
          feature,
          requests: d.requests,
          inputTokens: d.inputTokens,
          outputTokens: d.outputTokens,
          latencyMsSum: d.latencyMsSum,
          errors: d.errors,
        })
        .onConflictDoUpdate({
          target: [aiUsage.familyId, aiUsage.month, aiUsage.feature],
          set: {
            requests: sql`${aiUsage.requests} + ${d.requests}`,
            inputTokens: sql`${aiUsage.inputTokens} + ${d.inputTokens}`,
            outputTokens: sql`${aiUsage.outputTokens} + ${d.outputTokens}`,
            latencyMsSum: sql`${aiUsage.latencyMsSum} + ${d.latencyMsSum}`,
            errors: sql`${aiUsage.errors} + ${d.errors}`,
          },
        });
    },
    async requestsByFeature(familyId, month) {
      const rows = await db
        .select({ feature: aiUsage.feature, requests: aiUsage.requests })
        .from(aiUsage)
        .where(and(eq(aiUsage.familyId, familyId), eq(aiUsage.month, month)));
      return Object.fromEntries(rows.map((r) => [r.feature, r.requests]));
    },
    async dailyUsed(familyId, day) {
      const [row] = await db
        .select({ requests: aiUsageDaily.requests })
        .from(aiUsageDaily)
        .where(and(eq(aiUsageDaily.familyId, familyId), eq(aiUsageDaily.day, day)));
      return row?.requests ?? 0;
    },
    async tokenSums(month) {
      const [row] = await db
        .select({
          i: sql<string>`coalesce(sum(${aiUsage.inputTokens}), 0)`,
          o: sql<string>`coalesce(sum(${aiUsage.outputTokens}), 0)`,
        })
        .from(aiUsage)
        .where(eq(aiUsage.month, month));
      return { inputTokens: Number(row?.i ?? 0), outputTokens: Number(row?.o ?? 0) };
    },
    async listUsage(month, afterFamilyId, take) {
      const rows = await db
        .select({ familyId: aiUsage.familyId, used: sql<number>`sum(${aiUsage.requests})::int` })
        .from(aiUsage)
        .where(and(eq(aiUsage.month, month), afterFamilyId ? gt(aiUsage.familyId, afterFamilyId) : undefined))
        .groupBy(aiUsage.familyId)
        .orderBy(aiUsage.familyId)
        .limit(take);
      return rows;
    },
    async errorsByFeature(fromMonth, toMonth) {
      const rows = await db
        .select({ feature: aiUsage.feature, n: sql<string>`sum(${aiUsage.errors})` })
        .from(aiUsage)
        .where(and(gte(aiUsage.month, fromMonth), lte(aiUsage.month, toMonth)))
        .groupBy(aiUsage.feature);
      return Object.fromEntries(rows.map((r) => [r.feature, Number(r.n)]));
    },
    async findSummary(key) {
      const [row] = await db
        .select()
        .from(aiSummaries)
        .where(
          and(
            eq(aiSummaries.familyId, key.familyId),
            eq(aiSummaries.month, key.month),
            eq(aiSummaries.locale, key.locale),
            eq(aiSummaries.factsHash, key.factsHash),
          ),
        );
      return row ? { text: row.text, speechText: row.speechText, usedAi: row.usedAi } : null;
    },
    async saveSummary(key, value) {
      await db
        .insert(aiSummaries)
        .values({ ...key, text: value.text, speechText: value.speechText, usedAi: true })
        .onConflictDoNothing();
    },
  };
}
