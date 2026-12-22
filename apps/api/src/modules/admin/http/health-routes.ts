import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError } from "../../../platform/errors.js";
import { route } from "../../../platform/http/route.js";
import { permissionsFor } from "../domain/permissions.js";
import { HealthReportSchema, type Health } from "../app/health.js";
import type { StaffAuth } from "../app/staff-auth.js";
import { requireStaffPrincipal } from "./auth-routes.js";

const Query = z.object({ range: z.enum(["24h", "7d"]).default("24h") });

/** @staff-safe registers routes only and returns nothing (tag needed for the admin import lint rule). */
export function healthRoutes(scope: FastifyInstance, auth: StaffAuth, health: Health): void {
  route(
    scope,
    {
      method: "GET",
      url: "/health",
      schema: {
        querystring: Query,
        tags: ["admin-health"],
        summary: "System health (FR-ADM-10)",
        response: { 200: HealthReportSchema },
      },
    },
    async (req) => {
      const p = await requireStaffPrincipal(req, auth);
      if (!permissionsFor(p.role).includes("health.view")) throw new HttpError(403, "forbidden", "Not allowed");
      return health.report((req.query as z.infer<typeof Query>).range);
    },
  );
}
