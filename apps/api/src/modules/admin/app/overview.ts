// Staff overview numbers (FR-ADM-02, screen C1). Aggregates from @staff-safe facades only (DEC-18).
import { z } from "zod";
import { dhakaMonth } from "./families.js";

export const AVG_MEMBERS_GOAL = 2.5;
export const AI_COST_GOAL_PAISA = 1500;
export const OTP_FAILURE_NORMAL_MAX = 0.015;
const CACHE_MS = 60_000;
const WEEKS = 8;
const DAY_MS = 86_400_000;

export const OverviewSchema = z.object({
  asOf: z.string(),
  windowDays: z.number(),
  activeFamilies: z.number(),
  activeFamiliesChange: z.number(),
  avgMembersPerFamily: z.number(),
  avgMembersGoal: z.number(),
  aiCostPerActiveFamilyPaisa: z.number(),
  aiCostGoalPaisa: z.number(),
  openPrivacyRequests: z.number(),
  oldestOpenPrivacyDays: z.number().nullable(),
  attention: z.array(
    z.object({
      kind: z.enum(["quota_90", "otp_failures", "no_owner"]),
      count: z.number().optional(),
      rate: z.number().optional(),
      normalMax: z.number().optional(),
      link: z.string().optional(),
    }),
  ),
  newFamiliesPerWeek: z.array(z.object({ weekStart: z.string(), count: z.number() })),
});
export type Overview = z.infer<typeof OverviewSchema>;

/** The facades this service needs, bound by the composition. */
export interface OverviewDeps {
  clock: () => Date;
  families: {
    getOverviewStats(o: {
      now: Date;
      weeks: number;
    }): Promise<{ totalFamilies: number; totalMembers: number; newPerWeek: { weekStart: string; count: number }[] }>;
    listFamiliesWithoutOwner(): Promise<unknown[]>;
  };
  ledger: { countActiveFamiliesBetween(from: Date, to: Date): Promise<number> };
  ai: {
    getCostPerActiveFamily(month: string): Promise<{ perFamilyBdt: number }>;
    listFamiliesNearQuota(o: {
      threshold?: number;
      limit: number;
      cursor?: string | null;
    }): Promise<{ items: unknown[]; nextCursor: string | null }>;
  };
  identity: { getOtpHealth(r: { from: Date; to: Date }): Promise<{ failureRate: number | null }> };
  privacy: {
    listRequestsForAdmin(f: { status: string[]; limit?: number }): Promise<{ requestedAt: Date }[]>;
  };
}

export function createOverview(deps: OverviewDeps) {
  const cache = new Map<number, { at: number; value: Overview }>();

  async function countNearQuota(): Promise<number> {
    let n = 0;
    let cursor: string | null = null;
    do {
      const page: { items: unknown[]; nextCursor: string | null } = await deps.ai.listFamiliesNearQuota({
        threshold: 0.9,
        limit: 500,
        cursor,
      });
      n += page.items.length;
      cursor = page.nextCursor;
    } while (cursor);
    return n;
  }

  async function compute(days: number): Promise<Overview> {
    const now = deps.clock();
    // ledger ranges are half open; +1 ms makes an entry stamped exactly `now` count
    const from = new Date(now.getTime() - days * DAY_MS);
    const prevFrom = new Date(from.getTime() - days * DAY_MS);
    const [active, prevActive, stats, cost, nearQuota, noOwner, otp, open] = await Promise.all([
      deps.ledger.countActiveFamiliesBetween(from, new Date(now.getTime() + 1)),
      deps.ledger.countActiveFamiliesBetween(prevFrom, from),
      deps.families.getOverviewStats({ now, weeks: WEEKS }),
      deps.ai.getCostPerActiveFamily(dhakaMonth(now)),
      countNearQuota(),
      deps.families.listFamiliesWithoutOwner(),
      deps.identity.getOtpHealth({ from, to: now }),
      deps.privacy.listRequestsForAdmin({ status: ["open", "in_progress"], limit: 1000 }),
    ]);
    const oldest = open.reduce<Date | null>((m, r) => (!m || r.requestedAt < m ? r.requestedAt : m), null);
    const attention: Overview["attention"] = [];
    if (nearQuota > 0) attention.push({ kind: "quota_90", count: nearQuota, link: "/families?quotaOver=90" });
    if (otp.failureRate !== null && otp.failureRate > OTP_FAILURE_NORMAL_MAX)
      attention.push({
        kind: "otp_failures",
        rate: Math.round(otp.failureRate * 1000) / 1000,
        normalMax: OTP_FAILURE_NORMAL_MAX,
      });
    if (noOwner.length > 0)
      attention.push({ kind: "no_owner", count: noOwner.length, link: "/families?status=no_owner" });
    return {
      asOf: now.toISOString(),
      windowDays: days,
      activeFamilies: active,
      activeFamiliesChange: active - prevActive,
      avgMembersPerFamily:
        stats.totalFamilies > 0 ? Math.round((stats.totalMembers / stats.totalFamilies) * 10) / 10 : 0,
      avgMembersGoal: AVG_MEMBERS_GOAL,
      aiCostPerActiveFamilyPaisa: Math.round(cost.perFamilyBdt * 100),
      aiCostGoalPaisa: AI_COST_GOAL_PAISA,
      openPrivacyRequests: open.length,
      oldestOpenPrivacyDays: oldest ? Math.floor((now.getTime() - oldest.getTime()) / DAY_MS) : null,
      attention,
      newFamiliesPerWeek: stats.newPerWeek,
    };
  }

  return {
    /** Cached for 60 s per window length (FR-ADM-02). */
    async get(days: number): Promise<Overview> {
      const hit = cache.get(days);
      const t = Date.now();
      if (hit && t - hit.at < CACHE_MS) return hit.value;
      const value = await compute(days);
      cache.set(days, { at: t, value });
      return value;
    },
  };
}
export type OverviewService = ReturnType<typeof createOverview>;
