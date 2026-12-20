import type { FastifyInstance } from "fastify";
import { TrendQuerySchema, type TrendResponse } from "@amar-poribar/shared";
import { parseOr400 } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import type { ReportingDeps } from "../app/deps.js";
import { trend } from "../app/trend.js";

export function trendRoute(app: FastifyInstance, deps: ReportingDeps) {
  app.get<{ Params: { familyId: string } }>(
    "/v1/families/:familyId/reports/trend",
    { preHandler: app.authenticate, schema: docs.object },
    async (req): Promise<TrendResponse> => {
      const { familyId } = req.params;
      await deps.families.requireRole(familyId, req.user.sub, "viewer");
      return trend(deps, familyId, req.user.sub, parseOr400(TrendQuerySchema, req.query));
    },
  );
}
