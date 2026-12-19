import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parseOr400 } from "../../../platform/errors.js";
import { docs } from "../../../platform/http/responses.js";
import { cancelErasure, requestErasure, type ErasureDeps } from "../app/erasure.js";

const Body = z.object({
  confirmLast3: z.string().max(10),
  /** Skips the 30 day wait for staff-run erasure; needs the digits typed again in `confirmLast3Again`. */
  waiveGrace: z.boolean().optional(),
  confirmLast3Again: z.string().max(10).optional(),
});

/** `POST|DELETE /v1/me/erasure` (FR-PRIV-04, screen F7). */
export function erasureRoutes(app: FastifyInstance, deps: ErasureDeps): void {
  const auth = { preHandler: app.authenticate };
  app.post("/v1/me/erasure", { ...auth, schema: docs.object }, async (req, reply) => {
    const { confirmLast3, waiveGrace, confirmLast3Again } = parseOr400(Body, req.body ?? {});
    return reply.code(202).send(
      await requestErasure(deps, req.user.sub, confirmLast3, {
        ...(waiveGrace ? { waiveGrace } : {}),
        ...(confirmLast3Again ? { confirmLast3Again } : {}),
      }),
    );
  });
  app.delete("/v1/me/erasure", { ...auth, schema: docs.object }, async (req) => cancelErasure(deps, req.user.sub));
}
