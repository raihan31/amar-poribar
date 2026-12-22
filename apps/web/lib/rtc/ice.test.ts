import { describe, expect, it, vi } from "vitest";
import { createIceProvider } from "./ice";

describe("ice", () => {
  it("refetches before expiry", async () => {
    let now = Date.parse("2026-12-05T10:00:00Z");
    const fetcher = vi.fn(async () => ({
      iceServers: [{ urls: "stun:s" }],
      expiresAt: new Date(now + 3_600_000).toISOString(),
    }));
    const ice = createIceProvider({ fetcher, now: () => now });
    expect(await ice.configuration()).toEqual({ iceServers: [{ urls: "stun:s" }] });
    await ice.configuration();
    expect(fetcher).toHaveBeenCalledTimes(1);
    now += 54 * 60_000; // 6 minutes left: still fresh
    await ice.configuration();
    expect(fetcher).toHaveBeenCalledTimes(1);
    now += 2 * 60_000; // 4 minutes left: refetch
    await ice.configuration();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
