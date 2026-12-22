import { FakeGateway } from "./fake-gateway.js";
import type { GatewayProvider, PaymentGateway } from "./payment-gateway.js";

export type GatewayDriver = "live" | "fake";

/** BILLING_<PROVIDER>_DRIVER=live|fake; defaults to fake outside production, live in production. */
export function gatewayDriver(provider: GatewayProvider, env: Record<string, string | undefined>): GatewayDriver {
  const v = (env[`BILLING_${provider.toUpperCase()}_DRIVER`] ?? env[`${provider.toUpperCase()}_DRIVER`])?.trim();
  if (v === "live" || v === "fake") return v;
  if (v) throw new Error(`BILLING_${provider.toUpperCase()}_DRIVER must be live or fake`);
  return env.NODE_ENV === "production" ? "live" : "fake";
}

export function selectGateway(
  provider: GatewayProvider,
  env: Record<string, string | undefined>,
  live?: Partial<Record<GatewayProvider, () => PaymentGateway>>,
): PaymentGateway {
  if (gatewayDriver(provider, env) === "fake")
    return new FakeGateway({ provider, secret: env.FAKE_GATEWAY_SECRET, baseUrl: env.FAKE_GATEWAY_URL });
  const make = live?.[provider];
  if (!make) throw new Error(`no live ${provider} adapter registered (see T-BILL-04)`);
  return make();
}
