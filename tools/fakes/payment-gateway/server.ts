import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { fileURLToPath } from "node:url";

export const SIGNATURE_HEADER = "x-fake-signature";

export interface FakeGatewayServerOptions {
  /** Defaults to env FAKE_GATEWAY_SECRET. */
  secret?: string;
  /** API webhook endpoint. Defaults to env FAKE_GATEWAY_WEBHOOK_URL. */
  webhookUrl?: string;
  /** Public base URL for checkout pages. Defaults to env FAKE_GATEWAY_URL. */
  baseUrl?: string;
}

interface Payment {
  providerRef: string;
  amountPaisa: number;
  status: "pending" | "paid" | "failed" | "cancelled";
  lastBody?: string;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Standalone fake wallet: hosted checkout page, POST /__pay/:providerRef {status, replay?} to simulate the outcome.
 * Signs the webhook with HMAC-SHA256 (x-fake-signature) and POSTs it to the API; `replay: true` sends it twice.
 */
export function createFakeGatewayServer(opts: FakeGatewayServerOptions = {}): Server {
  const payments = new Map<string, Payment>();
  let seq = 0;
  const secret = () => opts.secret ?? process.env.FAKE_GATEWAY_SECRET ?? "fake-gateway-secret";
  const base = () => opts.baseUrl ?? process.env.FAKE_GATEWAY_URL ?? "http://localhost:4200";

  async function deliver(body: string): Promise<number> {
    const url = opts.webhookUrl ?? process.env.FAKE_GATEWAY_WEBHOOK_URL;
    if (!url) throw new Error("FAKE_GATEWAY_WEBHOOK_URL is not set");
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [SIGNATURE_HEADER]: createHmac("sha256", secret()).update(body).digest("hex"),
      },
      body,
    });
    return res.status;
  }

  return createServer(async (req, res) => {
    const send = (code: number, data: unknown, type = "application/json") => {
      res.writeHead(code, { "content-type": type });
      res.end(type === "application/json" ? JSON.stringify(data) : String(data));
    };
    try {
      const url = new URL(req.url ?? "/", "http://x");
      const parts = url.pathname.split("/").filter(Boolean);
      if (req.method === "GET" && url.pathname === "/health") return send(200, { ok: true });
      if (req.method === "POST" && url.pathname === "/checkout") {
        const b = JSON.parse((await readBody(req)) || "{}") as { amountPaisa?: unknown };
        if (!Number.isInteger(b.amountPaisa) || (b.amountPaisa as number) <= 0)
          return send(400, { error: "invalid_request" });
        const providerRef = `fake-${++seq}`;
        payments.set(providerRef, { providerRef, amountPaisa: b.amountPaisa as number, status: "pending" });
        return send(200, { providerRef, checkoutUrl: `${base()}/checkout/${providerRef}` });
      }
      if (req.method === "GET" && parts[0] === "checkout" && parts[1]) {
        const p = payments.get(parts[1]);
        if (!p) return send(404, { error: "not_found" });
        return send(
          200,
          `<h1>Fake checkout</h1><p>${p.providerRef}: ${p.amountPaisa} paisa (${p.status})</p>`,
          "text/html",
        );
      }
      if (req.method === "GET" && parts[0] === "payment" && parts[1]) {
        const p = payments.get(parts[1]);
        return p ? send(200, { status: p.status, amountPaisa: p.amountPaisa }) : send(404, { error: "not_found" });
      }
      if (req.method === "POST" && parts[0] === "__pay" && parts[1]) {
        const p = payments.get(parts[1]);
        if (!p) return send(404, { error: "not_found" });
        const b = JSON.parse((await readBody(req)) || "{}") as { status?: unknown; replay?: unknown };
        if (b.status !== "paid" && b.status !== "failed" && b.status !== "cancelled")
          return send(400, { error: "invalid_request" });
        p.status = b.status;
        p.lastBody = JSON.stringify({
          eventId: `evt_${p.providerRef}_${p.status}`,
          providerRef: p.providerRef,
          status: p.status,
          amountPaisa: p.amountPaisa,
          occurredAt: new Date().toISOString(),
        });
        const statuses = [await deliver(p.lastBody)];
        if (b.replay === true) statuses.push(await deliver(p.lastBody));
        return send(200, { eventId: JSON.parse(p.lastBody).eventId, webhookStatuses: statuses });
      }
      return send(404, { error: "not_found" });
    } catch (e) {
      return send(500, { error: String((e as Error).message) });
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.FAKE_GATEWAY_PORT ?? 4200);
  createFakeGatewayServer().listen(port, () => console.log(`fake payment gateway listening on ${port}`));
}
