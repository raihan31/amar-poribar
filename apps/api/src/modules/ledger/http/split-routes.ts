import type { FastifyInstance } from "fastify";
import { CreateSplitSchema } from "@amar-poribar/shared";
import { HttpError, parseOr400 } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import type { LedgerDeps } from "../app/deps.js";
import { createSplit, deleteSplit, getSplit } from "../app/split-transaction.js";

type FamilyParams = { Params: { familyId: string } };
type GroupParams = { Params: { familyId: string; groupId: string } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const groupIdOf = (id: string) => {
  if (!UUID.test(id)) throw new HttpError(404, "not_found", "Split not found");
  return id;
};

export function splitRoutes(app: FastifyInstance, deps: LedgerDeps) {
  const opts = { preHandler: app.authenticate };

  app.post<FamilyParams>(
    "/v1/families/:familyId/transactions/split",
    { ...opts, schema: docs.object },
    async (req, reply) => {
      const { familyId } = req.params;
      const { role } = await deps.families.requireRole(familyId, req.user.sub, "member", { write: true });
      const data = parseOr400(CreateSplitSchema, req.body);
      const group = await createSplit(deps, { familyId, actor: { userId: req.user.sub, role }, data });
      return reply.status(201).send(group);
    },
  );

  app.get<GroupParams>(
    "/v1/families/:familyId/transactions/split/:groupId",
    { ...opts, schema: docs.object },
    async (req) => {
      const { familyId } = req.params;
      await deps.families.requireRole(familyId, req.user.sub, "member");
      return getSplit(deps, { familyId, groupId: groupIdOf(req.params.groupId), userId: req.user.sub });
    },
  );

  app.delete<GroupParams>(
    "/v1/families/:familyId/transactions/split/:groupId",
    { ...opts, schema: docs.noContent },
    async (req, reply) => {
      const { familyId } = req.params;
      const { role } = await deps.families.requireRole(familyId, req.user.sub, "member", { write: true });
      await deleteSplit(deps, {
        familyId,
        groupId: groupIdOf(req.params.groupId),
        actorId: req.user.sub,
        role,
      });
      return reply.status(204).send();
    },
  );
}
