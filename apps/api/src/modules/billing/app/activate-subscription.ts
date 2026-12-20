import { activate, addDhakaMonths } from "../domain/subscription-machine.js";

export { addDhakaMonths };

export interface ActivationInput {
  now: Date;
  interval: "month" | "year";
  /** Current period end of an existing live subscription; a renewal extends from the later of now and this. */
  currentPeriodEnd?: Date | null;
}

/** Period for a paid activation or renewal; delegates to the pure state machine (`activate`). */
export function activationPeriod(i: ActivationInput): { start: Date; end: Date } {
  const a = activate(
    i.now,
    "_",
    i.interval,
    i.currentPeriodEnd ? { planId: "_", state: "active", currentPeriodEnd: i.currentPeriodEnd } : null,
  );
  return { start: a.currentPeriodStart, end: a.currentPeriodEnd };
}
