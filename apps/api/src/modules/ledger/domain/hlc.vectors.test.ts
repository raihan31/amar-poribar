import { readFileSync } from "node:fs";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ClockDriftError, formatHlc, parseHlc, receiveHlc, sendHlc, winsOver } from "../../../platform/hlc.js";

// Shared with apps/mobile/test/data/hlc_test.dart (SRS FR-SYNC-02).
const v = JSON.parse(
  readFileSync(new URL("../../../../../../packages/shared/test-vectors/hlc.json", import.meta.url), "utf8"),
);
const ms = (s: string) => Date.parse(s);

describe("hlc vectors", () => {
  it("hlc vectors pass", () => {
    for (const c of v.format) expect(formatHlc(parseHlc(c.text))).toBe(c.text);
    for (const c of v.ordering) expect(c.lower < c.higher).toBe(true);
    for (const c of v.send) expect(formatHlc(sendHlc(parseHlc(c.clock), ms(c.now)))).toBe(c.result);
    for (const c of [...v.receive, ...v.accept_drift]) {
      expect(formatHlc(receiveHlc(parseHlc(c.clock), parseHlc(c.remote), ms(c.now)))).toBe(c.result);
    }
    for (const c of v.reject_drift) {
      expect(() => receiveHlc(parseHlc(c.clock), parseHlc(c.remote), ms(c.now))).toThrow(ClockDriftError);
    }
    expect(v.parse_failures.length).toBeGreaterThan(0);
    for (const c of v.parse_failures) expect(() => parseHlc(c.input), c.input).toThrow(/Not an HLC/);
  });

  it("equal hlc ties break by node id", () => {
    for (const c of v.tie_break) {
      const winner = winsOver(c.a, c.b) ? c.a : c.b;
      expect(winner).toBe(c.winner);
      expect(winsOver(c.winner, c.a === c.winner ? c.b : c.a)).toBe(true);
    }
  });
});

// A change to one record: the model of the server's per-record last-write-wins rule (winsOver).
interface Edit {
  hlc: string;
  amount: number;
}
type State = Map<string, Edit>;

function merge(state: State, id: string, e: Edit): State {
  const next: State = new Map(state);
  const cur = next.get(id);
  if (!cur || winsOver(e.hlc, cur.hlc)) next.set(id, e);
  return next;
}
const apply = (edits: { id: string; e: Edit }[]): State =>
  edits.reduce<State>((s, x) => merge(s, x.id, x.e), new Map<string, Edit>());
const snapshot = (s: State) => JSON.stringify([...s.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));

/** Edit sequences whose HLCs are unique (each device mints a distinct value), as real devices do. */
const editsArb = fc
  .array(
    fc.record({
      id: fc.constantFrom("r1", "r2", "r3"),
      time: fc.integer({ min: 0, max: 5 }),
      counter: fc.integer({ min: 0, max: 3 }),
      node: fc.constantFrom("a", "b", "c"),
      amount: fc.integer({ min: 0, max: 1000 }),
    }),
    { maxLength: 20 },
  )
  .map((xs) => {
    const seen = new Set<string>();
    const out: { id: string; e: Edit }[] = [];
    for (const x of xs) {
      const hlc = formatHlc({ time: Date.UTC(2026, 10, 9, 10, 0, x.time), counter: x.counter, node: x.node });
      if (seen.has(hlc)) continue;
      seen.add(hlc);
      out.push({ id: x.id, e: { hlc, amount: x.amount } });
    }
    return out;
  });

describe("merge properties", () => {
  it("merge is commutative (property)", () => {
    void fc.assert(
      fc.property(editsArb, fc.nat(), (edits, seed) => {
        const shuffled = [...edits];
        let s = seed + 1;
        for (let i = shuffled.length - 1; i > 0; i--) {
          s = (s * 1103515245 + 12345) % 2147483648;
          const j = s % (i + 1);
          [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
        }
        expect(snapshot(apply(shuffled))).toBe(snapshot(apply(edits)));
      }),
      { numRuns: 200 },
    );
  });

  it("merge is idempotent (property)", () => {
    void fc.assert(
      fc.property(editsArb, (edits) => {
        expect(snapshot(apply([...edits, ...edits]))).toBe(snapshot(apply(edits)));
      }),
      { numRuns: 200 },
    );
  });
});
