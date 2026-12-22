export type GatewayProvider = "bkash" | "nagad" | "sslcommerz";

export interface CreateCheckoutInput {
  paymentId: string;
  amountPaisa: number;
  currency: "BDT";
  description: string;
  returnUrl: string;
  cancelUrl: string;
  customerPhone?: string;
}

export type GatewayEvent = {
  eventId: string;
  providerRef: string;
  status: "paid" | "failed" | "cancelled";
  amountPaisa: number;
  occurredAt: Date;
};

/** Provider-neutral contract for hosted-checkout wallets (DEC-09). No PIN/OTP/card data ever passes through it. */
export interface PaymentGateway {
  readonly provider: GatewayProvider;
  createCheckout(i: CreateCheckoutInput): Promise<{ providerRef: string; checkoutUrl: string; expiresAt: Date }>;
  verifyWebhook(
    headers: Record<string, string>,
    rawBody: Buffer,
  ): { ok: true; event: GatewayEvent } | { ok: false; reason: string };
  queryPayment(providerRef: string): Promise<{
    status: "pending" | "paid" | "failed" | "cancelled";
    paidAmountPaisa?: number;
  }>;
}
