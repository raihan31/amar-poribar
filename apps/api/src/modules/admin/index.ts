import type { ModuleDefinition } from "../../platform/module.js";
import { registerProcessing } from "../../platform/processing-registry.js";
import { createStaffAuth, type StaffAuth } from "./app/staff-auth.js";
import { auditVerifyJob } from "./jobs.js";
import { createFamiliesAdmin } from "./app/families.js";
import { createFamilyActions } from "./app/family-actions.js";
import { createPrivacyQueue } from "./app/privacy-queue.js";
import { z } from "zod";
import { defineJob } from "../../platform/jobs/define.js";
import { createHealth } from "./app/health.js";
import { createStaffAdmin } from "./app/staff.js";
import { createPlansAdmin } from "./app/plans.js";
import { createOverview } from "./app/overview.js";
import { adminRoutes } from "./http/routes.js";
export * from "./events.js";

/** Public surface of the admin module. Other modules may import only this file (SRS R1). */
export interface AdminFacade {
  readonly name: "admin";
}

export { createStaffAuth };
export { appendAudit, verifyAuditChain } from "./app/audit.js";
export type { AuditEntry, AuditTx, VerifyResult } from "./app/audit.js";
export { runAdminCli } from "./cli.js";
export type { AdminCliDeps } from "./cli.js";
export type { StaffAuth };

/** The part of `ModuleContext.config` the admin module needs. */
export interface AdminConfig {
  staffJwtSecret: string;
  staffTotpEncKey: string;
}

export function staffAuthConfig(config: unknown): { jwtSecret: string; totpKey: Buffer } {
  const c = config as Partial<AdminConfig> | undefined;
  if (!c?.staffJwtSecret || !c.staffTotpEncKey)
    throw new Error("admin: staffJwtSecret and staffTotpEncKey are required");
  return { jwtSecret: c.staffJwtSecret, totpKey: Buffer.from(c.staffTotpEncKey, "base64") };
}

declare module "../../platform/module.js" {
  interface Facades {
    admin: AdminFacade;
  }
}

export const adminModule: ModuleDefinition<AdminFacade> = {
  name: "admin",
  dependsOn: [
    "ai",
    "billing",
    "comms",
    "families",
    "identity",
    "ledger",
    "lending",
    "notifications",
    "privacy",
    "shopping",
  ],
  register(app, ctx) {
    const f = ctx.facades;
    if (!f.families || !f.identity || !f.ai || !f.billing || !f.ledger || !f.comms || !f.lending || !f.shopping)
      throw new Error("admin: dependent modules must be registered first");
    const families = createFamiliesAdmin({
      db: ctx.db,
      clock: ctx.clock,
      families: f.families,
      identity: f.identity,
      ai: f.ai,
      billing: f.billing,
      ledger: f.ledger,
      comms: f.comms,
      lending: f.lending,
      shopping: f.shopping,
    });
    const { ai, notifications } = f;
    if (!ai || !notifications) throw new Error("admin: ai and notifications facades are required");
    const health = createHealth({
      db: ctx.db,
      clock: ctx.clock,
      smsProvider: (ctx.config as { smsGateway?: string }).smsGateway ?? "fake",
      notifications,
      ai,
      jobs: ctx.jobs,
    });
    ctx.jobs.register(
      defineJob({
        name: "admin.health-evaluate",
        schema: z.object({}).passthrough(),
        cron: "*/5 * * * *",
        retryLimit: 0,
        handler: async () => {
          await health.evaluate();
        },
      }),
    );
    const { billing: bl, ai: aiF } = f;
    if (!bl || !aiF || !f.families) throw new Error("admin: billing, ai and families must be registered first");
    const plans = createPlansAdmin({
      db: ctx.db,
      clock: ctx.clock,
      ports: { billing: bl, ai: aiF, families: f.families },
    });
    if (!f.privacy) throw new Error("admin: privacy facade is required for the overview");
    const overview = createOverview({
      clock: ctx.clock,
      families: f.families,
      ledger: f.ledger,
      ai: aiF,
      identity: f.identity,
      privacy: f.privacy,
    });
    const staffAuth = createStaffAuth({ db: ctx.db, clock: ctx.clock, ...staffAuthConfig(ctx.config) });
    const staff = createStaffAdmin({
      db: ctx.db,
      clock: ctx.clock,
      auth: staffAuth,
      mailer: ctx.ports.mailer,
      adminUrl: (ctx.config as { adminUrl?: string }).adminUrl ?? "http://localhost:3002",
    });
    adminRoutes(
      app,
      staffAuth,
      ctx.db,
      ctx.clock,
      families,
      health,
      plans,
      overview,
      staff,
      f.privacy
        ? {
            db: ctx.db,
            clock: ctx.clock,
            queue: createPrivacyQueue({
              privacy: f.privacy,
              clock: ctx.clock,
              familyName: async (id) => (await f.families?.getFamilyForAdmin(id))?.name ?? null,
            }),
          }
        : undefined,
      createFamilyActions({ db: ctx.db, clock: ctx.clock, families: f.families, billing: bl }),
    );
    ctx.jobs.register(auditVerifyJob({ db: ctx.db, logger: ctx.logger }));
    return { name: "admin" };
  },
};

registerProcessing({
  module: "admin",
  dataTypes: ["staff accounts", "staff sessions", "audit log"],
  purpose: "Support operations and accountability",
  legalBasis: "Legitimate interest (security and audit)",
  retention: "Audit log is append-only and kept for accountability",
  processors: ["hosting"],
  crossBorder: false,
});
