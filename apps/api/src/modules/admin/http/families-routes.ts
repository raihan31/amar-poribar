import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import { route } from "../../../platform/http/route.js";
import type { FamiliesAdmin } from "../app/families.js";
import type { StaffAuth } from "../app/staff-auth.js";
import { permissionsFor } from "../domain/permissions.js";
import { requireStaffPrincipal } from "./auth-routes.js";

const Query = z.object({
  q: z.string().trim().max(100).optional(),
  plan: z.string().trim().min(1).max(40).optional(),
  status: z.enum(["active", "no_owner", "dormant", "suspended"]).optional(),
  quotaOver: z.coerce.number().int().min(0).max(1000).optional(),
  sort: z.enum(["lastActive", "name", "members"]).optional(),
  order: z.enum(["asc", "desc"]).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
const Params = z.object({ familyId: z.uuid() });

/** @staff-safe registers routes only and returns nothing (tag needed for the admin import lint rule). */
export function familiesRoutes(scope: FastifyInstance, auth: StaffAuth, families: FamiliesAdmin): void {
  const tags = ["admin-families"];
  const guard = async (req: Parameters<typeof requireStaffPrincipal>[0]) => {
    const p = await requireStaffPrincipal(req, auth);
    if (!permissionsFor(p.role).includes("families.view")) throw new HttpError(403, "forbidden", "Not allowed");
    return p;
  };

  route(
    scope,
    { method: "GET", url: "/families", schema: { querystring: Query, tags, summary: "Families list", ...docs.object } },
    async (req) => {
      await guard(req);
      return families.list(req.query as z.infer<typeof Query>);
    },
  );

  route(
    scope,
    {
      method: "GET",
      url: "/families.csv",
      schema: { querystring: Query, tags, summary: "Families list as CSV", ...docs.text },
    },
    async (req, reply) => {
      await guard(req);
      const csv = await families.csv(req.query as z.infer<typeof Query>);
      return reply
        .header("content-type", "text/csv; charset=utf-8")
        .header("content-disposition", 'attachment; filename="families.csv"')
        .send(csv);
    },
  );

  route(
    scope,
    {
      method: "GET",
      url: "/families/:familyId",
      schema: { params: Params, tags, summary: "Family detail (aggregates only)", ...docs.object },
    },
    async (req) => {
      const p = await guard(req);
      const { familyId } = req.params as z.infer<typeof Params>;
      const detail = await families.detail(familyId);
      await families.recordView(p.staffId, familyId, req.id);
      return detail;
    },
  );
}
