import { z } from "zod";
import { HttpError } from "../../../platform/errors.js";
import type { Db } from "../../../platform/db.js";
import type { GatewayProvider, PaymentGateway } from "../infra/payment-gateway.js";
import {
  getInvoiceWithPayment,
  getPayment,
  getSubscription,
  insertPayment,
  listInvoices,
  markCanceled,
  setPaymentFailed,
  setPaymentPending,
  type SubscriptionRow,
} from "../infra/subscription-repo.js";
import { renderInvoicePdf } from "../infra/invoice-pdf.js";
import { getPlanCatalogue } from "./catalogue.js";
import type { Entitlements, SubscriptionSnapshot } from "./entitlements.js";

export const CheckoutBodySchema = z.object({
  planId: z.enum(["plus", "probashi"]),
  interval: z.enum(["month", "year"]),
  provider: z.enum(["bkash", "nagad", "sslcommerz"]),
});
export type CheckoutBody = z.infer<typeof CheckoutBodySchema>;

type Role = "viewer" | "member" | "admin" | "owner";

export interface CheckoutDeps {
  db: Db;
  clock: () => Date;
  publicWebUrl: string;
  gatewayFor: (provider: GatewayProvider) => PaymentGateway;
  requireRole: (familyId: string, userId: string, minRole: Role) => Promise<unknown>;
  entitlements: (familyId: string) => Promise<Entitlements>;
  invalidate: (familyId: string) => void;
}

export interface SubscriptionView {
  planId: string;
  state: string;
  interval: string | null;
  periodEnd: string | null;
  graceUntil: string | null;
  entitlements: Entitlements;
}

/** Maps the stored row to what `entitlements` needs. */
export function snapshotOf(row: SubscriptionRow | null): SubscriptionSnapshot | null {
  if (!row) return null;
  return {
    planId: row.planId as SubscriptionSnapshot["planId"],
    state: row.state as SubscriptionSnapshot["state"],
    periodEnd: row.currentPeriodEnd?.toISOString() ?? null,
  };
}

export function createBillingApp(deps: CheckoutDeps) {
  return {
    /** FR-BILL-02: Owner starts a hosted checkout; returns the provider URL. */
    async startCheckout(familyId: string, userId: string, body: CheckoutBody) {
      await deps.requireRole(familyId, userId, "owner");
      const plan = (await getPlanCatalogue(deps.db)).find((p) => p.id === body.planId);
      const amountPaisa = body.interval === "month" ? plan?.priceMonthPaisa : plan?.priceYearPaisa;
      if (!plan || !amountPaisa) {
        throw new HttpError(400, "invalid_request", `${body.planId} has no ${body.interval}ly price`);
      }
      const sub = await getSubscription(deps.db, familyId);
      if (sub?.state === "active" && sub.planId === body.planId && sub.interval === body.interval) {
        throw new HttpError(409, "already_subscribed", "The family already has this plan");
      }
      const now = deps.clock();
      const payment = await insertPayment(
        deps.db,
        {
          familyId,
          planId: body.planId,
          interval: body.interval,
          provider: body.provider,
          amountPaisa,
          currency: "BDT",
          createdBy: userId,
          subscriptionId: sub?.id ?? null,
        },
        now,
      );
      const returnUrl = `${deps.publicWebUrl}/billing/return?paymentId=${payment.id}`;
      try {
        const out = await deps.gatewayFor(body.provider).createCheckout({
          paymentId: payment.id,
          amountPaisa,
          currency: "BDT",
          description: `Amar Poribar ${plan.nameEn} (${body.interval})`,
          returnUrl,
          cancelUrl: returnUrl,
        });
        await setPaymentPending(deps.db, payment.id, out.providerRef, out.checkoutUrl);
        return { paymentId: payment.id, checkoutUrl: out.checkoutUrl, expiresAt: out.expiresAt.toISOString() };
      } catch (err) {
        await setPaymentFailed(deps.db, payment.id);
        throw new HttpError(502, "payment_provider_unavailable", "The payment provider could not start checkout", {
          cause: err instanceof Error ? err.message : "unknown",
        });
      }
    },

    async getSubscription(familyId: string, userId: string): Promise<SubscriptionView> {
      await deps.requireRole(familyId, userId, "viewer");
      const [row, entitlements] = await Promise.all([getSubscription(deps.db, familyId), deps.entitlements(familyId)]);
      return {
        planId: entitlements.planId,
        state: row?.state ?? "none",
        interval: row?.interval ?? null,
        periodEnd: row?.currentPeriodEnd?.toISOString() ?? null,
        graceUntil: row?.graceUntil?.toISOString() ?? null,
        entitlements,
      };
    },

    /** Keeps access until the period ends (no refund, no grace). Idempotent. */
    async cancel(familyId: string, userId: string): Promise<SubscriptionView> {
      await deps.requireRole(familyId, userId, "owner");
      const row = await getSubscription(deps.db, familyId);
      if (!row || row.state === "expired") throw new HttpError(404, "not_found", "No active subscription");
      if (row.state === "active" || row.state === "past_due") {
        await markCanceled(deps.db, familyId, deps.clock());
        deps.invalidate(familyId);
      }
      return this.getSubscription(familyId, userId);
    },

    async listInvoices(familyId: string, userId: string) {
      await deps.requireRole(familyId, userId, "admin");
      return (await listInvoices(deps.db, familyId)).map((i) => ({
        id: i.id,
        number: i.number,
        planId: i.planId,
        periodStart: i.periodStart.toISOString(),
        periodEnd: i.periodEnd.toISOString(),
        amountPaisa: i.amountPaisa,
        status: i.status,
        issuedAt: i.issuedAt.toISOString(),
      }));
    },

    /** FR-BILL-06: Owner/Admin download one invoice as a PDF. Non-members and unknown invoices get 404. */
    async invoicePdf(familyId: string, invoiceId: string, userId: string) {
      const { family } = (await deps.requireRole(familyId, userId, "admin")) as { family: { name: string } };
      const found = await getInvoiceWithPayment(deps.db, familyId, invoiceId);
      if (!found) throw new HttpError(404, "not_found", "Invoice not found");
      const { invoice, payment } = found;
      const plan = (await getPlanCatalogue(deps.db)).find((p) => p.id === invoice.planId);
      const body = await renderInvoicePdf({
        familyName: family.name,
        number: invoice.number,
        planName: plan?.nameEn ?? invoice.planId,
        periodStart: invoice.periodStart,
        periodEnd: invoice.periodEnd,
        amountPaisa: invoice.amountPaisa,
        provider: payment?.provider ?? "—",
        providerRef: payment?.providerRef ?? null,
      });
      return { filename: `${invoice.number}.pdf`, body };
    },

    /** Return-page polling: the creator or an Owner of that family. */
    async paymentStatus(paymentId: string, userId: string) {
      const p = await getPayment(deps.db, paymentId);
      if (!p) throw new HttpError(404, "not_found", "Payment not found");
      if (p.createdBy !== userId) await deps.requireRole(p.familyId, userId, "owner");
      return { paymentId: p.id, status: p.status, planId: p.planId };
    },
  };
}
export type BillingApp = ReturnType<typeof createBillingApp>;
