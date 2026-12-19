import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError } from "../../../platform/errors.js";
import { route } from "../../../platform/http/route.js";
import { OverviewSchema, type OverviewService } from "../app/overview.js";
import type { StaffAuth } from "../app/staff-auth.js";
import { permissionsFor } from "../domain/permissions.js";
import { requireStaffPrincipal } from "./auth-routes.js";

const Query = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

/** @staff-safe registers routes only and returns nothing (tag needed for the admin import lint rule). */
export function overviewRoutes(scope: FastifyInstance, auth: StaffAuth, overview: OverviewService): void {
  route(
    scope,
    {
      method: "GET",
      url: "/overview",
      schema: {
        querystring: Query,
        tags: ["admin-overview"],
        summary: "Overview (FR-ADM-02)",
        response: { 200: OverviewSchema },
      },
    },
    async (req) => {
      const p = await requireStaffPrincipal(req, auth);
      if (!permissionsFor(p.role).includes("families.view")) throw new HttpError(403, "forbidden", "Not allowed");
      return overview.get((req.query as z.infer<typeof Query>).days);
    },
  );
}
