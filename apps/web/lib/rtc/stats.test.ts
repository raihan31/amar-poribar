import { describe, expect, it } from "vitest";
import { Adaptation, StatsSampler, qualityOf } from "./stats";

function run(a: Adaptation, loss: number, fromSec: number, toSec: number) {
  let mode = a.mode;
  for (let s = fromSec; s <= toSec; s += 2) mode = a.update(loss, s * 1000);
  return mode;
}

describe("stats adaptation", () => {
  it("loss over 8% scales down to 240p", () => {
    const a = new Adaptation();
    expect(a.update(2, 0)).toBe("normal");
    expect(a.update(9, 2000)).toBe("low");
  });

  it("loss over 15% for 5s switches to audio-only", () => {
    const a = new Adaptation();
    expect(run(a, 20, 0, 4)).toBe("low"); // only 4 s so far
    expect(a.update(20, 6000)).toBe("audio");
  });

  it("a short spike does not switch to audio", () => {
    const a = new Adaptation();
    a.update(20, 0);
    a.update(20, 2000);
    a.update(1, 4000);
    expect(a.update(20, 6000)).toBe("low");
  });

  it("recovers after 10s under 5%", () => {
    const a = new Adaptation();
    run(a, 20, 0, 6);
    expect(a.mode).toBe("audio");
    expect(run(a, 1, 8, 16)).toBe("audio"); // 8 s of good samples
    expect(a.update(1, 18000)).toBe("normal");
  });

  it("samples loss from stats deltas and rates quality", async () => {
    const reports = [
      [
        { type: "inbound-rtp", packetsLost: 0, packetsReceived: 100 },
        { type: "outbound-rtp", bytesSent: 0 },
      ],
      [
        { type: "inbound-rtp", packetsLost: 20, packetsReceived: 180 },
        { type: "outbound-rtp", bytesSent: 50_000 },
        { type: "remote-inbound-rtp", roundTripTime: 0.12 },
      ],
    ];
    let i = 0;
    const pc = { getStats: async () => new Map(reports[i++]!.map((r, n) => [String(n), r])) };
    const s = new StatsSampler();
    expect(await s.sample(pc, 0)).toBeNull();
    const sample = (await s.sample(pc, 2000))!;
    expect(sample.lossPct).toBeCloseTo(20);
    expect(sample.rttMs).toBeCloseTo(120);
    expect(sample.bitrate).toBe(200_000);
    expect(qualityOf(sample, true)).toBe("none");
    expect(qualityOf({ lossPct: 6, rttMs: 50, bitrate: 1 }, true)).toBe("weak");
    expect(qualityOf({ lossPct: 0, rttMs: 50, bitrate: 1 }, true)).toBe("good");
    expect(qualityOf(null, false)).toBe("none");
  });
});
