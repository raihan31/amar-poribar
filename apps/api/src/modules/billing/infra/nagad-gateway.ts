import {
  constants,
  createPrivateKey,
  createPublicKey,
  createSign,
  createVerify,
  privateDecrypt,
  publicEncrypt,
  type KeyObject,
} from "node:crypto";
import { type HttpClient, paisaToTaka, takaToPaisa } from "./http-client.js";
import type { CreateCheckoutInput, GatewayEvent, PaymentGateway } from "./payment-gateway.js";

export const NAGAD_SIGNATURE_HEADER = "x-nagad-signature";

export interface NagadOptions {
  baseUrl: string;
  merchantId: string;
  /** Nagad public key and merchant private key: PEM, or base64 DER (SPKI / PKCS8). */
  publicKey: string;
  privateKey: string;
  http: HttpClient;
  now?: () => Date;
}

function pemOrDer(v: string, kind: "public" | "private"): KeyObject {
  const s = v.includes("BEGIN") ? v : undefined;
  if (s) return kind === "public" ? createPublicKey(s) : createPrivateKey(s);
  const der = Buffer.from(v, "base64");
  return kind === "public"
    ? createPublicKey({ key: der, format: "der", type: "spki" })
    : createPrivateKey({ key: der, format: "der", type: "pkcs8" });
}

function mapStatus(s: unknown): "pending" | "paid" | "failed" | "cancelled" | undefined {
  switch (s) {
    case "Success":
      return "paid";
    case "Pending":
    case "Ready":
    case "InProgress":
      return "pending";
    case "Aborted":
    case "Cancelled":
      return "cancelled";
    case "Failed":
    case "Fraud":
    case "Expired":
    case "InvalidRequest":
    case "UnKnownFailed":
      return "failed";
    default:
      return undefined;
  }
}

/** Nagad online payment: initialize -> complete returns the hosted URL. Payloads are RSA encrypted and signed. */
export class NagadGateway implements PaymentGateway {
  readonly provider = "nagad" as const;
  private readonly base: string;
  private readonly pub: KeyObject;
  private readonly priv: KeyObject;
  private readonly now: () => Date;

  constructor(private readonly o: NagadOptions) {
    this.base = o.baseUrl.replace(/\/+$/, "");
    this.pub = pemOrDer(o.publicKey, "public");
    this.priv = pemOrDer(o.privateKey, "private");
    this.now = o.now ?? (() => new Date());
  }

  private encrypt(obj: unknown) {
    return publicEncrypt(
      { key: this.pub, padding: constants.RSA_PKCS1_PADDING },
      Buffer.from(JSON.stringify(obj)),
    ).toString("base64");
  }
  private decrypt(b64: string): Record<string, unknown> {
    const raw = privateDecrypt({ key: this.priv, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(b64, "base64"));
    return JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
  }
  private sign(obj: unknown) {
    return createSign("RSA-SHA256").update(JSON.stringify(obj)).sign(this.priv, "base64");
  }
  private stamp() {
    const d = new Date(this.now().getTime() + 6 * 3600_000).toISOString();
    return d.slice(0, 19).replace(/[-T:]/g, "");
  }

  async createCheckout(i: CreateCheckoutInput) {
    const orderId = i.paymentId.replace(/-/g, "").slice(0, 20);
    const sensitive = { merchantId: this.o.merchantId, datetime: this.stamp(), orderId, challenge: orderId };
    const init = await this.o.http({
      method: "POST",
      url: `${this.base}/check-out/initialize/${this.o.merchantId}/${orderId}`,
      headers: { "x-km-api-version": "v-0.2.0", "x-km-ip-v4": "127.0.0.1", "x-km-client-type": "PC_WEB" },
      body: { datetime: sensitive.datetime, sensitiveData: this.encrypt(sensitive), signature: this.sign(sensitive) },
    });
    const ij = (init.json ?? {}) as Record<string, unknown>;
    if (init.status !== 200 || typeof ij.sensitiveData !== "string")
      throw new Error(`nagad initialize failed (${init.status})`);
    const initData = this.decrypt(ij.sensitiveData);
    const ref = initData.paymentReferenceId;
    const challenge = initData.challenge;
    if (typeof ref !== "string" || typeof challenge !== "string") throw new Error("nagad initialize: bad response");
    const order = {
      merchantId: this.o.merchantId,
      orderId,
      currencyCode: "050",
      amount: paisaToTaka(i.amountPaisa),
      challenge,
    };
    const done = await this.o.http({
      method: "POST",
      url: `${this.base}/check-out/complete/${ref}`,
      headers: { "x-km-api-version": "v-0.2.0", "x-km-ip-v4": "127.0.0.1", "x-km-client-type": "PC_WEB" },
      body: {
        sensitiveData: this.encrypt(order),
        signature: this.sign(order),
        merchantCallbackURL: i.returnUrl,
        additionalMerchantInfo: { paymentId: i.paymentId },
      },
    });
    const dj = (done.json ?? {}) as Record<string, unknown>;
    if (done.status !== 200 || dj.status !== "Success" || typeof dj.callBackUrl !== "string")
      throw new Error(`nagad complete failed (${done.status})`);
    return {
      providerRef: ref,
      checkoutUrl: dj.callBackUrl,
      expiresAt: new Date(this.now().getTime() + 30 * 60_000),
    };
  }

  verifyWebhook(headers: Record<string, string>, rawBody: Buffer) {
    const key = Object.keys(headers).find((k) => k.toLowerCase() === NAGAD_SIGNATURE_HEADER);
    const sig = key ? headers[key] : undefined;
    if (!sig) return { ok: false as const, reason: "missing_signature" };
    let valid = false;
    try {
      valid = createVerify("RSA-SHA256").update(rawBody).verify(this.pub, Buffer.from(sig, "base64"));
    } catch {
      valid = false;
    }
    if (!valid) return { ok: false as const, reason: "bad_signature" };
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
    } catch {
      return { ok: false as const, reason: "bad_body" };
    }
    const status = mapStatus(j.status);
    const amount = takaToPaisa(j.amount);
    const ref = j.paymentRefId;
    if (typeof ref !== "string" || !status || status === "pending" || amount === undefined)
      return { ok: false as const, reason: "bad_body" };
    const at = typeof j.serverTime === "string" ? new Date(j.serverTime) : this.now();
    const event: GatewayEvent = {
      eventId:
        typeof j.issuerPaymentRefNo === "string" && j.issuerPaymentRefNo ? j.issuerPaymentRefNo : `${ref}:${status}`,
      providerRef: ref,
      status,
      amountPaisa: amount,
      occurredAt: Number.isNaN(at.getTime()) ? this.now() : at,
    };
    return { ok: true as const, event };
  }

  async queryPayment(providerRef: string) {
    const r = await this.o.http({ method: "GET", url: `${this.base}/verify/payment/${providerRef}` });
    const j = (r.json ?? {}) as Record<string, unknown>;
    if (r.status !== 200) throw new Error(`nagad query failed (${r.status})`);
    const status = mapStatus(j.status) ?? "pending";
    const amount = takaToPaisa(j.amount);
    return status === "paid" && amount !== undefined ? { status, paidAmountPaisa: amount } : { status };
  }
}
