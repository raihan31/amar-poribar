import { createHash, timingSafeEqual } from "node:crypto";
import { type HttpClient, paisaToTaka, takaToPaisa } from "./http-client.js";
import type { CreateCheckoutInput, GatewayEvent, PaymentGateway } from "./payment-gateway.js";

export interface SslcommerzOptions {
  baseUrl: string;
  storeId: string;
  storePassword: string;
  http: HttpClient;
  now?: () => Date;
}

function mapStatus(s: unknown): "pending" | "paid" | "failed" | "cancelled" | undefined {
  switch (s) {
    case "VALID":
    case "VALIDATED":
      return "paid";
    case "FAILED":
    case "EXPIRED":
    case "UNATTEMPTED":
      return "failed";
    case "CANCELLED":
      return "cancelled";
    case "PENDING":
    case "INVALID_TRANSACTION":
      return "pending";
    default:
      return undefined;
  }
}

const md5 = (s: string) => createHash("md5").update(s).digest("hex");

/** SSLCommerz session API. providerRef is our tran_id (the payment id). IPN is verified with verify_sign. */
export class SslcommerzGateway implements PaymentGateway {
  readonly provider = "sslcommerz" as const;
  private readonly base: string;
  private readonly now: () => Date;

  constructor(private readonly o: SslcommerzOptions) {
    this.base = o.baseUrl.replace(/\/+$/, "");
    this.now = o.now ?? (() => new Date());
  }

  async createCheckout(i: CreateCheckoutInput) {
    const form = new URLSearchParams({
      store_id: this.o.storeId,
      store_passwd: this.o.storePassword,
      total_amount: paisaToTaka(i.amountPaisa),
      currency: i.currency,
      tran_id: i.paymentId,
      success_url: i.returnUrl,
      fail_url: i.returnUrl,
      cancel_url: i.cancelUrl,
      product_name: i.description,
      product_category: "subscription",
      product_profile: "non-physical-goods",
      shipping_method: "NO",
      num_of_item: "1",
      cus_name: "Amar Poribar",
      cus_email: "billing@amarporibar.app",
      cus_add1: "Dhaka",
      cus_city: "Dhaka",
      cus_country: "Bangladesh",
      cus_phone: i.customerPhone ?? "01700000000",
    });
    const r = await this.o.http({
      method: "POST",
      url: `${this.base}/gwprocess/v4/api.php`,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const j = (r.json ?? {}) as Record<string, unknown>;
    if (r.status !== 200 || j.status !== "SUCCESS" || typeof j.GatewayPageURL !== "string" || !j.GatewayPageURL)
      throw new Error(`sslcommerz session failed (${r.status})`);
    return {
      providerRef: i.paymentId,
      checkoutUrl: j.GatewayPageURL,
      expiresAt: new Date(this.now().getTime() + 30 * 60_000),
    };
  }

  verifyWebhook(_headers: Record<string, string>, rawBody: Buffer) {
    const p = new URLSearchParams(rawBody.toString("utf8"));
    const sign = p.get("verify_sign");
    const keys = p.get("verify_key");
    if (!sign || !keys) return { ok: false as const, reason: "missing_signature" };
    const parts = keys
      .split(",")
      .sort()
      .map((k) => `${k}=${p.get(k) ?? ""}`);
    parts.push(`store_passwd=${md5(this.o.storePassword)}`);
    const expected = Buffer.from(md5(parts.join("&")), "hex");
    const got = Buffer.from(sign, "hex");
    if (got.length !== expected.length || !timingSafeEqual(got, expected))
      return { ok: false as const, reason: "bad_signature" };
    const status = mapStatus(p.get("status"));
    const amount = takaToPaisa(p.get("amount"));
    const ref = p.get("tran_id");
    if (!ref || !status || status === "pending" || amount === undefined)
      return { ok: false as const, reason: "bad_body" };
    const at = new Date((p.get("tran_date") ?? "").replace(" ", "T") + "+06:00");
    const event: GatewayEvent = {
      eventId: p.get("val_id") || `${ref}:${status}`,
      providerRef: ref,
      status,
      amountPaisa: amount,
      occurredAt: Number.isNaN(at.getTime()) ? this.now() : at,
    };
    return { ok: true as const, event };
  }

  async queryPayment(providerRef: string) {
    const q = new URLSearchParams({
      tran_id: providerRef,
      store_id: this.o.storeId,
      store_passwd: this.o.storePassword,
      format: "json",
    });
    const r = await this.o.http({
      method: "GET",
      url: `${this.base}/validator/api/merchantTransIDvalidationAPI.php?${q.toString()}`,
    });
    const j = (r.json ?? {}) as { APIConnect?: unknown; element?: Array<Record<string, unknown>> };
    if (r.status !== 200 || j.APIConnect !== "DONE") throw new Error(`sslcommerz query failed (${r.status})`);
    const el = j.element?.find((e) => mapStatus(e.status) === "paid") ?? j.element?.[0];
    const status = mapStatus(el?.status) ?? "pending";
    const amount = takaToPaisa(el?.amount);
    return status === "paid" && amount !== undefined ? { status, paidAmountPaisa: amount } : { status };
  }
}
