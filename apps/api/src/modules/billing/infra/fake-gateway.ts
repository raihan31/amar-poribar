import { createHmac, timingSafeEqual } from "node:crypto";
import type { GatewayEvent, GatewayProvider, PaymentGateway } from "./payment-gateway.js";

export const FAKE_SIGNATURE_HEADER = "x-fake-signature";

export function signFakeBody(secret: string, rawBody: Buffer | string): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

interface FakePayment {
  amountPaisa: number;
  status: "pending" | "paid" | "failed" | "cancelled";
  expiresAt: Date;
}

export interface FakeGatewayOptions {
  provider?: GatewayProvider;
  /** Defaults to env FAKE_GATEWAY_SECRET via the caller; a fixed dev value otherwise. */
  secret?: string;
  baseUrl?: string;
  now?: () => Date;
}

/** In-memory PaymentGateway. Webhooks are signed with HMAC-SHA256 in `x-fake-signature`. */
export class FakeGateway implements PaymentGateway {
  readonly provider: GatewayProvider;
  private readonly secret: string;
  private readonly baseUrl: string;
  private readonly now: () => Date;
  private readonly payments = new Map<string, FakePayment>();
  private seq = 0;

  constructor(o: FakeGatewayOptions = {}) {
    this.provider = o.provider ?? "bkash";
    this.secret = o.secret ?? "fake-gateway-secret";
    this.baseUrl = (o.baseUrl ?? "http://localhost:4200").replace(/\/+$/, "");
    this.now = o.now ?? (() => new Date());
  }

  async createCheckout(i: Parameters<PaymentGateway["createCheckout"]>[0]) {
    if (!Number.isInteger(i.amountPaisa) || i.amountPaisa <= 0) throw new Error("invalid amountPaisa");
    const providerRef = `fake-${this.provider}-${++this.seq}`;
    const expiresAt = new Date(this.now().getTime() + 30 * 60_000);
    this.payments.set(providerRef, { amountPaisa: i.amountPaisa, status: "pending", expiresAt });
    return { providerRef, checkoutUrl: `${this.baseUrl}/checkout/${providerRef}`, expiresAt };
  }

  verifyWebhook(headers: Record<string, string>, rawBody: Buffer) {
    const key = Object.keys(headers).find((k) => k.toLowerCase() === FAKE_SIGNATURE_HEADER);
    const sig = key ? headers[key] : undefined;
    if (!sig) return { ok: false as const, reason: "missing_signature" };
    const expected = Buffer.from(signFakeBody(this.secret, rawBody), "hex");
    const got = Buffer.from(sig, "hex");
    if (got.length !== expected.length || !timingSafeEqual(got, expected))
      return { ok: false as const, reason: "bad_signature" };
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
    } catch {
      return { ok: false as const, reason: "bad_body" };
    }
    const st = j.status;
    if (
      typeof j.eventId !== "string" ||
      typeof j.providerRef !== "string" ||
      (st !== "paid" && st !== "failed" && st !== "cancelled") ||
      !Number.isInteger(j.amountPaisa) ||
      typeof j.occurredAt !== "string" ||
      Number.isNaN(Date.parse(j.occurredAt))
    )
      return { ok: false as const, reason: "bad_body" };
    const event: GatewayEvent = {
      eventId: j.eventId,
      providerRef: j.providerRef,
      status: st,
      amountPaisa: j.amountPaisa as number,
      occurredAt: new Date(j.occurredAt),
    };
    return { ok: true as const, event };
  }

  async queryPayment(providerRef: string) {
    const p = this.payments.get(providerRef);
    if (!p) throw new Error(`unknown providerRef ${providerRef}`);
    return p.status === "paid" ? { status: p.status, paidAmountPaisa: p.amountPaisa } : { status: p.status };
  }

  /**
   * Test helper standing in for the customer finishing on the hosted page. Updates state and returns the signed
   * webhook. The eventId is deterministic per (ref, status), so calling it again replays an identical event.
   */
  simulate(providerRef: string, status: "paid" | "failed" | "cancelled", occurredAt = this.now()) {
    const p = this.payments.get(providerRef);
    if (!p) throw new Error(`unknown providerRef ${providerRef}`);
    p.status = status;
    const rawBody = Buffer.from(
      JSON.stringify({
        eventId: `evt_${providerRef}_${status}`,
        providerRef,
        status,
        amountPaisa: p.amountPaisa,
        occurredAt: occurredAt.toISOString(),
      }),
    );
    return { headers: { [FAKE_SIGNATURE_HEADER]: signFakeBody(this.secret, rawBody) }, rawBody };
  }
}
