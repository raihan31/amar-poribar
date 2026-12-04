import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createPrivacyHooks } from "../../../platform/privacy-hooks.js";
import { collectSections, layoutArchive } from "./export-registry.js";

const json = (path: string, body: unknown) => ({
  path,
  contentType: "application/json" as const,
  body: JSON.stringify(body),
});

describe("export registry", () => {
  it("passes the user id, isolates failures and times out slow hooks", async () => {
    const hooks = createPrivacyHooks();
    const seen: string[] = [];
    hooks.registerExportHook("good", async (userId) => {
      seen.push(userId);
      return { name: "good", files: [json("good/data.json", { userId })] };
    });
    hooks.registerExportHook("broken", async () => {
      throw new Error("db down");
    });
    hooks.registerExportHook("slow", () => new Promise(() => {}));
    const results = await collectSections(hooks, "u1", { timeoutMs: 20 });
    expect(seen).toEqual(["u1"]);
    expect(results.map((r) => [r.module, r.status, r.status === "failed" ? r.reason : null])).toEqual([
      ["good", "ok", null],
      ["broken", "failed", "error"],
      ["slow", "failed", "timeout"],
    ]);
  });

  it("rejects escaping, reserved and duplicate paths", async () => {
    const hooks = createPrivacyHooks();
    hooks.registerExportHook("a", async () => ({ name: "a", files: [json("shared/x.json", 1)] }));
    hooks.registerExportHook("b", async () => ({ name: "b", files: [json("shared/x.json", 2)] }));
    hooks.registerExportHook("c", async () => ({ name: "c", files: [json("../etc/passwd", 3)] }));
    hooks.registerExportHook("d", async () => ({ name: "d", files: [json("manifest.json", 4)] }));
    hooks.registerExportHook("e", async () => ({ name: "e", files: [json("/abs.json", 5)] }));
    const results = await collectSections(hooks, "u1");
    expect(results.map((r) => r.status)).toEqual(["ok", "failed", "failed", "failed", "failed"]);
  });

  it("lays out README, the sections and a manifest with sha256 of every file", () => {
    const at = new Date("2026-12-04T10:00:00Z");
    const { entries, manifest, failedModules } = layoutArchive("r1", at, [
      {
        module: "ledger",
        status: "ok",
        section: { name: "ledger", files: [json("ledger/transactions.json", [1, 2])] },
      },
      { module: "comms", status: "failed", reason: "timeout" },
    ]);
    expect(entries.map((e) => e.path)).toEqual(["README.txt", "ledger/transactions.json", "manifest.json"]);
    expect(failedModules).toEqual(["comms"]);
    expect(manifest.generatedAt).toBe(at.toISOString());
    expect(manifest.sections).toEqual([
      { module: "ledger", name: "ledger", status: "ok", fileCount: 1, files: ["ledger/transactions.json"] },
      { module: "comms", name: null, status: "failed", reason: "timeout", fileCount: 0, files: [] },
    ]);
    for (const f of manifest.files) {
      const data = entries.find((e) => e.path === f.path)!.data;
      expect(f.sha256).toBe(createHash("sha256").update(data).digest("hex"));
    }
    const readme = entries[0]!.data.toString("utf8");
    expect(readme).toContain("আমার পরিবার");
    expect(readme).toContain("Amar Poribar");
  });
});
