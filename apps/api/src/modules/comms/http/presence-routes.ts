import { PresenceListSchema } from "@amar-poribar/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOr400 } from "../../../platform/errors.js";
import type { CommsAuthz } from "../app/authz.js";
import type { PresenceService } from "../app/presence.js";

const Params = z.object({ familyId: z.string().uuid() });

/**
 * `GET /v1/families/:familyId/presence` (FR-PRES-01, DEC-15): `{items:[{userId, online, lastSeenBucket, quietNow}]}`
 * for every member. Non-members get 404. Hidden users appear offline with `lastSeenBucket: "earlier"`.
 */
export function presenceRoutes(app: FastifyInstance, deps: { authz: CommsAuthz; presence: PresenceService }): void {
  app.get(
    "/v1/families/:familyId/presence",
    { preHandler: app.authenticate, schema: { params: Params, response: { "2xx": PresenceListSchema } } },
    async (req) => {
      const { familyId } = parseOr400(Params, req.params);
      await deps.authz.assertFamilyMember(familyId, req.user.sub);
      return { items: await deps.presence.list(familyId, req.user.sub) };
    },
  );
}
