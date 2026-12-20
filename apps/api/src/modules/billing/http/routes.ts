import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOr400 } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import { CheckoutBodySchema, type BillingApp } from "../app/checkout.js";

const familyParams = z.object({ familyId: z.uuid() });
const paymentParams = z.object({ paymentId: z.uuid() });

/** Checkout, subscription, invoices and payment status (FR-BILL-02, FR-BILL-06). */
export function billingRoutes(app: FastifyInstance, svc: BillingApp): void {
  const auth = { preHandler: app.authenticate };
  const base = "/v1/families/:familyId";
  app.post(
    `${base}/subscription/checkout`,
    { ...auth, schema: { params: familyParams, body: CheckoutBodySchema, ...docs.object } },
    (req) => {
      const { familyId } = parseOr400(familyParams, req.params);
      return svc.startCheckout(familyId, req.user.sub, parseOr400(CheckoutBodySchema, req.body));
    },
  );
  app.get(`${base}/subscription`, { ...auth, schema: { params: familyParams, ...docs.object } }, (req) => {
    const { familyId } = parseOr400(familyParams, req.params);
    return svc.getSubscription(familyId, req.user.sub);
  });
  app.post(`${base}/subscription/cancel`, { ...auth, schema: { params: familyParams, ...docs.object } }, (req) => {
    const { familyId } = parseOr400(familyParams, req.params);
    return svc.cancel(familyId, req.user.sub);
  });
  app.get(`${base}/invoices`, { ...auth, schema: { params: familyParams, ...docs.list } }, (req) => {
    const { familyId } = parseOr400(familyParams, req.params);
    return svc.listInvoices(familyId, req.user.sub);
  });
  app.get("/v1/payments/:paymentId", { ...auth, schema: { params: paymentParams, ...docs.object } }, (req) => {
    const { paymentId } = parseOr400(paymentParams, req.params);
    return svc.paymentStatus(paymentId, req.user.sub);
  });
}
