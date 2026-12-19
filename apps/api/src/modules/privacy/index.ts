import type { ModuleDefinition } from "../../platform/module.js";
import type { ExportDeps } from "./app/export-job.js";
import type { EraseReport } from "./app/export-registry.js";
import { registerPrivacyHooks } from "./app/privacy-hooks.js";
import { POLICY_VERSION } from "./domain/policy.js";
import { reportEraseDone, type ErasureDeps } from "./app/erasure.js";
import { erasureRoutes } from "./http/erasure-routes.js";
import { exportRoutes } from "./http/export-routes.js";
import { policyRoutes } from "./http/policy-routes.js";
import { eraseRetryJob, erasureSweepJob, exportCleanupJob, exportJob } from "./jobs.js";
export * from "./events.js";
/**
 * Hook registry types (FR-PRIV-03/04). Modules register through `ctx.privacyHooks.registerExportHook(name, fn)`
 * and `ctx.privacyHooks.registerEraseHook(name, fn)` in `register()`; the registry object lives in the platform
 * layer so registering needs no import of this module (SRS §3.3: privacy depends on the others, not the reverse).
 */
export type {
  EraseContext,
  EraseHook,
  EraseReport,
  ExportFile,
  ExportHook,
  ExportSection,
  PrivacyHooks,
} from "./app/export-registry.js";

/** The current privacy policy version; `identity.consents` records it on acceptance (FR-AUTH-10). */
export function getCurrentPolicyVersion(): string {
  return POLICY_VERSION;
}

/** Public surface of the privacy module. Other modules may import only this file (SRS R1). */
export interface PrivacyFacade {
  readonly name: "privacy";
  getCurrentPolicyVersion(): string;
  /** A module reports it finished erasing a user for `requestId` (counts only); completes the request when all did. */
  reportEraseDone(requestId: string, module: string, report: EraseReport): Promise<void>;
}

declare module "../../platform/module.js" {
  interface Facades {
    privacy: PrivacyFacade;
  }
}

export const privacyModule: ModuleDefinition<PrivacyFacade> = {
  name: "privacy",
  dependsOn: ["identity", "families", "ledger", "comms"],
  register(app, ctx) {
    policyRoutes(app);
    let erasure: ErasureDeps | undefined;
    // The policy endpoint is public and needs no services (unit tests register the module with an empty ctx).
    if (ctx.privacyHooks) {
      const deps: ExportDeps = {
        db: ctx.db,
        bus: ctx.bus,
        jobs: ctx.jobs,
        storage: ctx.storage,
        limiter: ctx.limiter,
        hooks: ctx.privacyHooks,
        clock: ctx.clock,
        logger: ctx.logger,
      };
      registerPrivacyHooks(ctx.privacyHooks, deps);
      exportRoutes(app, deps);
      ctx.jobs.register(exportJob(deps));
      ctx.jobs.register(exportCleanupJob(deps));
      const { identity, families } = ctx.facades;
      if (!identity || !families) throw new Error("privacy: identity and families must be registered first");
      erasure = {
        db: ctx.db,
        bus: ctx.bus,
        hooks: ctx.privacyHooks,
        identity,
        families,
        clock: ctx.clock,
        logger: ctx.logger,
      };
      erasureRoutes(app, erasure);
      ctx.jobs.register(erasureSweepJob(erasure));
      ctx.jobs.register(eraseRetryJob(erasure));
    }
    return {
      name: "privacy",
      getCurrentPolicyVersion,
      async reportEraseDone(requestId, module, report) {
        if (!erasure) throw new Error("privacy: erasure is not available without privacy hooks");
        await reportEraseDone(erasure, requestId, module, report);
      },
    };
  },
};
