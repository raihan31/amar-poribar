import type { ModuleDefinition } from "../../platform/module.js";
import { registerProcessing, RETENTION_TEXT } from "../../platform/processing-registry.js";
import type { ExportDeps } from "./app/export-job.js";
import type { EraseReport } from "./app/export-registry.js";
import { registerPrivacyHooks } from "./app/privacy-hooks.js";
import {
  createPrivacyAdmin,
  type AdminOk,
  type AdminPrivacyCounts,
  type AdminPrivacyRequest,
  type AdminPrivacyRequestDetail,
} from "./infra/admin-facade.js";
import { POLICY_VERSION } from "./domain/policy.js";
import { reportEraseDone, startErasureNow, type ErasureDeps } from "./app/erasure.js";
import { erasureRoutes } from "./http/erasure-routes.js";
import { exportRoutes } from "./http/export-routes.js";
import { policyRoutes } from "./http/policy-routes.js";
import { getRetentionStatus, type RetentionPorts, type RetentionStatus } from "./app/retention-jobs.js";
import { eraseRetryJob, erasureSweepJob, exportCleanupJob, exportJob, retentionJob } from "./jobs.js";
import { cleanupExpiredExports } from "./app/export-job.js";
export * from "./events.js";
export type { AdminOk, AdminPrivacyCounts, AdminPrivacyRequest, AdminPrivacyRequestDetail };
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
  /** @staff-safe Last retention run: counts and timestamps only (FR-PRIV-06). */
  getRetentionStatus(): Promise<RetentionStatus>;
  /** FR-ADM-09. Newest first; person data is initials and a masked phone. @staff-safe */
  listRequestsForAdmin(filter?: {
    status?: string | string[];
    kind?: "export" | "erasure";
    limit?: number;
  }): Promise<AdminPrivacyRequest[]>;
  /** @staff-safe */
  getRequestForAdmin(requestId: string): Promise<AdminPrivacyRequestDetail | null>;
  /** @staff-safe Open (open and in progress), done and rejected requests. */
  countRequestsForAdmin(): Promise<AdminPrivacyCounts>;
  /** @staff-safe */
  adminMarkExportOffered(requestId: string): Promise<AdminOk>;
  /** @staff-safe Refused during the grace period unless the user waived it. */
  adminStartErasure(requestId: string): Promise<AdminOk>;
  /** @staff-safe */
  adminAdvance(requestId: string, step: string): Promise<AdminOk>;
  /** @staff-safe */
  adminReject(requestId: string, reason: string): Promise<AdminOk>;
  /** Supplies `notifications.purgeInbox` (bound by the composition layer: privacy does not depend on notifications). */
  bindInboxPurge(fn: (before: Date) => Promise<number>): void;
}

declare module "../../platform/module.js" {
  interface Facades {
    privacy: PrivacyFacade;
  }
}

const unboundInbox = () => Promise.reject(new Error("privacy: inbox purge port not bound"));

export const privacyModule: ModuleDefinition<PrivacyFacade> = {
  name: "privacy",
  dependsOn: ["identity", "families", "ledger", "comms"],
  register(app, ctx) {
    let inboxPurge: (before: Date) => Promise<number> = unboundInbox;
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
      const { identity, families, ledger, comms } = ctx.facades;
      if (!identity || !families || !ledger || !comms) {
        throw new Error("privacy: identity, families, ledger and comms must be registered first");
      }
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
      // privacy may not depend on notifications (SRS 3.3); the composition layer binds the inbox purge.
      const ports: RetentionPorts = {
        purgeDeletedTransactions: (before) => ledger.purgeDeletedTransactions(before),
        purgeExpiredInvites: (before) => families.purgeExpiredInvites(before),
        purgeOtpChallenges: (before) => identity.purgeOtpChallenges(before),
        purgeInbox: (before) => inboxPurge(before),
        purgeComms: (now, callLogBefore) => comms.purgeExpired(now, callLogBefore),
        purgeExports: () => cleanupExpiredExports(deps),
      };
      ctx.jobs.register(retentionJob({ db: ctx.db, clock: ctx.clock, ports, logger: ctx.logger }));
    }
    const identityFacade = ctx.facades?.identity;
    const admin = createPrivacyAdmin({
      db: ctx.db,
      clock: ctx.clock,
      identity: {
        getUserBasics: async (id) => (identityFacade ? identityFacade.getUserBasics(id) : null),
        maskPhone: (phone) => (identityFacade ? identityFacade.maskPhone(phone) : "***"),
        enableUser: async (id) => {
          await identityFacade?.enableUser(id);
        },
      },
      notify: async (userId, text) => {
        const user = await identityFacade?.getUserWithPhone(userId);
        if (!user || !ctx.ports?.sms) return;
        try {
          await ctx.ports.sms.send({ to: user.phone, text, kind: "notice" });
        } catch (e) {
          ctx.logger?.warn({ err: e }, "privacy: reject notice SMS failed");
        }
      },
      startErasure: async (id) => {
        if (!erasure) throw new Error("privacy: erasure is not available without privacy hooks");
        return startErasureNow(erasure, id);
      },
    });
    return {
      name: "privacy",
      ...admin,
      getCurrentPolicyVersion,
      async reportEraseDone(requestId, module, report) {
        if (!erasure) throw new Error("privacy: erasure is not available without privacy hooks");
        await reportEraseDone(erasure, requestId, module, report);
      },
      getRetentionStatus: () => getRetentionStatus(ctx.db),
      bindInboxPurge(fn) {
        inboxPurge = fn;
      },
    };
  },
};

registerProcessing({
  module: "privacy",
  dataTypes: ["export and erasure requests", "export files", "retention run counts"],
  purpose: "Data subject requests under PDPO",
  legalBasis: "Legal obligation",
  retention: `${RETENTION_TEXT.exportFile} for export files`,
  processors: ["storage", "hosting"],
  crossBorder: false,
});
