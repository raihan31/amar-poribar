import { describe, expect, it, vi } from "vitest";
import { runAdminCli, type AdminCliDeps } from "./cli.js";

function setup(over: Partial<AdminCliDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const auth = {
    createInvite: vi.fn(async () => ({ token: "tok123", expiresAt: new Date("2026-01-01T00:00:00Z") })),
    unlock: vi.fn(async (email: string) => email === "a@example.test"),
    revokeAllStaffSessions: vi.fn(async () => 2),
  };
  const deps = {
    auth,
    adminUrl: "https://admin.example.test",
    revokeFamilySessions: vi.fn(async () => 7),
    ...over,
  } as unknown as AdminCliDeps;
  const run = (...argv: string[]) => runAdminCli(argv, deps, { out: (l) => out.push(l), err: (l) => err.push(l) });
  return { run, out, err, auth, deps };
}

describe("admin cli", () => {
  it("create-owner prints the link only with --print-link", async () => {
    const t = setup();
    expect(await t.run("create-owner", "--email", "A@Example.test", "--name", "Test", "--print-link")).toBe(0);
    expect(t.auth.createInvite).toHaveBeenCalledWith({ email: "a@example.test", name: "Test", role: "staff_owner" });
    expect(t.out.join("\n")).toContain("https://admin.example.test/accept-invite?token=tok123");
    const u = setup();
    expect(await u.run("create-owner", "--email", "a@example.test", "--name", "T")).toBe(0);
    expect(u.out.join("\n")).not.toContain("tok123");
  });

  it("validates arguments", async () => {
    const t = setup();
    expect(await t.run("create-owner", "--email", "nope")).toBe(2);
    expect(await t.run("bogus")).toBe(2);
    expect(await t.run("unlock", "--wat")).toBe(2);
  });

  it("unlock, revoke-all-sessions and verify-audit", async () => {
    const t = setup();
    expect(await t.run("unlock", "--email", "a@example.test")).toBe(0);
    expect(await t.run("unlock", "--email", "z@example.test")).toBe(1);
    expect(await t.run("revoke-all-sessions")).toBe(0);
    expect(t.out.join("\n")).toContain("2 staff sessions and 7 family sessions");
    expect(await t.run("verify-audit")).toBe(2);
    const bad = setup({ verifyAudit: async () => ({ ok: false, checked: 3, firstBadId: 2 }) });
    expect(await bad.run("verify-audit")).toBe(1);
  });
});
