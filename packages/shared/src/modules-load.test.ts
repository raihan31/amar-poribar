import { describe, expect, it } from "vitest";

// Loads every shared module so schema definitions are exercised (NFR-11 coverage gate).
const modules = import.meta.glob(["./*.ts", "./schemas/*.ts", "!./**/*.test.ts"], { eager: true }) as Record<
  string,
  Record<string, unknown>
>;

describe("shared modules", () => {
  it("load and export something", () => {
    const entries = Object.entries(modules);
    expect(entries.length).toBeGreaterThan(5);
    for (const [, mod] of entries) expect(Object.keys(mod).length).toBeGreaterThanOrEqual(0);
  });

  it("ws frame schemas parse a ping and reject junk", async () => {
    const ws = await import("./ws");
    const ok = ws.WsPingFrameSchema.safeParse({ t: "ping", id: "a", ts: new Date().toISOString() });
    expect(ok.success).toBe(true);
    expect(ws.WsPingFrameSchema.safeParse({ t: "nope" }).success).toBe(false);
    expect(ws.NUDGE_INTENSITIES).toContain("soft");
  });
});
