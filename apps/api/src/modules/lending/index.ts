import type { ModuleDefinition } from "../../platform/module.js";
import { lendingRoutes } from "./http/routes.js";
import { registerProcessing, RETENTION_LIFE_OF_ACCOUNT } from "../../platform/processing-registry.js";
export * from "./events.js";

/** Public surface of the lending module. Other modules may import only this file (SRS R1). */
/** Counts only; never names, amounts or item text (DEC-18). */
export interface LendingCounts {
  loans: number;
  openLoans: number;
}

export interface LendingFacade {
  readonly name: "lending";
  /** Stub until the lending tables land; returns zeros. @staff-safe */
  getLendingCounts(familyId: string): Promise<LendingCounts>;
}

declare module "../../platform/module.js" {
  interface Facades {
    lending: LendingFacade;
  }
}

export const lendingModule: ModuleDefinition<LendingFacade> = {
  name: "lending",
  dependsOn: ["families", "ledger"],
  register(app, ctx) {
    const families = ctx.facades.families;
    if (!families) throw new Error("lending: families must be registered first");
    const ledger = ctx.facades.ledger;
    if (!ledger) throw new Error("lending: ledger must be registered first");
    lendingRoutes(app, { db: ctx.db, families, ledger, clock: ctx.clock });
    return {
      name: "lending",
      getLendingCounts: () => Promise.resolve({ loans: 0, openLoans: 0 }),
    };
  },
};

registerProcessing({
  module: "lending",
  dataTypes: ["loan records", "counterparty names", "repayments"],
  purpose: "Tracking money lent and borrowed",
  legalBasis: "Contract",
  retention: RETENTION_LIFE_OF_ACCOUNT,
  processors: ["hosting"],
  crossBorder: false,
});
