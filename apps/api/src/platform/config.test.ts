import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

const prod = {
  NODE_ENV: "production",
  JWT_SECRET: "a".repeat(40),
  OTP_PEPPER: "b".repeat(40),
  STAFF_JWT_SECRET: "c".repeat(40),
  STAFF_TOTP_ENC_KEY: Buffer.alloc(32, 2).toString("base64"),
  SMS_GATEWAY: "sslwireless",
};

describe("config", () => {
  it("defaults work in development", () => {
    const c = loadConfig({});
    expect(c.port).toBe(4000);
    expect(c.isProd).toBe(false);
    expect(c.jwtSecret).toBe("dev-secret-change-me");
    expect(c.smsGateway).toBe("fake");
    expect(c.storageEndpoint).toBe("http://localhost:9000");
    expect(c.storageBucket).toBe("amar");
    expect(c.turnTtlSeconds).toBe(3600);
    expect(c.role).toBe("all");
    expect(Object.isFrozen(c)).toBe(true);
  });

  it("staff secrets: production requires them, they differ from JWT_SECRET, key is 32 bytes", () => {
    expect(() => loadConfig({ ...prod, STAFF_JWT_SECRET: undefined })).toThrow(/STAFF_JWT_SECRET/);
    expect(() => loadConfig({ ...prod, STAFF_JWT_SECRET: prod.JWT_SECRET })).toThrow(/differ from JWT_SECRET/);
    expect(() => loadConfig({ ...prod, STAFF_TOTP_ENC_KEY: undefined })).toThrow(/STAFF_TOTP_ENC_KEY/);
    expect(() => loadConfig({ ...prod, STAFF_TOTP_ENC_KEY: "c2hvcnQ=" })).toThrow(/32 bytes/);
    expect(loadConfig({}).staffTotpEncKey).toBeTruthy();
  });

  it("production requires OTP_PEPPER of at least 32 characters", () => {
    expect(() => loadConfig({ ...prod, OTP_PEPPER: undefined })).toThrow(/OTP_PEPPER/);
    expect(() => loadConfig({ ...prod, OTP_PEPPER: "x".repeat(31) })).toThrow(/OTP_PEPPER/);
    expect(loadConfig({ ...prod, OTP_PEPPER: "x".repeat(32) }).otpPepper).toBe("x".repeat(32));
  });

  it("production rejects short JWT_SECRET", () => {
    expect(() => loadConfig({ ...prod, JWT_SECRET: "x".repeat(31) })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ ...prod, JWT_SECRET: "change-me" })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ ...prod, JWT_SECRET: "" })).toThrow(/JWT_SECRET/);
    expect(loadConfig(prod).isProd).toBe(true);
  });

  it("production rejects SMS_GATEWAY=fake", () => {
    expect(() => loadConfig({ ...prod, SMS_GATEWAY: "fake" })).toThrow(/SMS_GATEWAY/);
  });

  it("lists every invalid variable in one error", () => {
    let message = "";
    try {
      loadConfig({ NODE_ENV: "production", JWT_SECRET: "short", PORT: "abc", ROLE: "nope" });
    } catch (e) {
      message = (e as Error).message;
    }
    for (const name of ["JWT_SECRET", "SMS_GATEWAY", "PORT", "ROLE"]) expect(message).toContain(name);
  });

  it("payment provider group requires all keys when selected", () => {
    expect(() => loadConfig({ PAYMENT_PROVIDER: "real" })).toThrow(/BKASH_APP_KEY/);
    expect(loadConfig({ PAYMENT_PROVIDER: "fake" }).paymentProvider).toBe("fake");
  });

  it("CORS_ORIGIN parses comma separated list", () => {
    const c = loadConfig({ CORS_ORIGIN: "http://localhost:3000, https://app.example.com," });
    expect(c.corsOrigins).toEqual(["http://localhost:3000", "https://app.example.com"]);
  });

  it("a live billing driver requires its provider variables, naming the missing one", () => {
    expect(() => loadConfig({ ...prod, BKASH_DRIVER: "live" })).toThrow(/BKASH_APP_KEY/);
    expect(() => loadConfig({ ...prod, BILLING_NAGAD_DRIVER: "live" })).toThrow(/NAGAD_MERCHANT_ID/);
    expect(() => loadConfig({ ...prod, SSLCOMMERZ_DRIVER: "live" })).toThrow(/SSLCOMMERZ_STORE_ID/);
    expect(() => loadConfig({ ...prod, BKASH_DRIVER: "bogus" })).toThrow(/BKASH_DRIVER/);
    const ok = loadConfig({
      ...prod,
      BKASH_DRIVER: "live",
      BKASH_BASE_URL: "https://x",
      BKASH_APP_KEY: "k",
      BKASH_APP_SECRET: "s",
      BKASH_USERNAME: "u",
      BKASH_PASSWORD: "p",
      BKASH_WEBHOOK_SECRET: "w",
    });
    expect(ok.isProd).toBe(true);
  });
});
