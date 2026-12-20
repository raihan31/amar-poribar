import { BkashGateway } from "./bkash-gateway.js";
import { createHttpClient, type HttpClient, type HttpLogger } from "./http-client.js";
import { NagadGateway } from "./nagad-gateway.js";
import type { GatewayProvider, PaymentGateway } from "./payment-gateway.js";
import { SslcommerzGateway } from "./sslcommerz-gateway.js";

/** Required env per live provider; the config validator uses the same list. */
export const LIVE_ENV: Record<GatewayProvider, readonly string[]> = {
  bkash: [
    "BKASH_BASE_URL",
    "BKASH_APP_KEY",
    "BKASH_APP_SECRET",
    "BKASH_USERNAME",
    "BKASH_PASSWORD",
    "BKASH_WEBHOOK_SECRET",
  ],
  nagad: ["NAGAD_BASE_URL", "NAGAD_MERCHANT_ID", "NAGAD_PUBLIC_KEY", "NAGAD_PRIVATE_KEY"],
  sslcommerz: ["SSLCOMMERZ_STORE_ID", "SSLCOMMERZ_STORE_PASSWORD", "SSLCOMMERZ_BASE_URL"],
};

/** Factories for selectGateway(..., live). Env is read lazily, only for the provider that is actually live. */
export function liveGateways(
  env: Record<string, string | undefined>,
  opts: { http?: HttpClient; logger?: HttpLogger } = {},
): Record<GatewayProvider, () => PaymentGateway> {
  const http = opts.http ?? createHttpClient({ logger: opts.logger });
  const need = (k: string) => {
    const v = env[k]?.trim();
    if (!v) throw new Error(`${k} is required for the live gateway`);
    return v;
  };
  return {
    bkash: () =>
      new BkashGateway({
        baseUrl: need("BKASH_BASE_URL"),
        appKey: need("BKASH_APP_KEY"),
        appSecret: need("BKASH_APP_SECRET"),
        username: need("BKASH_USERNAME"),
        password: need("BKASH_PASSWORD"),
        webhookSecret: need("BKASH_WEBHOOK_SECRET"),
        http,
      }),
    nagad: () =>
      new NagadGateway({
        baseUrl: need("NAGAD_BASE_URL"),
        merchantId: need("NAGAD_MERCHANT_ID"),
        publicKey: need("NAGAD_PUBLIC_KEY"),
        privateKey: need("NAGAD_PRIVATE_KEY"),
        http,
      }),
    sslcommerz: () =>
      new SslcommerzGateway({
        baseUrl: need("SSLCOMMERZ_BASE_URL"),
        storeId: need("SSLCOMMERZ_STORE_ID"),
        storePassword: need("SSLCOMMERZ_STORE_PASSWORD"),
        http,
      }),
  };
}
