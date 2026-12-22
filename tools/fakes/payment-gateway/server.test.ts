import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeGatewayServer } from "./server.js";

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});
const listen = (s: Server) =>
  new Promise<string>((r) => {
    servers.push(s);
    s.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`));
  });

describe("fake payment gateway server", () => {
  it("creates a checkout and sends signed paid webhook, replayable", async () => {
    const received: { sig: string; body: string }[] = [];
    const api = await listen(
      createServer((req, res) => {
        const c: Buffer[] = [];
        req.on("data", (d: Buffer) => c.push(d));
        req.on("end", () => {
          received.push({ sig: String(req.headers["x-fake-signature"]), body: Buffer.concat(c).toString() });
          res.end("ok");
        });
      }),
    );
    const fake = await listen(
      createFakeGatewayServer({ secret: "k", webhookUrl: `${api}/hook`, baseUrl: "http://fake" }),
    );
    const co = (await (
      await fetch(`${fake}/checkout`, { method: "POST", body: JSON.stringify({ amountPaisa: 100 }) })
    ).json()) as {
      providerRef: string;
      checkoutUrl: string;
    };
    expect(co.checkoutUrl).toBe(`http://fake/checkout/${co.providerRef}`);
    expect((await fetch(`${fake}/checkout/${co.providerRef}`)).status).toBe(200);
    const r = await fetch(`${fake}/__pay/${co.providerRef}`, {
      method: "POST",
      body: JSON.stringify({ status: "paid", replay: true }),
    });
    expect(((await r.json()) as { webhookStatuses: number[] }).webhookStatuses).toEqual([200, 200]);
    expect(received).toHaveLength(2);
    expect(received[0]).toEqual(received[1]);
    expect(received[0]!.sig).toBe(createHmac("sha256", "k").update(received[0]!.body).digest("hex"));
    expect(JSON.parse(received[0]!.body)).toMatchObject({
      providerRef: co.providerRef,
      status: "paid",
      amountPaisa: 100,
    });
    expect(await (await fetch(`${fake}/payment/${co.providerRef}`)).json()).toMatchObject({ status: "paid" });
  });
});
