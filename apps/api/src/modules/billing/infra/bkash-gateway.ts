import { createHmac, timingSafeEqual } from "node:crypto";
import { type HttpClient, paisaToTaka, takaToPaisa } from "./http-client.js";
import type { CreateCheckoutInput, GatewayEvent, PaymentGateway } from "./payment-gateway.js";

export const BKASH_SIGNATURE_HEADER = "x-bkash-signature";

export interface BkashOptions {
  baseUrl: string;
  appKey: string;
  appSecret: string;
  username: string;
  password: string;
  webhookSecret: string;
  http: HttpClient;
  now?: () => Date;
}

const STATUS: Record<string, "pending" | "paid" | "failed" | "cancelled"> = {
  Initiated: "pending",
  Pending: "pending",
  Completed: "paid",
  Failed: "failed",
  Cancelled: "cancelled",
  Expired: "failed",
};

/** bKash tokenised checkout: we only create the hosted payment and read results; no PIN/OTP touches us. */
export class BkashGateway implements PaymentGateway {
  readonly provider = "bkash" as const;
  private readonly base: string;
  private readonly now: () => Date;
  private token?: { value: string; until: number };

  constructor(private readonly o: BkashOptions) {
    this.base = o.baseUrl.replace(/\/+$/, "");
    this.now = o.now ?? (() => new Date());
  }

  private async idToken(): Promise<string> {
    const t = this.now().getTime();
    if (this.token && this.token.until > t) return this.token.value;
    const r = await this.o.http({
      method: "POST",
      url: `${this.base}/tokenized/checkout/token/grant`,
      headers: { username: this.o.username, password: this.o.password },
      body: { app_key: this.o.appKey, app_secret: this.o.appSecret },
    });
    const j = (r.json ?? {}) as Record<string, unknown>;
    if (r.status !== 200 || typeof j.id_token !== "string") throw new Error(`bkash token grant failed (${r.status})`);
    const ttl = typeof j.expires_in === "number" ? j.expires_in : 3600;
    this.token = { value: j.id_token, until: t + Math.max(0, ttl - 60) * 1000 };
    return j.id_token;
  }

  private async authHeaders() {
    return { authorization: await this.idToken(), "x-app-key": this.o.appKey };
  }

  async createCheckout(i: CreateCheckoutInput) {
    const r = await this.o.http({
      method: "POST",
      url: `${this.base}/tokenized/checkout/create`,
      headers: await this.authHeaders(),
      body: {
        mode: "0011",
        payerReference: i.customerPhone ?? i.paymentId,
        callbackURL: i.returnUrl,
        amount: paisaToTaka(i.amountPaisa),
        currency: i.currency,
        intent: "sale",
        merchantInvoiceNumber: i.paymentId,
      },
    });
    const j = (r.json ?? {}) as Record<string, unknown>;
    if (
      r.status !== 200 ||
      j.statusCode !== "0000" ||
      typeof j.paymentID !== "string" ||
      typeof j.bkashURL !== "string"
    )
      throw new Error(`bkash create failed (${r.status}${typeof j.statusCode === "string" ? ` ${j.statusCode}` : ""})`);
    return {
      providerRef: j.paymentID,
      checkoutUrl: j.bkashURL,
      expiresAt: new Date(this.now().getTime() + 30 * 60_000),
    };
  }

  verifyWebhook(headers: Record<string, string>, rawBody: Buffer) {
    const key = Object.keys(headers).find((k) => k.toLowerCase() === BKASH_SIGNATURE_HEADER);
    const sig = key ? headers[key] : undefined;
    if (!sig) return { ok: false as const, reason: "missing_signature" };
    const expected = createHmac("sha256", this.o.webhookSecret).update(rawBody).digest();
    const got = Buffer.from(sig, "hex");
    if (got.length !== expected.length || !timingSafeEqual(got, expected))
      return { ok: false as const, reason: "bad_signature" };
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
    } catch {
      return { ok: false as const, reason: "bad_body" };
    }
    const status = typeof j.transactionStatus === "string" ? STATUS[j.transactionStatus] : undefined;
    const amount = takaToPaisa(j.amount);
    if (typeof j.paymentID !== "string" || !status || status === "pending" || amount === undefined)
      return { ok: false as const, reason: "bad_body" };
    const at = typeof j.completedTime === "string" ? new Date(j.completedTime) : this.now();
    const event: GatewayEvent = {
      eventId: typeof j.trxID === "string" && j.trxID ? j.trxID : `${j.paymentID}:${status}`,
      providerRef: j.paymentID,
      status,
      amountPaisa: amount,
      occurredAt: Number.isNaN(at.getTime()) ? this.now() : at,
    };
    return { ok: true as const, event };
  }

  async queryPayment(providerRef: string) {
    const r = await this.o.http({
      method: "POST",
      url: `${this.base}/tokenized/checkout/payment/status`,
      headers: await this.authHeaders(),
      body: { paymentID: providerRef },
    });
    const j = (r.json ?? {}) as Record<string, unknown>;
    if (r.status !== 200) throw new Error(`bkash query failed (${r.status})`);
    const status = (typeof j.transactionStatus === "string" ? STATUS[j.transactionStatus] : undefined) ?? "pending";
    const amount = takaToPaisa(j.amount);
    return status === "paid" && amount !== undefined ? { status, paidAmountPaisa: amount } : { status };
  }
}
