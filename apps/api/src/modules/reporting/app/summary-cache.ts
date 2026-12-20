import type { MonthSummary } from "@amar-poribar/shared";

export const SUMMARY_CACHE_MAX = 500;
export const SUMMARY_CACHE_TTL_MS = 60_000;

interface Entry {
  value: MonthSummary;
  expiresAt: number;
}

/**
 * In-process LRU of month summaries keyed `familyId:viewerKey:month` (viewerKey is the user id because private
 * rows differ per viewer). Per process only: other instances may serve a value up to the TTL old (see README).
 */
export class SummaryCache {
  private readonly map = new Map<string, Entry>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly max = SUMMARY_CACHE_MAX,
    private readonly ttlMs = SUMMARY_CACHE_TTL_MS,
  ) {}

  static key(familyId: string, viewerKey: string, month: string): string {
    return `${familyId}:${viewerKey}:${month}`;
  }

  get size(): number {
    return this.map.size;
  }

  get(familyId: string, viewerKey: string, month: string): MonthSummary | undefined {
    const key = SummaryCache.key(familyId, viewerKey, month);
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= this.now()) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key); // refresh recency
    this.map.set(key, hit);
    return hit.value;
  }

  set(familyId: string, viewerKey: string, month: string, value: MonthSummary): void {
    const key = SummaryCache.key(familyId, viewerKey, month);
    this.map.delete(key);
    this.map.set(key, { value, expiresAt: this.now() + this.ttlMs });
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value as string;
      this.map.delete(oldest);
    }
  }

  /**
   * Drops every entry of `familyId` for every viewer. A change in month M also alters M+1 (its "previous"
   * figures), so the family is cleared whole instead of by month; entries are cheap to recompute.
   */
  invalidateFamily(familyId: string): void {
    const prefix = `${familyId}:`;
    for (const key of [...this.map.keys()]) if (key.startsWith(prefix)) this.map.delete(key);
  }
}

/** Cached wrapper; `hit` is exposed to the route for the test-only X-Cache header. */
export async function cachedMonthSummary(
  cache: SummaryCache,
  compute: () => Promise<MonthSummary>,
  familyId: string,
  viewerKey: string,
  month: string,
): Promise<{ summary: MonthSummary; hit: boolean }> {
  const cached = cache.get(familyId, viewerKey, month);
  if (cached) return { summary: cached, hit: true };
  const summary = await compute();
  cache.set(familyId, viewerKey, month, summary);
  return { summary, hit: false };
}
