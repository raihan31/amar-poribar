import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import fx from "./__fixtures__/sslcommerz.json" with { type: "json" };
import { SslcommerzGateway } from "./sslcommerz-gateway.js";
import { fixtureHttp } from "./test-http.js";

const base = { baseUrl: "https://ssl.test", storeId: "store1", storePassword: "pw" };
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

function ipn(fields: Record<string, string>, tamper = false) {
  const keys = Object.keys(fields);
  const str = [...keys]
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .concat(`store_passwd=${md5("pw")}`)
    .join("&");
  const p = new URLSearchParams({ ...fields, verify_key: keys.join(","), verify_sign: md5(str) });
  if (tamper) p.set("amount", "1.00");
  return Buffer.from(p.toString());
}

describe("sslcommerz gateway (fixtures)", () => {
  it("creates checkout", async () => {
    const { http, calls } = fixtureHttp({ "POST /gwprocess/v4/api.php": { body: fx.session } });
    const r = await new SslcommerzGateway({ ...base, http }).createCheckout({
      paymentId: "p1",
      amountPaisa: 19900,
      currency: "BDT",
      description: "Plus",
      returnUrl: "https://app/r",
      cancelUrl: "https://app/c",
    });
    expect(r).toMatchObject({ providerRef: "p1", checkoutUrl: fx.session.GatewayPageURL });
    const form = new URLSearchParams(calls[0]!.body);
    expect(form.get("total_amount")).toBe("199.00");
    expect(form.get("tran_id")).toBe("p1");
  });

  it("rejects a failed session", async () => {
    const { http } = fixtureHttp({ "POST /gwprocess/v4/api.php": { body: fx.sessionFailed } });
    await expect(
      new SslcommerzGateway({ ...base, http }).createCheckout({
        paymentId: "p1",
        amountPaisa: 100,
        currency: "BDT",
        description: "x",
        returnUrl: "a",
        cancelUrl: "b",
      }),
    ).rejects.toThrow(/session failed/);
  });

  it("verifies webhook signature", () => {
    const g = new SslcommerzGateway({ ...base, http: fixtureHttp({}).http });
    const ok = g.verifyWebhook({}, ipn(fx.ipnPaid));
    expect(ok).toMatchObject({
      ok: true,
      event: { eventId: "VAL1", providerRef: "p1", status: "paid", amountPaisa: 19900 },
    });
    expect(g.verifyWebhook({}, ipn(fx.ipnPaid, true))).toEqual({ ok: false, reason: "bad_signature" });
    expect(g.verifyWebhook({}, Buffer.from("tran_id=p1"))).toEqual({ ok: false, reason: "missing_signature" });
  });

  it("query maps statuses", async () => {
    const mk = (body: unknown) =>
      new SslcommerzGateway({
        ...base,
        http: fixtureHttp({ "GET /validator/api/merchantTransIDvalidationAPI.php": { body } }).http,
      });
    expect(await mk(fx.queryValid).queryPayment("p1")).toEqual({ status: "paid", paidAmountPaisa: 19900 });
    expect(await mk(fx.queryPending).queryPayment("p1")).toEqual({ status: "pending" });
    expect(await mk(fx.queryCancelled).queryPayment("p1")).toEqual({ status: "cancelled" });
  });
});
