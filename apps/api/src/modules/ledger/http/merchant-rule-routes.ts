import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOr400 } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import type { LedgerDeps } from "../app/deps.js";
import { deleteMerchantRule, listMerchantRules, upsertMerchantRule } from "../app/merchant-rules.js";

type FamilyParams = { Params: { familyId: string } };
type RuleParams = { Params: { familyId: string; ruleId: string } };

const UpsertRuleSchema = z.object({ pattern: z.string().min(1).max(200), categoryId: z.string().uuid() });

export function merchantRuleRoutes(app: FastifyInstance, deps: LedgerDeps) {
  const opts = { preHandler: app.authenticate };

  app.get<FamilyParams>("/v1/families/:familyId/merchant-rules", { ...opts, schema: docs.list }, async (req) => {
    await deps.families.requireRole(req.params.familyId, req.user.sub, "member");
    return listMerchantRules(deps, req.params.familyId);
  });

  app.post<FamilyParams>(
    "/v1/families/:familyId/merchant-rules",
    { ...opts, schema: docs.object },
    async (req, reply) => {
      const { familyId } = req.params;
      await deps.families.requireRole(familyId, req.user.sub, "member", { write: true });
      const body = parseOr400(UpsertRuleSchema, req.body);
      return reply.status(201).send(await upsertMerchantRule(deps, { familyId, userId: req.user.sub, ...body }));
    },
  );

  app.delete<RuleParams>(
    "/v1/families/:familyId/merchant-rules/:ruleId",
    { ...opts, schema: docs.noContent },
    async (req, reply) => {
      const { familyId, ruleId } = req.params;
      const { role } = await deps.families.requireRole(familyId, req.user.sub, "member", { write: true });
      await deleteMerchantRule(deps, { familyId, userId: req.user.sub, role, ruleId });
      return reply.status(204).send();
    },
  );
}
