import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { MonthSchema, type MonthSummary, type RemittanceReport } from "@amar-poribar/shared";
import { parseOr400 } from "../../../platform/errors.js";
import { currentDhakaMonth } from "../../../platform/time/month.js";
import type { ReportingDeps } from "../app/deps.js";
import { monthSummary } from "../app/month-summary.js";
import { cachedMonthSummary, type SummaryCache } from "../app/summary-cache.js";
import { remittances } from "../app/remittances.js";
import { docs } from "../../../platform/http/responses.js";

type FamilyParams = { Params: { familyId: string } };

export function reportsRoutes(app: FastifyInstance, deps: ReportingDeps, cache: SummaryCache) {
  const opts = { preHandler: app.authenticate };

  app.get<FamilyParams>(
    "/v1/families/:familyId/reports/summary",
    { ...opts, schema: docs.object },
    async (req, reply): Promise<MonthSummary> => {
      const { familyId } = req.params;
      await deps.families.requireRole(familyId, req.user.sub, "viewer");
      const { month = currentDhakaMonth() } = parseOr400(z.object({ month: MonthSchema.optional() }), req.query);
      const { summary, hit } = await cachedMonthSummary(
        cache,
        () => monthSummary(deps, familyId, req.user.sub, month),
        familyId,
        req.user.sub,
        month,
        async () => (await deps.ledger.getLastActivity(familyId))?.getTime() ?? null,
      );
      void reply.header("X-Cache", hit ? "hit" : "miss");
      return summary;
    },
  );

  app.get<FamilyParams>(
    "/v1/families/:familyId/reports/remittances",
    { ...opts, schema: docs.object },
    async (req): Promise<RemittanceReport> => {
      const { familyId } = req.params;
      await deps.families.requireRole(familyId, req.user.sub, "viewer");
      const q = parseOr400(z.object({ from: MonthSchema.optional(), to: MonthSchema.optional() }), req.query);
      return remittances(deps, familyId, req.user.sub, q);
    },
  );
}
