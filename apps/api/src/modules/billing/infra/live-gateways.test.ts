import { describe, expect, it } from "vitest";
import { selectGateway } from "./gateway-factory.js";
import { liveGateways } from "./live-gateways.js";

describe("live gateway selection", () => {
  it("selects live adapters and names a missing variable", () => {
    const env = {
      BKASH_DRIVER: "live",
      BKASH_BASE_URL: "https://x",
      BKASH_APP_KEY: "k",
      BKASH_APP_SECRET: "s",
      BKASH_USERNAME: "u",
      BKASH_PASSWORD: "p",
    };
    expect(() => selectGateway("bkash", env, liveGateways(env))).toThrow(/BKASH_WEBHOOK_SECRET/);
    const g = selectGateway(
      "bkash",
      { ...env, BKASH_WEBHOOK_SECRET: "w" },
      liveGateways({ ...env, BKASH_WEBHOOK_SECRET: "w" }),
    );
    expect(g.provider).toBe("bkash");
    expect(selectGateway("nagad", {}, liveGateways({})).provider).toBe("nagad");
  });
});
