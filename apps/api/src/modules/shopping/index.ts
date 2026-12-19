import type { ModuleDefinition } from "../../platform/module.js";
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
  register() {
    return {
      name: "shopping",
      getShoppingCounts: () => Promise.resolve({ lists: 0, openItems: 0 }),
    };
  },
};
