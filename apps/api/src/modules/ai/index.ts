import type { ModuleDefinition } from "../../platform/module.js";
import { registerProcessing, RETENTION_TEXT } from "../../platform/processing-registry.js";
import type { AiDeps, AiStore } from "./app/deps.js";
import { createEntitlementsPort } from "./app/entitlements-port.js";
import { dhakaDay } from "./app/daily-ceiling.js";
import { createAdminUsage, type UsageSummary } from "./infra/admin-usage.js";
import { getUsage } from "./app/quota.js";
import {
  countAiErrorsAndFallbacks,
  getCostPerActiveFamily,
  getFamilyAiUsage,
  listFamiliesNearQuota,
  type AiErrorCounts,
  type CostPerActiveFamily,
  type FamilyAiUsage,
  type NearQuotaFamily,
} from "./app/usage.js";
import { usageRoutes } from "./http/usage-routes.js";
import { purgeDailyJob } from "./jobs.js";
import { askRoutes } from "./http/ask-routes.js";
import { parseRoutes } from "./http/parse-routes.js";
import { receiptRoutes } from "./http/receipt-routes.js";
import { summaryRoutes } from "./http/summary-routes.js";
import { claudeClientOf, createClaudeClient, type AiClient, type ClaudeClient } from "./infra/claude-client.js";
import { createAiStore } from "./infra/store.js";
export * from "./events.js";

export type { UsageSummary };
export type { AiClient, AiErrorCounts, AiStore, ClaudeClient, CostPerActiveFamily, FamilyAiUsage, NearQuotaFamily };
export { createClaudeClient };

/** What the composition root puts in `ModuleContext.config.ai`. */
export interface AiConfig {
  client?: AiClient | undefined;
  model?: string | undefined;
  priceInPerMtokBdt?: number | undefined;
  priceOutPerMtokBdt?: number | undefined;
}

/** Public surface of the ai module. Other modules may import only this file (SRS R1). */
export interface AiFacade {
  readonly name: "ai";
  /** Requests used in `month` (YYYY-MM) and the family's monthly quota. */
  getUsage(familyId: string, month: string): Promise<{ month: string; requests: number; quota: number }>;
  /** Requests denied by the daily cost ceiling since the start of today (Dhaka), this process (FR-ADM-10). */
  countCeilingHitsToday(): number;
  /** Request and token totals for one family and month (YYYY-MM); numbers only. @staff-safe */
  getUsageSummary(familyId: string, month: string): Promise<UsageSummary>;
  /** Platform-wide totals and cost for a month (FR-ADM-10). @staff-safe */
  getCostSummary(month: string): Promise<UsageSummary>;
  /** @staff-safe Counts for one family and month: no prompts, answers or user text. */
  getFamilyAiUsage(familyId: string, month: string): Promise<FamilyAiUsage>;
  /** @staff-safe Families at or above `threshold` of their monthly quota this month, ascending family id. */
  listFamiliesNearQuota(opts: {
    threshold?: number;
    limit: number;
    cursor?: string | null;
  }): Promise<{ items: NearQuotaFamily[]; nextCursor: string | null }>;
  /** @staff-safe Token cost for `month` divided by families with at least one transaction that month. */
  getCostPerActiveFamily(month: string): Promise<CostPerActiveFamily>;
  /** @staff-safe Model errors and the deterministic fallbacks they caused, months inclusive (YYYY-MM). */
  countAiErrorsAndFallbacks(range: { fromMonth: string; toMonth: string }): Promise<AiErrorCounts>;
}

declare module "../../platform/module.js" {
  interface Facades {
    ai: AiFacade;
  }
}

export interface AiModuleOverrides extends AiConfig {
  store?: AiStore;
}

/** The module with its ports replaceable, so tests run without a database or a real model. */
export function createAiModule(overrides: AiModuleOverrides = {}): ModuleDefinition<AiFacade> {
  return {
    name: "ai",
    dependsOn: ["families", "ledger", "billing"],
    register(app, ctx) {
      const { families, ledger } = ctx.facades;
      if (!families || !ledger) throw new Error("ai: families and ledger must be registered first");
      let hits = { day: dhakaDay(ctx.clock()), count: 0 };
      const onHit = (ctx.config as { metrics?: { aiCeilingHit?: () => void } } | undefined)?.metrics?.aiCeilingHit;
      const cfg = (ctx.config as { ai?: AiConfig } | undefined)?.ai ?? {};
      const deps: AiDeps = {
        store: overrides.store ?? createAiStore(ctx.db),
        families,
        entitlements: createEntitlementsPort({ families, billing: ctx.facades.billing, flags: ctx.flags }),
        ledger,
        claude: claudeClientOf(
          "client" in overrides ? overrides.client : cfg.client,
          "model" in overrides ? overrides.model : cfg.model,
        ),
        clock: ctx.clock,
        prices: { inPerMtokBdt: cfg.priceInPerMtokBdt ?? 0, outPerMtokBdt: cfg.priceOutPerMtokBdt ?? 0 },
        onCeilingHit: (day) => {
          if (hits.day !== day) hits = { day, count: 0 };
          hits.count++;
          onHit?.();
        },
      };
      ctx.jobs.register(purgeDailyJob({ store: deps.store, clock: ctx.clock, logger: ctx.logger }));
      parseRoutes(app, deps);
      summaryRoutes(app, deps);
      askRoutes(app, deps);
      receiptRoutes(app, deps);
      const usage = createAdminUsage(ctx.db);
      usageRoutes(app, deps);
      return {
        name: "ai",
        ...usage,
        getUsage: (familyId, month) => getUsage(deps, familyId, month),
        getFamilyAiUsage: (familyId, month) => getFamilyAiUsage(deps, familyId, month),
        listFamiliesNearQuota: (opts) => listFamiliesNearQuota(deps, opts),
        getCostPerActiveFamily: (month) => getCostPerActiveFamily(deps, month),
        countAiErrorsAndFallbacks: (range) => countAiErrorsAndFallbacks(deps, range),
        countCeilingHitsToday: () => (hits.day === dhakaDay(ctx.clock()) ? hits.count : 0),
      };
    },
  };
}

export const aiModule = createAiModule();

registerProcessing({
  module: "ai",
  dataTypes: ["entry text (without names or full phone numbers)", "voice transcripts", "usage counters"],
  purpose: "AI parsing of free-text and voice entries",
  legalBasis: "Consent (AI features are opt-in)",
  retention: `${RETENTION_TEXT.aiLog} for AI logs`,
  processors: ["anthropic", "hosting"],
  crossBorder: true,
});
