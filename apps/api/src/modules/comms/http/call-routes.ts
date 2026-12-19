import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError, parseOr400 } from "../../../platform/errors.js";
import type { CallRing } from "../app/call-ring.js";

const Params = z.object({ callId: z.string().uuid() });
const CallStateSchema = z.object({
  callId: z.string(),
  state: z.enum(["ringing", "active", "ended"]),
  initiator: z.string(),
  startedAt: z.string(),
  ringExpiresAt: z.string(),
});

/**
 * `GET /v1/calls/:callId` (T-COMM-18): `{callId, state, initiator, startedAt, ringExpiresAt}` for a participant.
 * A device woken by the incoming-call push reads this before it connects the socket. Strangers get 404.
 */
export function callRoutes(app: FastifyInstance, deps: { ring: CallRing }): void {
  app.get(
    "/v1/calls/:callId",
    { preHandler: app.authenticate, schema: { params: Params, response: { "2xx": CallStateSchema } } },
    async (req) => {
      const { callId } = parseOr400(Params, req.params);
      const state = await deps.ring.getState(callId, req.user.sub);
      if (!state) throw new HttpError(404, "not_found", "Call not found");
      return state;
    },
  );
}
