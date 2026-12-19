import { describe, expect, it } from "vitest";
import { checkPasswordPolicy, hashPassword, verifyPassword } from "./password.js";

describe("password", () => {
  it("hash and verify", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(hash, "correct horse battery")).toBe(true);
    expect(await verifyPassword(hash, "correct horse batterY")).toBe(false);
    expect(await verifyPassword("not-a-hash", "x")).toBe(false);
  });

  it("rejects short and common passwords", () => {
    expect(checkPasswordPolicy("short1!")).toBe("too_short");
    expect(checkPasswordPolicy("elevenchars")).toBe("too_short");
    expect(checkPasswordPolicy("PasswordPassword")).toBe("too_common");
    expect(checkPasswordPolicy("123456789012")).toBe("too_common");
    expect(checkPasswordPolicy("a fine long passphrase")).toBeNull();
  });
});
