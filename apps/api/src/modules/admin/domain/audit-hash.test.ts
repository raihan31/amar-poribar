import { describe, expect, it } from "vitest";
import { canonicalJson, computeAuditHash, GENESIS_HASH, type AuditHashInput } from "./audit-hash.js";

const entry = (over: Partial<AuditHashInput> = {}): AuditHashInput => ({
  at: new Date("2026-01-15T06:00:00.000Z"),
  staffId: "s1",
  action: "family.suspend",
  targetType: "family",
  targetId: "f1",
  familyId: "f1",
  reason: "abuse",
  requestId: "r1",
  details: { b: 1, a: { d: [2, 1], c: null } },
  ...over,
});

describe("audit hash", () => {
  it("deterministic canonical json", () => {
    expect(canonicalJson({ b: 1, a: { z: 1, y: [3, { k: 1, j: 2 }] } })).toBe(
      '{"a":{"y":[3,{"j":2,"k":1}],"z":1},"b":1}',
    );
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
    const flipped = entry({ details: { a: { c: null, d: [2, 1] }, b: 1 } });
    expect(computeAuditHash(GENESIS_HASH, entry())).toBe(computeAuditHash(GENESIS_HASH, flipped));
    expect(computeAuditHash(GENESIS_HASH, entry())).toMatch(/^[0-9a-f]{64}$/);
  });

  it("chain links", () => {
    const h1 = computeAuditHash(GENESIS_HASH, entry());
    const h2 = computeAuditHash(h1, entry({ action: "family.unsuspend" }));
    expect(h2).not.toBe(h1);
    expect(computeAuditHash(GENESIS_HASH, entry({ action: "family.unsuspend" }))).not.toBe(h2);
    expect(computeAuditHash(h1, entry({ reason: "other" }))).not.toBe(computeAuditHash(h1, entry()));
  });
});
