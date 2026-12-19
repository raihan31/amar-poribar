import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { MonthSchema } from "@amar-poribar/shared";
import { parseOr400 } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import { currentDhakaMonth } from "../../ledger/index.js";
import type { AiDeps } from "../app/deps.js";
import { getFamilyAiUsage, type FamilyAiUsage } from "../app/usage.js";

const UsageQuerySchema = z.object({ month: MonthSchema.optional() });

export function usageRoutes(app: FastifyInstance, deps: AiDeps) {
  app.get<{ Params: { familyId: string } }>(
    "/v1/families/:familyId/ai/usage",
    { preHandler: app.authenticate, schema: docs.object },
    async (req): Promise<FamilyAiUsage> => {
      const { familyId } = req.params;
      await deps.families.requireRole(familyId, req.user.sub, "viewer");
      const { month = currentDhakaMonth(deps.clock()) } = parseOr400(UsageQuerySchema, req.query);
      return getFamilyAiUsage(deps, familyId, month);
    },
  );
}
