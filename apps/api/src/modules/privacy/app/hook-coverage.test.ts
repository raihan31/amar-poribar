import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createPrivacyHooks } from "../../../platform/privacy-hooks.js";
import allow from "./hook-coverage.allow.json" with { type: "json" };

/**
 * FR-PRIV-03/04: every module that owns tables with a `user_id`, `created_by`, `sender_id` or `owner_id` column
 * registers both an export hook and an erase hook (`ctx.privacyHooks.registerExportHook("<module>", …)` and
 * `registerEraseHook`). Exceptions live in `hook-coverage.allow.json`.
 */
const modulesDir = join(import.meta.dirname, "..", "..");
const platformDir = join(modulesDir, "..", "platform");
const PERSONAL_COLUMN = /\(\s*"(user_id|created_by|sender_id|owner_id)"/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const sources = (dir: string) => walk(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
const moduleNames = readdirSync(modulesDir).filter((n) => statSync(join(modulesDir, n)).isDirectory());

function ownsPersonalData(module: string): boolean {
  return PERSONAL_COLUMN.test(readFileSync(join(modulesDir, module, "schema.ts"), "utf8"));
}

function registers(module: string, fn: "registerExportHook" | "registerEraseHook"): boolean {
  const call = new RegExp(`${fn}\\(\\s*"${module}"`);
  return sources(join(modulesDir, module)).some((f) => call.test(readFileSync(f, "utf8")));
}

const pending = allow.pendingHooks as Record<string, string>;
const noPersonal = allow.noPersonalData as Record<string, string>;

describe("privacy hook coverage", () => {
  it("every module owning personal columns registers export and erase hooks", () => {
    const missing = moduleNames
      .filter((m) => ownsPersonalData(m) && !(m in pending))
      .flatMap((m) => [
        ...(registers(m, "registerExportHook") ? [] : [`${m}: export hook`]),
        ...(registers(m, "registerEraseHook") ? [] : [`${m}: erase hook`]),
      ]);
    expect(missing).toEqual([]);
  });

  it("the privacy module registers its own hooks", () => {
    expect(registers("privacy", "registerExportHook")).toBe(true);
    expect(registers("privacy", "registerEraseHook")).toBe(true);
  });

  it("pending entries are real modules that do not have both hooks yet (remove stale entries)", () => {
    for (const m of Object.keys(pending)) {
      expect(moduleNames, m).toContain(m);
      expect(registers(m, "registerExportHook") && registers(m, "registerEraseHook"), m).toBe(false);
    }
  });

  it("allow-listed owners really hold no personal columns", () => {
    for (const name of Object.keys(noPersonal)) {
      const files = name === "platform" ? sources(platformDir) : sources(join(modulesDir, name));
      const offenders = files.filter((f) => PERSONAL_COLUMN.test(readFileSync(f, "utf8")));
      expect(offenders, name).toEqual([]);
    }
  });

  it("the registry rejects duplicate and malformed module names and keeps order", async () => {
    const hooks = createPrivacyHooks();
    const section = async () => ({ name: "x", files: [] });
    hooks.registerExportHook("ledger", section);
    hooks.registerExportHook("comms", section);
    expect(() => hooks.registerExportHook("ledger", section)).toThrow(/duplicate/);
    expect(() => hooks.registerEraseHook("Bad Name", async () => ({}))).toThrow(/invalid/);
    expect(hooks.exportHooks().map((h) => h.module)).toEqual(["ledger", "comms"]);
    expect(hooks.eraseHooks()).toEqual([]);
  });
});
