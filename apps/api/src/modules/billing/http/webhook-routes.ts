import type { FastifyInstance } from "fastify";
import { docs } from "../../../platform/http/responses.js";
import type { GatewayProvider } from "../infra/payment-gateway.js";
import type { Webhooks } from "../app/webhooks.js";

const PROVIDERS: readonly GatewayProvider[] = ["bkash", "nagad", "sslcommerz"];

/**
 * Provider callbacks (FR-BILL-03). No auth: the signature is the credential. The body stays a raw Buffer
 * (parser scoped to this plugin only) because signatures cover the exact bytes. 600/min per IP.
 */
export function webhookRoutes(app: FastifyInstance, svc: Webhooks): void {
  void app.register(async (scope) => {
    const raw = (_req: unknown, body: string | Buffer, done: (e: Error | null, b?: Buffer) => void) =>
      done(null, Buffer.isBuffer(body) ? body : Buffer.from(body));
    scope.addContentTypeParser("application/json", { parseAs: "buffer" }, raw);
    scope.addContentTypeParser(/^.*/, { parseAs: "buffer" }, raw);
    for (const provider of PROVIDERS) {
      scope.post(
        `/v1/webhooks/${provider}`,
        {
          config: { rateLimit: { key: (req) => `webhook:ip:${req.ip}`, limit: 600, windowSeconds: 60 } },
          schema: docs.object,
        },
        async (req, reply) => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers[k] = v;
          const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
          const out = await svc.handle(provider, headers, rawBody);
          return reply.code(out.status).send(out.body);
        },
      );
    }
  });
}
