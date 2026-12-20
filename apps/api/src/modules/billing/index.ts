import type { ModuleDefinition } from "../../platform/module.js";
import { registerProcessing } from "../../platform/processing-registry.js";
import { getPlanCatalogue, type PlanLimits, type PlanView } from "./app/catalogue.js";
import { createEntitlements, type Entitlements, type FeatureKey, type OverrideInput } from "./app/entitlements.js";
import {
  createBillingAdmin,
  type AdminOk,
  type AdminPlanView,
  type FamilyBillingSummary,
  type LimitValue,
  type PlanStats,
  type PlanUpdateInput,
} from "./app/admin-facade.js";
import { createBillingApp, snapshotOf } from "./app/checkout.js";
import { selectGateway } from "./infra/gateway-factory.js";
import type { GatewayProvider, PaymentGateway } from "./infra/payment-gateway.js";
import { getSubscription } from "./infra/subscription-repo.js";
import { billingRoutes } from "./http/routes.js";
import { webhookRoutes } from "./http/webhook-routes.js";
import { createWebhooks } from "./app/webhooks.js";
import { reconcilePaymentsJob, subscriptionSweepJob } from "./jobs.js";
import { createSubscriptionSweep } from "./app/subscription-jobs.js";
import { entitlementsRoutes } from "./http/entitlements-routes.js";
import { invoiceRoutes } from "./http/invoice-routes.js";
import { planRoutes } from "./http/plan-routes.js";
export * from "./events.js";
export type { AdminOk, AdminPlanView, FamilyBillingSummary, LimitValue, PlanStats, PlanUpdateInput };
export type { PlanLimits, PlanView, Entitlements, FeatureKey, OverrideInput };

/** Public surface of the billing module. Other modules may import only this file (SRS R1). */
export interface BillingFacade {
  readonly name: "billing";
  getPlanCatalogue(): Promise<PlanView[]>;
  /** Effective plan limits for a family, cached 60 s (FR-BILL-05). */
  entitlements(familyId: string): Promise<Entitlements>;
  /** Throws `HttpError(402, "plan_required", ..., {feature})`. */
  assertFeature(familyId: string, feature: FeatureKey): Promise<void>;
  /** `currentCount` is the count before the add; throws `HttpError(409, "plan_member_limit")` when full. */
  assertMemberCapacity(familyId: string, currentCount: number): Promise<void>;
  /** Staff quota override; busts the cache. */
  setOverride(familyId: string, input: OverrideInput): Promise<void>;
  /** @staff-safe */
  getFamilyBilling(familyId: string): Promise<FamilyBillingSummary>;
  /** @staff-safe */
  adminChangePlan(familyId: string, planId: string, interval?: "month" | "year"): Promise<AdminOk>;
  /** Adds `extraEntries` to the family's monthly AI entries. @staff-safe */
  adminSetQuotaOverride(familyId: string, extraEntries: number, reason: string, staffId?: string): Promise<AdminOk>;
  /** @staff-safe */
  getPlanStats(): Promise<PlanStats>;
  /** FR-ADM-07. All plans with limits and `familyCount`. @staff-safe */
  adminListPlans(): Promise<AdminPlanView[]>;
  /** FR-ADM-07. Edits prices and limits (new periods only); returns before and after. @staff-safe */
  adminUpdatePlan(planId: string, input: PlanUpdateInput): Promise<{ before: AdminPlanView; after: AdminPlanView }>;
}

declare module "../../platform/module.js" {
  interface Facades {
    billing: BillingFacade;
  }
}

export const billingModule: ModuleDefinition<BillingFacade> = {
  name: "billing",
  dependsOn: ["families"],
  register(app, ctx) {
    const families = ctx.facades.families;
    if (!families) throw new Error("billing: families must be registered first");
    const service = createEntitlements({
      db: ctx.db,
      clock: ctx.clock,
      subscriptionOf: async (familyId) => snapshotOf(await getSubscription(ctx.db, familyId)),
    });
    // One gateway instance per provider (the fake keeps its payments in memory); tests may inject their own.
    const cfg = ctx.config as {
      publicWebUrl?: string;
      billing?: { env?: Record<string, string | undefined>; gatewayFor?: (p: GatewayProvider) => PaymentGateway };
    };
    const gateways = new Map<GatewayProvider, PaymentGateway>();
    const gatewayFor =
      cfg?.billing?.gatewayFor ??
      ((p: GatewayProvider) => {
        let g = gateways.get(p);
        if (!g) gateways.set(p, (g = selectGateway(p, cfg?.billing?.env ?? {})));
        return g;
      });
    const billingApp = createBillingApp({
      db: ctx.db,
      clock: ctx.clock,
      publicWebUrl: cfg?.publicWebUrl ?? "http://localhost:3000",
      gatewayFor,
      requireRole: (f, u, r) => families.requireRole(f, u, r),
      entitlements: (f) => service.entitlements(f),
      invalidate: (f) => service.invalidate(f),
    });
    ctx.bus.on("billing.SubscriptionChanged.v1", "billing.bust-entitlements", (e) => {
      service.invalidate(e.payload.familyId);
    });
    const admin = createBillingAdmin({
      db: ctx.db,
      bus: ctx.bus,
      entitlements: (f) => service.entitlements(f),
      invalidate: (f) => service.invalidate(f),
      invalidateAll: () => service.invalidateAll(),
      countFamilies: () => families.countFamilies(),
      setOverride: (f, input) => service.setOverride(f, input),
    });
    const webhooks = createWebhooks({
      db: ctx.db,
      bus: ctx.bus,
      clock: ctx.clock,
      logger: ctx.logger,
      gatewayFor,
      invalidate: (f) => service.invalidate(f),
    });
    ctx.jobs.register(reconcilePaymentsJob({ webhooks }));
    const sweep = createSubscriptionSweep({
      db: ctx.db,
      bus: ctx.bus,
      clock: ctx.clock,
      invalidate: (f) => service.invalidate(f),
      logger: ctx.logger,
    });
    ctx.jobs.register(subscriptionSweepJob({ sweep }));
    billingRoutes(app, billingApp);
    invoiceRoutes(app, billingApp);
    webhookRoutes(app, webhooks);
    planRoutes(app, { db: ctx.db });
    entitlementsRoutes(app, { service, requireRole: (f, u, r) => families.requireRole(f, u, r) });
    return {
      name: "billing",
      getPlanCatalogue: () => getPlanCatalogue(ctx.db),
      entitlements: (familyId) => service.entitlements(familyId),
      assertFeature: (familyId, feature) => service.assertFeature(familyId, feature),
      assertMemberCapacity: (familyId, count) => service.assertMemberCapacity(familyId, count),
      setOverride: (familyId, input) => service.setOverride(familyId, input),
      ...admin,
    };
  },
};

registerProcessing({
  module: "billing",
  dataTypes: ["plan and subscription state", "payment references"],
  purpose: "Subscriptions and plan limits",
  legalBasis: "Contract; legal obligation (tax records)",
  retention: "Subscription records are kept while the account exists",
  processors: ["payments", "hosting"],
  crossBorder: false,
});
