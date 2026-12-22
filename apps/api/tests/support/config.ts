import { loadConfig, type Config } from "../../src/platform/config.js";

/** A valid, quiet configuration for tests. `over` replaces environment variables, e.g. `{ NODE_ENV: "production" }`. */
export function testConfig(over: Record<string, string | undefined> = {}): Config {
  const production = over.NODE_ENV === "production";
  return loadConfig({
    NODE_ENV: "test",
    JWT_SECRET: production ? "p".repeat(40) : "test-secret",
    ...(production
      ? {
          OTP_PEPPER: "o".repeat(40),
          STAFF_JWT_SECRET: "t".repeat(40),
          STAFF_TOTP_ENC_KEY: Buffer.alloc(32, 1).toString("base64"),
        }
      : {}),
    LOG_LEVEL: "silent",
    SMS_WEBHOOK_SECRET: "test-sms-secret",
    ...(production ? { SMS_GATEWAY: "alphasms", ALPHA_SMS_API_KEY: "test-alpha-key" } : {}),
    ...over,
  });
}
