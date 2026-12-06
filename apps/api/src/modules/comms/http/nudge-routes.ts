import { ApiErrorSchema, SendNudgeResponseSchema, SendNudgeSchema } from "@amar-poribar/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { sendNudges, type SendNudgeDeps } from "../app/nudges.js";

const Params = z.object({ familyId: z.uuid() });

/** `POST /v1/families/:familyId/nudges`: send a buzz (FR-NUDGE-01). Viewers may send too. */
export function nudgeRoutes(app: FastifyInstance, deps: SendNudgeDeps): void {
  app.post<{ Params: z.infer<typeof Params>; Body: z.output<typeof SendNudgeSchema> }>(
    "/v1/families/:familyId/nudges",
    {
      // Authenticate before the body is validated, so an anonymous caller gets 401, never 400.
      onRequest: app.authenticate,
      schema: {
        params: Params,
        body: SendNudgeSchema,
        response: { 201: SendNudgeResponseSchema, "4xx": ApiErrorSchema },
      },
    },
    async (req, reply) => {
      const { familyId } = req.params;
      const senderId = req.user.sub;
      const result = await sendNudges(deps, { familyId, senderId, body: req.body });
      return reply.code(201).send(result);
    },
  );
}
