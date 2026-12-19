import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { HttpError } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import { route } from "../../../platform/http/route.js";
import type { PlansAdmin } from "../app/plans.js";
import type { StaffAuth, StaffPrincipal } from "../app/staff-auth.js";
import { permissionsFor } from "../domain/permissions.js";
import { requireStaffPrincipal } from "./auth-routes.js";

const PlanParam = z.object({ planId: z.string().min(1).max(40) });
const Update = z.object({
  priceMonthPaisa: z.number().int().min(0).optional(),
  priceYearPaisa: z.number().int().min(0).nullable().optional(),
  // Keys and values are validated by billing (unknown key 400, ints >= 0).
  limits: z.record(z.string(), z.union([z.number(), z.boolean(), z.null()])).default({}),
  reason: z.string().trim().min(10).max(500),
});
const NearQuery = z.object({
  threshold: z.coerce.number().int().min(1).max(1000).default(90),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(100).optional(),
});
const CostQuery = z.object({ months: z.coerce.number().int().min(1).max(24).default(6) });

/** @staff-safe registers routes only and returns nothing (tag needed for the admin import lint rule). */
export function plansRoutes(scope: FastifyInstance, auth: StaffAuth, plans: PlansAdmin): void {
  const tags = ["admin-plans"];
  const can = async (req: FastifyRequest, permission?: string): Promise<StaffPrincipal> => {
    const p = await requireStaffPrincipal(req, auth);
    if (permission && !permissionsFor(p.role).includes(permission))
      throw new HttpError(403, "forbidden", "Your role cannot do this");
    return p;
  };

  route(
    scope,
    { method: "GET", url: "/plans", schema: { tags, summary: "Plan catalogue (G1)", ...docs.object } },
    async (req) => {
      await can(req);
      return plans.listPlans();
    },
  );

  route(
    scope,
    {
      method: "PUT",
      url: "/plans/:planId",
      schema: { params: PlanParam, body: Update, tags, summary: "Edit a plan's prices and limits", ...docs.object },
    },
    async (req) => {
      const p = await can(req, "plans.edit");
      const { planId } = req.params as z.infer<typeof PlanParam>;
      return plans.updatePlan(p.staffId, planId, req.body as z.infer<typeof Update>, req.id);
    },
  );

  route(
    scope,
    {
      method: "GET",
      url: "/ai/near-quota",
      schema: { querystring: NearQuery, tags, summary: "Families near their AI quota", ...docs.object },
    },
    async (req) => {
      await can(req);
      const q = req.query as z.infer<typeof NearQuery>;
      return plans.nearQuota(q.threshold, q.limit, q.cursor ?? null);
    },
  );

  route(
    scope,
    {
      method: "GET",
      url: "/ai/cost",
      schema: { querystring: CostQuery, tags, summary: "AI cost series", ...docs.object },
    },
    async (req) => {
      await can(req);
      return plans.costSeries((req.query as z.infer<typeof CostQuery>).months);
    },
  );
}
