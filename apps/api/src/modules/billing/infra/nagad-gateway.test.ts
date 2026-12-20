import { constants, createSign, generateKeyPairSync, privateDecrypt, publicEncrypt } from "node:crypto";
import { describe, expect, it } from "vitest";
import fx from "./__fixtures__/nagad.json" with { type: "json" };
import { NAGAD_SIGNATURE_HEADER, NagadGateway } from "./nagad-gateway.js";
import { fixtureHttp } from "./test-http.js";

const gw = generateKeyPairSync("rsa", { modulusLength: 2048 }); // Nagad's key pair
const merchant = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = (k: { export(o: object): string | Buffer }, type: string) => k.export({ type, format: "pem" }) as string;
const opts = {
  baseUrl: "https://ng.test/api/dfs",
  merchantId: "M1",
  publicKey: pem(gw.publicKey, "spki"),
  privateKey: pem(merchant.privateKey, "pkcs8"),
};
const enc = (o: unknown) =>
  publicEncrypt(
    { key: merchant.publicKey, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(JSON.stringify(o)),
  ).toString("base64");

describe("nagad gateway (fixtures)", () => {
  it("creates checkout", async () => {
    const { http, calls } = fixtureHttp({
      "POST /api/dfs/check-out/initialize/M1/": {
        body: { sensitiveData: enc(fx.initializeSensitive), signature: "x" },
      },
      "POST /api/dfs/check-out/complete/NGD-REF-1": { body: fx.complete },
    });
    const r = await new NagadGateway({ ...opts, http }).createCheckout({
      paymentId: "0b1c2d3e-aaaa-bbbb-cccc-111122223333",
      amountPaisa: 19900,
      currency: "BDT",
      description: "Plus",
      returnUrl: "https://app/r",
      cancelUrl: "https://app/c",
    });
    expect(r).toMatchObject({ providerRef: "NGD-REF-1", checkoutUrl: fx.complete.callBackUrl });
    const complete = JSON.parse(calls[1]!.body) as { sensitiveData: string };
    const order = JSON.parse(
      privateDecrypt(
        { key: gw.privateKey, padding: constants.RSA_PKCS1_PADDING },
        Buffer.from(complete.sensitiveData, "base64"),
      ).toString(),
    ) as Record<string, string>;
    expect(order).toMatchObject({ amount: "199.00", challenge: "chal-xyz", merchantId: "M1" });
  });

  it("fails when complete is rejected", async () => {
    const { http } = fixtureHttp({
      "POST /api/dfs/check-out/initialize/": { body: { sensitiveData: enc(fx.initializeSensitive) } },
      "POST /api/dfs/check-out/complete/": { body: fx.completeFailed },
    });
    await expect(
      new NagadGateway({ ...opts, http }).createCheckout({
        paymentId: "p1",
        amountPaisa: 100,
        currency: "BDT",
        description: "x",
        returnUrl: "a",
        cancelUrl: "b",
      }),
    ).rejects.toThrow(/complete failed/);
  });

  it("verifies webhook signature", () => {
    const g = new NagadGateway({ ...opts, http: fixtureHttp({}).http });
    const raw = Buffer.from(JSON.stringify(fx.webhookPaid));
    const sig = createSign("RSA-SHA256").update(raw).sign(gw.privateKey, "base64");
    expect(g.verifyWebhook({ [NAGAD_SIGNATURE_HEADER]: sig }, raw)).toMatchObject({
      ok: true,
      event: { eventId: "ISS-77", providerRef: "NGD-REF-1", status: "paid", amountPaisa: 19900 },
    });
    expect(g.verifyWebhook({ [NAGAD_SIGNATURE_HEADER]: sig }, Buffer.from(raw.toString().replace("199", "2")))).toEqual(
      {
        ok: false,
        reason: "bad_signature",
      },
    );
    expect(g.verifyWebhook({ [NAGAD_SIGNATURE_HEADER]: "!!" }, raw).ok).toBe(false);
  });

  it("query maps statuses", async () => {
    const mk = (body: unknown) =>
      new NagadGateway({ ...opts, http: fixtureHttp({ "GET /api/dfs/verify/payment/": { body } }).http });
    expect(await mk(fx.verifyPaid).queryPayment("NGD-REF-1")).toEqual({ status: "paid", paidAmountPaisa: 19900 });
    expect(await mk(fx.verifyPending).queryPayment("NGD-REF-1")).toEqual({ status: "pending" });
    expect(await mk(fx.verifyAborted).queryPayment("NGD-REF-1")).toEqual({ status: "cancelled" });
  });
});
