import { formatHlc, parseHlc, receiveHlc } from "../../../platform/hlc.js";

/** One device with a wrong clock must not overwrite everyone's data (24h limit, SRS §4.3.1). Throws `ClockDriftError`. */
export function checkClockDrift(hlcs: readonly string[], nowMs: number): void {
  let probe = parseHlc(formatHlc({ time: nowMs, counter: 0, node: "server" }));
  for (const h of hlcs) probe = receiveHlc(probe, parseHlc(h), nowMs);
}
