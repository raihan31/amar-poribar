import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../../../platform/db.js";
import { docs } from "../../../platform/http/responses.js";
import { route } from "../../../platform/http/route.js";
import { appendAuditStandalone, auditRowToJson, exportAuditCsv, forbidden, listAudit } from "../app/audit.js";
import type { StaffAuth } from "../app/staff-auth.js";
import { permissionsFor } from "../domain/permissions.js";
import { requireStaffPrincipal } from "./auth-routes.js";

const Filters = {
  staffId: z.uuid().optional(),
  action: z.string().min(1).max(100).optional(),
  familyId: z.uuid().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
};
const ListQuery = z.object({
  ...Filters,
  cursor: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
const ExportQuery = z.object(Filters);

/** @staff-safe registers routes only and returns nothing (tag needed for the admin import lint rule). */
export function auditRoutes(scope: FastifyInstance, auth: StaffAuth, db: Db): void {
  const tags = ["admin-audit"];
  const guard = async (req: Parameters<typeof requireStaffPrincipal>[0]) => {
    const p = await requireStaffPrincipal(req, auth);
    if (!permissionsFor(p.role).includes("audit.view")) {
      await appendAuditStandalone(db, {
        staffId: p.staffId,
        action: "access.denied",
        targetType: "audit",
        requestId: req.id,
        details: { permission: "audit.view" },
      });
      throw forbidden();
    }
  };

  route(
    scope,
    { method: "GET", url: "/audit", schema: { querystring: ListQuery, tags, summary: "Audit log", ...docs.object } },
    async (req) => {
      await guard(req);
      const page = await listAudit(db, req.query as z.infer<typeof ListQuery>);
      return { items: page.items.map(auditRowToJson), nextCursor: page.nextCursor };
    },
  );

  route(
    scope,
    {
      method: "GET",
      url: "/audit/export.csv",
      schema: { querystring: ExportQuery, tags, summary: "Audit log CSV export (no details column)", ...docs.text },
    },
    async (req, reply) => {
      await guard(req);
      const csv = await exportAuditCsv(db, req.query as z.infer<typeof ExportQuery>);
      return reply.header("content-type", "text/csv; charset=utf-8").send(csv);
    },
  );
}
