import type { ModuleDefinition } from "../../platform/module.js";
import { registerShoppingPrivacyHooks } from "./app/privacy-hooks.js";
<<<<<<< ours
import { createItemPublisher } from "./app/realtime.js";
||||||| base
=======
import { pruneArchivesJob } from "./jobs.js";
>>>>>>> theirs
import { shoppingRoutes } from "./http/routes.js";
import { registerProcessing, RETENTION_LIFE_OF_ACCOUNT } from "../../platform/processing-registry.js";
export * from "./events.js";

/** Public surface of the shopping module. Other modules may import only this file (SRS R1). */
/** Counts only; never names, amounts or item text (DEC-18). */
export interface ShoppingCounts {
  lists: number;
  openItems: number;
}

export interface ShoppingFacade {
  readonly name: "shopping";
  /** Stub until the shopping tables land; returns zeros. @staff-safe */
  getShoppingCounts(familyId: string): Promise<ShoppingCounts>;
}

declare module "../../platform/module.js" {
  interface Facades {
    shopping: ShoppingFacade;
  }
}

export const shoppingModule: ModuleDefinition<ShoppingFacade> = {
  name: "shopping",
  dependsOn: ["families", "ledger"],
  register(app, ctx) {
    const families = ctx.facades.families;
    if (!families) throw new Error("shopping: families must be registered first");
    registerShoppingPrivacyHooks({ db: ctx.db }, ctx.privacyHooks);
<<<<<<< ours
    shoppingRoutes(app, {
      db: ctx.db,
      families,
      clock: ctx.clock,
      ...(ctx.realtime
        ? { publish: createItemPublisher(ctx.realtime, (e) => app.log.error({ err: String(e) }, "shopping realtime")) }
        : {}),
    });
||||||| base
    shoppingRoutes(app, { db: ctx.db, families, clock: ctx.clock });
=======
    const ledger = ctx.facades.ledger;
    if (!ledger) throw new Error("shopping: ledger must be registered first");
    shoppingRoutes(app, { db: ctx.db, families, ledger, clock: ctx.clock });
    ctx.jobs.register(pruneArchivesJob({ db: ctx.db, logger: ctx.logger }));
>>>>>>> theirs
    return {
      name: "shopping",
      getShoppingCounts: () => Promise.resolve({ lists: 0, openItems: 0 }),
    };
  },
};

registerProcessing({
  module: "shopping",
  dataTypes: ["shopping lists and items"],
  purpose: "Shared shopping lists",
  legalBasis: "Contract",
  retention: RETENTION_LIFE_OF_ACCOUNT,
  processors: ["hosting"],
  crossBorder: false,
});
