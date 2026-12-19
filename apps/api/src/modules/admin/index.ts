import type { ModuleDefinition } from "../../platform/module.js";
import { createStaffAuth, type StaffAuth } from "./app/staff-auth.js";
import { createPlansAdmin } from "./app/plans.js";
import { adminRoutes } from "./http/routes.js";
export * from "./events.js";

/** Public surface of the admin module. Other modules may import only this file (SRS R1). */
export interface AdminFacade {
  readonly name: "admin";
}

export { createStaffAuth };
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
    const { billing, ai, families } = ctx.facades;
    if (!billing || !ai || !families) throw new Error("admin: billing, ai and families must be registered first");
    const plans = createPlansAdmin({ db: ctx.db, clock: ctx.clock, ports: { billing, ai, families } });
    adminRoutes(app, createStaffAuth({ db: ctx.db, clock: ctx.clock, ...staffAuthConfig(ctx.config) }), plans);
    return { name: "admin" };
  },
};
