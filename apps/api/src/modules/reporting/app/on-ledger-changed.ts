import type { EventBus } from "../../../platform/events/bus.js";
import type { SummaryCache } from "./summary-cache.js";

/** Ledger changes and member removal bust the family's cached summaries (SRS §3.5; T-REP-05). */
export function registerSummaryBusting(bus: Pick<EventBus, "on">, cache: SummaryCache): void {
  const bust = (e: { payload: { familyId: string } }) => cache.invalidateFamily(e.payload.familyId);
  bus.on("ledger.TransactionCreated.v1", "reporting.bust-summary", bust);
  bus.on("ledger.TransactionUpdated.v1", "reporting.bust-summary", bust);
  bus.on("ledger.TransactionDeleted.v1", "reporting.bust-summary", bust);
  bus.on("families.MemberRemoved.v1", "reporting.bust-summary", bust);
}
