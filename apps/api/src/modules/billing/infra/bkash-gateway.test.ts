import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import fx from "./__fixtures__/bkash.json" with { type: "json" };
import { BKASH_SIGNATURE_HEADER, BkashGateway } from "./bkash-gateway.js";
import { fixtureHttp } from "./test-http.js";

const base = {
  baseUrl: "https://bk.test",
  appKey: "k",
  appSecret: "s",
  username: "u",
  password: "p",
  webhookSecret: "whsec",
};
const input = {
  paymentId: "p1",
  amountPaisa: 19900,
  currency: "BDT" as const,
  description: "Plus",
  returnUrl: "https://app/return",
  cancelUrl: "https://app/cancel",
  customerPhone: "01712345678",
};

describe("bkash gateway (fixtures)", () => {
  it("creates checkout", async () => {
    const { http, calls } = fixtureHttp({
      "POST /tokenized/checkout/token/grant": { body: fx.grant },
      "POST /tokenized/checkout/create": { body: fx.create },
    });
    const g = new BkashGateway({ ...base, http });
    const r = await g.createCheckout(input);
    expect(r.providerRef).toBe("TR0011AAA");
    expect(r.checkoutUrl).toContain("bka.sh");
    const create = calls.find((c) => c.url.endsWith("/create"))!;
    expect(create.headers.authorization).toBe("tok-123");
    expect(JSON.parse(create.body)).toMatchObject({ amount: "199.00", currency: "BDT", callbackURL: input.returnUrl });
    expect(calls.map((c) => c.body).join("")).not.toMatch(/pin|otp/i);
  });

  it("surfaces a failed create", async () => {
    const { http } = fixtureHttp({
      "POST /tokenized/checkout/token/grant": { body: fx.grant },
      "POST /tokenized/checkout/create": { body: { statusCode: "2001", statusMessage: "bad" } },
    });
    await expect(new BkashGateway({ ...base, http }).createCheckout(input)).rejects.toThrow(/2001/);
  });

  it("retries once on 5xx", async () => {
    let n = 0;
    const { http, calls } = fixtureHttp({
      "POST /tokenized/checkout/token/grant": () => (++n === 1 ? { status: 503, body: "x" } : { body: fx.grant }),
      "POST /tokenized/checkout/create": { body: fx.create },
    });
    await new BkashGateway({ ...base, http }).createCheckout(input);
    expect(calls.filter((c) => c.url.endsWith("/grant"))).toHaveLength(2);
  });

  it("verifies webhook signature", () => {
    const g = new BkashGateway({ ...base, http: fixtureHttp({}).http });
    const raw = Buffer.from(JSON.stringify(fx.webhookPaid));
    const sig = createHmac("sha256", "whsec").update(raw).digest("hex");
    const ok = g.verifyWebhook({ [BKASH_SIGNATURE_HEADER]: sig }, raw);
    expect(ok).toMatchObject({
      ok: true,
      event: { eventId: "BK1234", providerRef: "TR0011AAA", status: "paid", amountPaisa: 19900 },
    });
    expect(g.verifyWebhook({ [BKASH_SIGNATURE_HEADER]: sig }, Buffer.from(raw.toString().replace("199", "1"))).ok).toBe(
      false,
    );
    expect(g.verifyWebhook({}, raw)).toEqual({ ok: false, reason: "missing_signature" });
  });

  it("query maps statuses", async () => {
    const mk = (body: unknown) =>
      new BkashGateway({
        ...base,
        http: fixtureHttp({
          "POST /tokenized/checkout/token/grant": { body: fx.grant },
          "POST /tokenized/checkout/payment/status": { body },
        }).http,
      });
    expect(await mk(fx.statusCompleted).queryPayment("x")).toEqual({ status: "paid", paidAmountPaisa: 19900 });
    expect(await mk(fx.statusInitiated).queryPayment("x")).toEqual({ status: "pending" });
    expect(await mk(fx.statusFailed).queryPayment("x")).toEqual({ status: "failed" });
  });
});
