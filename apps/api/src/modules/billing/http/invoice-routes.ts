import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOr400 } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import type { BillingApp } from "../app/checkout.js";

const params = z.object({ familyId: z.uuid(), invoiceId: z.uuid() });

/** `GET /v1/families/:familyId/invoices/:invoiceId.pdf` streams a one-page invoice (Owner/Admin, FR-BILL-06). */
export function invoiceRoutes(app: FastifyInstance, svc: Pick<BillingApp, "invoicePdf">): void {
  app.get(
    "/v1/families/:familyId/invoices/:invoiceId.pdf",
    { preHandler: app.authenticate, schema: { params, ...docs.text } },
    async (req, reply) => {
      const p = parseOr400(params, req.params);
      const { filename, body } = await svc.invoicePdf(p.familyId, p.invoiceId, req.user.sub);
      return reply
        .header("content-type", "application/pdf")
        .header("content-disposition", `attachment; filename="${filename}"`)
        .header("cache-control", "private, no-store")
        .send(body);
    },
  );
}
