import { describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  codeForStep,
  decryptSecret,
  encryptSecret,
  generateSecret,
  stepAt,
  verifyTotp,
} from "./totp.js";

// RFC 6238 appendix B, SHA-1 secret "12345678901234567890", 8 digits.
const RFC_KEY = Buffer.from("12345678901234567890");
const VECTORS: [number, string][] = [
  [59, "94287082"],
  [1111111109, "07081804"],
  [1111111111, "14050471"],
  [1234567890, "89005924"],
  [2000000000, "69279037"],
  [20000000000, "65353130"],
];

describe("totp", () => {
  it("RFC 6238 test vectors", () => {
    for (const [t, code] of VECTORS) expect(codeForStep(RFC_KEY, stepAt(t * 1000), 8)).toBe(code);
  });

  it("base32 round trip", () => {
    const s = generateSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(s))).toBe(s);
    expect(base32Encode(RFC_KEY)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  });

  it("window ±1", () => {
    const secret = base32Encode(RFC_KEY);
    const now = 1_111_111_111_000;
    const step = stepAt(now);
    for (const d of [-1, 0, 1]) {
      expect(verifyTotp(secret, codeForStep(secret, step + d), now, null)).toEqual({ ok: true, step: step + d });
    }
    for (const d of [-2, 2]) {
      expect(verifyTotp(secret, codeForStep(secret, step + d), now, null)).toEqual({ ok: false, reason: "invalid" });
    }
    expect(verifyTotp(secret, "12ab56", now, null).ok).toBe(false);
  });

  it("replay rejected", () => {
    const secret = generateSecret();
    const now = 1_700_000_000_000;
    const step = stepAt(now);
    const code = codeForStep(secret, step);
    expect(verifyTotp(secret, code, now, step)).toEqual({ ok: false, reason: "replayed" });
    expect(verifyTotp(secret, code, now, step - 1)).toEqual({ ok: true, step });
    expect(verifyTotp(secret, codeForStep(secret, step - 1), now, step)).toEqual({ ok: false, reason: "replayed" });
  });

  it("secrets round trip encrypted", () => {
    const key = Buffer.alloc(32, 7);
    const sealed = encryptSecret(key, "JBSWY3DPEHPK3PXP");
    expect(sealed.toString("latin1")).not.toContain("JBSWY3DPEHPK3PXP");
    expect(decryptSecret(key, sealed)).toBe("JBSWY3DPEHPK3PXP");
    expect(() => decryptSecret(Buffer.alloc(32, 8), sealed)).toThrow();
  });
});
