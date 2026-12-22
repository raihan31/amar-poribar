import type { ModuleDefinition } from "../../platform/module.js";
import { registerProcessing, RETENTION_LIFE_OF_ACCOUNT } from "../../platform/processing-registry.js";
import { referenceRoute } from "./http/reference-route.js";
import { syncRoutes } from "./http/sync-route.js";
export * from "./events.js";

/** Public surface of the sync module. Other modules may import only this file (SRS R1). */
export interface SyncFacade {
  readonly name: "sync";
}

declare module "../../platform/module.js" {
  interface Facades {
    sync: SyncFacade;
  }
}

export const syncModule: ModuleDefinition<SyncFacade> = {
  name: "sync",
  dependsOn: ["families", "ledger"],
  register(app, ctx) {
    const { families, ledger } = ctx.facades;
    if (!families || !ledger) throw new Error("sync: families and ledger must be registered first");
    syncRoutes(app, { families, ledger });
    // Decision (T-SYNC-02): SRS §3.3 fixes sync's dependsOn at families + ledger and the SRS wins over the task
    // text. The reference bundle also reads billing, budgeting and identity through their facades; those are
    // typed by local ports (no module imports) and are registered before sync (see registry.ts).
    const { identity, billing, budgeting } = ctx.facades;
    if (!identity || !billing || !budgeting) {
      throw new Error("sync: identity, billing and budgeting must be registered before sync");
    }
    referenceRoute(app, { identity, families, billing, ledger, budgeting, clock: ctx.clock });
    return { name: "sync" };
  },
};

registerProcessing({
  module: "sync",
  dataTypes: ["change log of entries", "device identifiers"],
  purpose: "Offline sync between devices",
  legalBasis: "Contract",
  retention: RETENTION_LIFE_OF_ACCOUNT,
  processors: ["hosting"],
  crossBorder: false,
});
